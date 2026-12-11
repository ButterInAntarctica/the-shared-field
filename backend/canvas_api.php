<?php
/**
 * Collaborative Multi-User Painting App API (`canvas_api.php`)
 *
 * PHP Version Compatibility:
 *   Written for PHP 7.2+ through 8.x (avoids PHP 7.4 arrow functions, guards
 *   `mb_substr`, uses conditional `setcookie` signatures, and avoids built-in
 *   symbol collisions like PHP's core `get_current_user()`).
 *
 * Endpoints (`?action=...`):
 *   GET  bootstrap       -> Current user, active draft, completed drawings, leaderboard,
 *                           and row-by-row streamed `strokeTuples` (low memory footprint)
 *   GET  sync&after_id=  -> Incremental delta strokes, recently deleted IDs, & leaderboard
 *   POST request_code    -> Rate-limited 1:1 email->username lookup + 6-digit OTP email
 *   POST verify_code     -> Verifies OTP, creates/logs in user, sets 90-day device cookie
 *   POST logout          -> Revokes device cookie and clears PHP session
 *   POST start_drawing   -> Opens/resumes an `in_progress` drawing session
 *   POST save_strokes    -> Validates payload + enforces 4px Spatial Territory Guard
 *   POST erase_strokes   -> Soft-deletes strokes belonging ONLY to user's active draft
 *   POST finish_drawing  -> Locks drawing as `completed` and publishes to leaderboard
 *   POST discard_drawing -> Soft-deletes an `in_progress` draft
 *   POST delete_drawing  -> Owner or admin soft-delete of a completed drawing
 *   POST admin_ban       -> Admin-only user ban + hide all drawings/strokes
 */

session_start();

// Enable gzip compression when zlib is available (shrinks 116k+ stroke JSON payloads ~85%)
if (extension_loaded('zlib') && !ini_get('zlib.output_compression')) {
    @ob_start('ob_gzhandler');
}
header('Content-Type: application/json; charset=utf-8');

// Ensure uncaught exceptions and PHP fatal errors always emit valid JSON instead of HTML
set_exception_handler(function ($e) {
    http_response_code(500);
    echo json_encode(['error' => 'Server database error: ' . $e->getMessage()]);
    exit;
});

register_shutdown_function(function () {
    $err = error_get_last();
    if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
        }
        echo json_encode(['error' => 'PHP fatal error: ' . $err['message'] . ' (line ' . $err['line'] . ')']);
    }
});

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/mail_config.php';
require_once __DIR__ . '/canvas_schema.php';

ensure_canvas_schema($pdo);

const OVERLAP_MARGIN_PX = 4.0;
const MIN_STROKES_TO_PUBLISH = 3;
const REMEMBER_COOKIE_NAME = 'ds_canvas_remember';

// ============================================================================
// HTTP, Rate-Limit, and Input Validation Helpers
// ============================================================================

function json_response(array $payload, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($payload);
    exit;
}

function get_json_input(): array
{
    $raw = file_get_contents('php://input');
    if (!$raw) {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function get_client_ip(): string
{
    return substr((string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'), 0, 64);
}

/** Fixed-window rate limiter backed by MySQL (`canvas_rate_limits`). */
function check_rate_limit(PDO $pdo, string $key, int $maxHits, int $windowSec): bool
{
    $now = time();
    $stmt = $pdo->prepare("SELECT hits, window_start FROM canvas_rate_limits WHERE rate_key = ?");
    $stmt->execute([$key]);
    $row = $stmt->fetch();

    if (!$row || ($now - (int) $row['window_start']) >= $windowSec) {
        $up = $pdo->prepare("
            INSERT INTO canvas_rate_limits (rate_key, hits, window_start)
            VALUES (?, 1, ?)
            ON DUPLICATE KEY UPDATE hits = 1, window_start = VALUES(window_start)
        ");
        $up->execute([$key, $now]);
        return true;
    }

    if ((int) $row['hits'] >= $maxHits) {
        return false;
    }

    $inc = $pdo->prepare("UPDATE canvas_rate_limits SET hits = hits + 1 WHERE rate_key = ?");
    $inc->execute([$key]);
    return true;
}

/**
 * Normalizes emails to prevent alias farming (`user+alt@gmail.com` -> `user@gmail.com`,
 * Gmail dot stripping) and blocks common disposable/temporary email providers.
 */
function canonicalize_email(string $raw): ?array
{
    $trimmed = strtolower(trim($raw));
    if (!filter_var($trimmed, FILTER_VALIDATE_EMAIL) || strlen($trimmed) > 250) {
        return null;
    }
    [$local, $domain] = explode('@', $trimmed, 2);

    $disposableDomains = [
        'mailinator.com', 'tempmail.com', 'guerrillamail.com', '10minutemail.com',
        'yopmail.com', 'trashmail.com', 'sharklasers.com', 'getnada.com',
        'throwawaymail.com', 'dispostable.com', 'maildrop.cc', 'fakeinbox.com',
    ];
    if (in_array($domain, $disposableDomains, true)) {
        return null;
    }

    $plusPos = strpos($local, '+');
    if ($plusPos !== false) {
        $local = substr($local, 0, $plusPos);
    }

    if ($domain === 'googlemail.com') {
        $domain = 'gmail.com';
    }
    if ($domain === 'gmail.com') {
        $local = str_replace('.', '', $local);
    }

    if ($local === '') {
        return null;
    }

    return [
        'raw' => $trimmed,
        'canonical' => $local . '@' . $domain,
    ];
}

function validate_username(string $name): ?array
{
    $clean = trim($name);
    if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9 _-]{1,18}[A-Za-z0-9]$/', $clean)) {
        return null;
    }
    $clean = preg_replace('/\s+/', ' ', $clean);
    $lower = strtolower(str_replace(' ', '_', $clean));

    $blockedWords = ['admin', 'moderator', 'system', 'null', 'undefined'];
    foreach ($blockedWords as $bad) {
        if ($lower === $bad) {
            return null;
        }
    }

    return ['username' => $clean, 'lower' => $lower];
}

function pick_badge_color(string $seed): string
{
    $palette = ['#8b5cf6', '#14b8a6', '#10b981', '#3b82f6', '#ec4899', '#f59e0b', '#6366f1'];
    $idx = abs(crc32($seed)) % count($palette);
    return $palette[$idx];
}

// ============================================================================
// Session & Device-Remember Cookie Authentication Helpers
// ============================================================================

/**
 * Resolves the signed-in painter via PHP session or 90-day `ds_canvas_remember` cookie.
 * Prefixed with `canvas_` to avoid colliding with PHP's built-in `get_current_user()`.
 */
function canvas_get_current_user(PDO $pdo): ?array
{
    $userId = $_SESSION['canvas_user_id'] ?? null;

    if (!$userId && !empty($_COOKIE[REMEMBER_COOKIE_NAME])) {
        $rawToken = (string) $_COOKIE[REMEMBER_COOKIE_NAME];
        $hash = hash('sha256', $rawToken);
        $stmt = $pdo->prepare("
            SELECT user_id FROM canvas_device_tokens
            WHERE token_hash = ? AND expires_at > NOW()
            LIMIT 1
        ");
        $stmt->execute([$hash]);
        $foundId = $stmt->fetchColumn();
        if ($foundId) {
            $userId = (int) $foundId;
            $_SESSION['canvas_user_id'] = $userId;
        }
    }

    if (!$userId) {
        return null;
    }

    $stmt = $pdo->prepare("
        SELECT id, username, badge_color, role, is_banned, created_at
        FROM canvas_users WHERE id = ? LIMIT 1
    ");
    $stmt->execute([(int) $userId]);
    $user = $stmt->fetch();
    if (!$user || (int) $user['is_banned'] === 1) {
        unset($_SESSION['canvas_user_id']);
        return null;
    }

    return [
        'id' => (int) $user['id'],
        'username' => $user['username'],
        'badge_color' => $user['badge_color'],
        'role' => $user['role'],
        'created_at' => $user['created_at'],
    ];
}

function set_user_session_and_cookie(PDO $pdo, int $userId): void
{
    $_SESSION['canvas_user_id'] = $userId;
    $rawToken = bin2hex(random_bytes(32));
    $hash = hash('sha256', $rawToken);
    $stmt = $pdo->prepare("
        INSERT INTO canvas_device_tokens (user_id, token_hash, expires_at)
        VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 90 DAY))
    ");
    $stmt->execute([$userId, $hash]);

    $expires = time() + (90 * 86400);
    $secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    if (PHP_VERSION_ID >= 70300) {
        setcookie(REMEMBER_COOKIE_NAME, $rawToken, [
            'expires' => $expires,
            'path' => '/',
            'httponly' => true,
            'samesite' => 'Lax',
            'secure' => $secure,
        ]);
    } else {
        // PHP 7.2 positional fallback
        setcookie(REMEMBER_COOKIE_NAME, $rawToken, $expires, '/; samesite=Lax', '', $secure, true);
    }
}

// ============================================================================
// 2D Segment Distance Geometry (Server-Side Spatial Territory Guard)
// ============================================================================

function dist_point_to_seg_sq(float $px, float $py, float $ax, float $ay, float $bx, float $by): float
{
    $dx = $bx - $ax;
    $dy = $by - $ay;
    $lenSq = ($dx * $dx) + ($dy * $dy);
    if ($lenSq < 1e-6) {
        return (($px - $ax) * ($px - $ax)) + (($py - $ay) * ($py - $ay));
    }
    $t = max(0.0, min(1.0, (($px - $ax) * $dx + ($py - $ay) * $dy) / $lenSq));
    $projX = $ax + $t * $dx;
    $projY = $ay + $t * $dy;
    return (($px - $projX) * ($px - $projX)) + (($py - $projY) * ($py - $projY));
}

function orientation(float $ax, float $ay, float $bx, float $by, float $cx, float $cy): float
{
    return ($bx - $ax) * ($cy - $ay) - ($by - $ay) * ($cx - $ax);
}

function segments_intersect(
    float $ax, float $ay, float $bx, float $by,
    float $cx, float $cy, float $dx, float $dy
): bool {
    if (max($ax, $bx) < min($cx, $dx) || max($cx, $dx) < min($ax, $bx) ||
        max($ay, $by) < min($cy, $dy) || max($cy, $dy) < min($ay, $by)) {
        return false;
    }
    $o1 = orientation($ax, $ay, $bx, $by, $cx, $cy);
    $o2 = orientation($ax, $ay, $bx, $by, $dx, $dy);
    $o3 = orientation($cx, $cy, $dx, $dy, $ax, $ay);
    $o4 = orientation($cx, $cy, $dx, $dy, $bx, $by);
    return (($o1 > 0 && $o2 < 0) || ($o1 < 0 && $o2 > 0))
        && (($o3 > 0 && $o4 < 0) || ($o3 < 0 && $o4 > 0));
}

function dist_segments_sq(
    float $ax, float $ay, float $bx, float $by,
    float $cx, float $cy, float $dx, float $dy
): float {
    if (segments_intersect($ax, $ay, $bx, $by, $cx, $cy, $dx, $dy)) {
        return 0.0;
    }
    return min(
        dist_point_to_seg_sq($ax, $ay, $cx, $cy, $dx, $dy),
        dist_point_to_seg_sq($bx, $by, $cx, $cy, $dx, $dy),
        dist_point_to_seg_sq($cx, $cy, $ax, $ay, $bx, $by),
        dist_point_to_seg_sq($dx, $dy, $ax, $ay, $bx, $by)
    );
}

// ============================================================================
// Query Helpers (Public Endpoints Never Select or Expose User Emails)
// ============================================================================

function fetch_completed_drawings(PDO $pdo): array
{
    $stmt = $pdo->query("
        SELECT
            d.id, d.user_id, u.username, u.badge_color,
            d.title, d.caption, d.status, d.active_seconds,
            d.stroke_count, d.ink_length, d.top_colors_json,
            d.min_x, d.min_y, d.max_x, d.max_y,
            d.created_at, d.completed_at
        FROM canvas_drawings d
        INNER JOIN canvas_users u ON u.id = d.user_id
        WHERE d.status = 'completed' AND u.is_banned = 0
        ORDER BY d.completed_at DESC, d.id DESC
    ");
    $rows = [];
    foreach ($stmt->fetchAll() as $r) {
        $rows[] = [
            'id' => (int) $r['id'],
            'user_id' => (int) $r['user_id'],
            'username' => $r['username'],
            'badge_color' => $r['badge_color'],
            'title' => $r['title'],
            'caption' => $r['caption'],
            'status' => $r['status'],
            'active_seconds' => (int) $r['active_seconds'],
            'stroke_count' => (int) $r['stroke_count'],
            'ink_length' => round((float) $r['ink_length'], 1),
            'top_colors' => json_decode($r['top_colors_json'] ?: '[]', true) ?: [],
            'min_x' => (float) $r['min_x'],
            'min_y' => (float) $r['min_y'],
            'max_x' => (float) $r['max_x'],
            'max_y' => (float) $r['max_y'],
            'created_at' => $r['created_at'],
            'completed_at' => $r['completed_at'],
        ];
    }
    return $rows;
}

function fetch_leaderboard(PDO $pdo): array
{
    $stmt = $pdo->query("
        SELECT
            u.id AS user_id,
            u.username,
            u.badge_color,
            COUNT(d.id) AS drawing_count,
            COALESCE(SUM(d.ink_length), 0) AS total_ink,
            COALESCE(SUM(d.stroke_count), 0) AS total_strokes,
            COALESCE(SUM(d.active_seconds), 0) AS total_seconds,
            MAX(d.completed_at) AS last_published_at
        FROM canvas_users u
        INNER JOIN canvas_drawings d ON d.user_id = u.id AND d.status = 'completed'
        WHERE u.is_banned = 0
        GROUP BY u.id, u.username, u.badge_color
        HAVING drawing_count > 0
        ORDER BY total_ink DESC, drawing_count DESC
        LIMIT 50
    ");
    $board = [];
    $rank = 1;
    foreach ($stmt->fetchAll() as $r) {
        $board[] = [
            'rank' => $rank++,
            'user_id' => (int) $r['user_id'],
            'username' => $r['username'],
            'badge_color' => $r['badge_color'],
            'drawing_count' => (int) $r['drawing_count'],
            'total_ink' => round((float) $r['total_ink'], 1),
            'total_strokes' => (int) $r['total_strokes'],
            'total_seconds' => (int) $r['total_seconds'],
            'last_published_at' => $r['last_published_at'],
        ];
    }
    return $board;
}

function format_stroke_row(array $r): array
{
    return [
        'id' => (int) $r['id'],
        'user_id' => (int) $r['user_id'],
        'drawing_id' => (int) $r['drawing_id'],
        'start_x' => (float) $r['start_x'],
        'start_y' => (float) $r['start_y'],
        'end_x' => (float) $r['end_x'],
        'end_y' => (float) $r['end_y'],
        'color' => $r['color'],
        'size' => (int) $r['size'],
    ];
}

function get_user_active_drawing(PDO $pdo, int $userId): ?array
{
    $stmt = $pdo->prepare("
        SELECT id, user_id, title, caption, status, active_seconds, stroke_count, ink_length, min_x, min_y, max_x, max_y, created_at
        FROM canvas_drawings
        WHERE user_id = ? AND status = 'in_progress'
        ORDER BY id DESC LIMIT 1
    ");
    $stmt->execute([$userId]);
    $d = $stmt->fetch();
    if (!$d) {
        return null;
    }
    return [
        'id' => (int) $d['id'],
        'user_id' => (int) $d['user_id'],
        'title' => $d['title'],
        'caption' => $d['caption'],
        'status' => $d['status'],
        'active_seconds' => (int) $d['active_seconds'],
        'stroke_count' => (int) $d['stroke_count'],
        'ink_length' => round((float) $d['ink_length'], 1),
        'min_x' => (float) $d['min_x'],
        'min_y' => (float) $d['min_y'],
        'max_x' => (float) $d['max_x'],
        'max_y' => (float) $d['max_y'],
        'created_at' => $d['created_at'],
    ];
}

/** Recomputes stroke count, ink score, top 3 colors, and world bounding box for a drawing. */
function recompute_drawing_metrics(PDO $pdo, int $drawingId): void
{
    $stmt = $pdo->prepare("
        SELECT start_x, start_y, end_x, end_y, color, ink_length
        FROM canvas_strokes
        WHERE drawing_id = ? AND is_deleted = 0 AND color <> 'ERASER'
    ");
    $stmt->execute([$drawingId]);
    $rows = $stmt->fetchAll();

    if (count($rows) === 0) {
        $pdo->prepare("
            UPDATE canvas_drawings
            SET stroke_count = 0, ink_length = 0, top_colors_json = '[]', min_x = 0, min_y = 0, max_x = 0, max_y = 0
            WHERE id = ?
        ")->execute([$drawingId]);
        return;
    }

    $minX = INF; $minY = INF; $maxX = -INF; $maxY = -INF;
    $ink = 0.0;
    $colors = [];
    foreach ($rows as $r) {
        $minX = min($minX, (float) $r['start_x'], (float) $r['end_x']);
        $minY = min($minY, (float) $r['start_y'], (float) $r['end_y']);
        $maxX = max($maxX, (float) $r['start_x'], (float) $r['end_x']);
        $maxY = max($maxY, (float) $r['start_y'], (float) $r['end_y']);
        $ink += (float) $r['ink_length'];
        $c = strtoupper((string) $r['color']);
        $colors[$c] = ($colors[$c] ?? 0) + 1;
    }
    arsort($colors);
    $topColors = array_slice(array_keys($colors), 0, 3);

    $pdo->prepare("
        UPDATE canvas_drawings
        SET stroke_count = ?, ink_length = ?, top_colors_json = ?, min_x = ?, min_y = ?, max_x = ?, max_y = ?
        WHERE id = ?
    ")->execute([
        count($rows),
        round($ink, 2),
        json_encode($topColors),
        $minX,
        $minY,
        $maxX,
        $maxY,
        $drawingId,
    ]);
}

// ============================================================================
// Route Dispatch (`?action=...`)
// ============================================================================

$action = $_GET['action'] ?? '';

if ($action === 'bootstrap') {
    $user = canvas_get_current_user($pdo);
    $activeDrawing = $user ? get_user_active_drawing($pdo, $user['id']) : null;
    $drawings = fetch_completed_drawings($pdo);
    $leaderboard = fetch_leaderboard($pdo);

    // Stream strokeTuples row-by-row using PDO::FETCH_NUM so 116k+ rows use <5MB RAM
    $stmt = $pdo->query("
        SELECT s.id, s.user_id, s.drawing_id, s.start_x, s.start_y, s.end_x, s.end_y, s.color, s.size
        FROM canvas_strokes s
        INNER JOIN canvas_users u ON u.id = s.user_id
        LEFT JOIN canvas_drawings d ON d.id = s.drawing_id
        WHERE s.is_deleted = 0
          AND u.is_banned = 0
          AND (d.status IS NULL OR d.status <> 'deleted')
        ORDER BY s.id ASC
    ");

    http_response_code(200);
    echo '{"user":' . json_encode($user)
        . ',"activeDrawing":' . json_encode($activeDrawing)
        . ',"drawings":' . json_encode($drawings)
        . ',"leaderboard":' . json_encode($leaderboard)
        . ',"strokeTuples":[';

    $first = true;
    $lastId = 0;
    while ($r = $stmt->fetch(PDO::FETCH_NUM)) {
        $id = (int) $r[0];
        if ($id > $lastId) {
            $lastId = $id;
        }
        if (!$first) {
            echo ',';
        }
        $first = false;
        echo '[' . $id . ',' . (int) $r[1] . ',' . (int) $r[2] . ','
            . (float) $r[3] . ',' . (float) $r[4] . ','
            . (float) $r[5] . ',' . (float) $r[6] . ','
            . json_encode((string) $r[7]) . ',' . (int) $r[8] . ']';
    }

    echo '],"lastStrokeId":' . $lastId . '}';
    exit;
}

if ($action === 'sync') {
    $afterId = max(0, (int) ($_GET['after_id'] ?? 0));
    $stmt = $pdo->prepare("
        SELECT s.id, s.user_id, s.drawing_id, s.start_x, s.start_y, s.end_x, s.end_y, s.color, s.size
        FROM canvas_strokes s
        INNER JOIN canvas_users u ON u.id = s.user_id
        LEFT JOIN canvas_drawings d ON d.id = s.drawing_id
        WHERE s.id > ?
          AND s.is_deleted = 0
          AND u.is_banned = 0
          AND (d.status IS NULL OR d.status <> 'deleted')
        ORDER BY s.id ASC
    ");
    $stmt->execute([$afterId]);
    $newStrokes = [];
    $lastId = $afterId;
    foreach ($stmt->fetchAll() as $r) {
        $newStrokes[] = format_stroke_row($r);
        $lastId = max($lastId, (int) $r['id']);
    }

    $deletedStmt = $pdo->query("
        SELECT s.id FROM canvas_strokes s
        WHERE s.is_deleted = 1
        ORDER BY s.id DESC LIMIT 300
    ");
    $deletedIds = array_map('intval', $deletedStmt->fetchAll(PDO::FETCH_COLUMN));

    json_response([
        'newStrokes' => $newStrokes,
        'deletedIds' => $deletedIds,
        'drawings' => fetch_completed_drawings($pdo),
        'leaderboard' => fetch_leaderboard($pdo),
        'lastStrokeId' => $lastId,
    ]);
}

if ($action === 'request_code' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $ip = get_client_ip();
    if (!check_rate_limit($pdo, 'req_code_' . $ip, 10, 900)) {
        json_response(['error' => 'Too many verification attempts. Please wait a few minutes.'], 429);
    }

    $input = get_json_input();

    $emailInfo = canonicalize_email((string) ($input['email'] ?? ''));
    if (!$emailInfo) {
        json_response(['error' => 'Please enter a valid, non-disposable email address.'], 400);
    }

    // Enforce permanent 1:1 email <-> username binding
    $existingStmt = $pdo->prepare("
        SELECT id, username, username_lower, is_banned
        FROM canvas_users WHERE email_canonical = ? LIMIT 1
    ");
    $existingStmt->execute([$emailInfo['canonical']]);
    $existingUser = $existingStmt->fetch();

    if ($existingUser) {
        if ((int) $existingUser['is_banned'] === 1) {
            json_response(['error' => 'This email is not permitted on The Shared Field.'], 403);
        }
        $requestedName = trim((string) ($input['username'] ?? ''));
        if ($requestedName !== '' && strtolower(str_replace(' ', '_', preg_replace('/\s+/', ' ', $requestedName))) !== $existingUser['username_lower']) {
            json_response([
                'error' => 'This email is permanently bound to painter "' . $existingUser['username'] . '". Enter that name or sign in with your email.',
            ], 409);
        }
        $targetUsername = $existingUser['username'];
        $isNew = false;
    } else {
        $nameInfo = validate_username((string) ($input['username'] ?? ''));
        if (!$nameInfo) {
            json_response(['error' => 'Painter name must be 3–20 characters (letters, numbers, spaces, _ or -).'], 400);
        }
        $dupName = $pdo->prepare("SELECT id FROM canvas_users WHERE username_lower = ? LIMIT 1");
        $dupName->execute([$nameInfo['lower']]);
        if ($dupName->fetchColumn()) {
            json_response(['error' => 'That painter name is already claimed. Please choose another.'], 409);
        }
        $targetUsername = $nameInfo['username'];
        $isNew = true;
    }

    $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $codeHash = password_hash($code, PASSWORD_DEFAULT);

    // Invalidate prior unused codes for this email
    $pdo->prepare("UPDATE canvas_auth_codes SET used_at = NOW() WHERE email_canonical = ? AND used_at IS NULL")
        ->execute([$emailInfo['canonical']]);

    $pdo->prepare("
        INSERT INTO canvas_auth_codes (email_canonical, username_candidate, code_hash, expires_at, created_ip)
        VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE), ?)
    ")->execute([$emailInfo['canonical'], $targetUsername, $codeHash, $ip]);

    $mailRes = send_canvas_verification_email($emailInfo['raw'], $targetUsername, $code, $isNew);
    if (!$mailRes['ok']) {
        json_response(['error' => $mailRes['error'] ?: 'Could not send verification email.'], 500);
    }

    $resp = [
        'status' => 'code_sent',
        'isNewAccount' => $isNew,
        'username' => $targetUsername,
        'emailCanonicalHint' => $emailInfo['raw'],
    ];
    if ($mailRes['devCode'] !== null) {
        $resp['devPreviewCode'] = $mailRes['devCode'];
    }
    json_response($resp);
}

if ($action === 'verify_code' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $input = get_json_input();
    $emailInfo = canonicalize_email((string) ($input['email'] ?? ''));
    $code = preg_replace('/\D/', '', (string) ($input['code'] ?? ''));

    if (!$emailInfo || strlen($code) !== 6) {
        json_response(['error' => 'Enter your email and 6-digit verification code.'], 400);
    }

    $stmt = $pdo->prepare("
        SELECT id, username_candidate, code_hash, attempts
        FROM canvas_auth_codes
        WHERE email_canonical = ? AND used_at IS NULL AND expires_at > NOW()
        ORDER BY id DESC LIMIT 1
    ");
    $stmt->execute([$emailInfo['canonical']]);
    $row = $stmt->fetch();

    if (!$row) {
        json_response(['error' => 'Code expired or not found. Request a new code.'], 400);
    }

    if ((int) $row['attempts'] >= 5) {
        json_response(['error' => 'Too many incorrect code attempts. Request a new code.'], 429);
    }

    if (!password_verify($code, $row['code_hash'])) {
        $pdo->prepare("UPDATE canvas_auth_codes SET attempts = attempts + 1 WHERE id = ?")
            ->execute([(int) $row['id']]);
        json_response(['error' => 'Incorrect verification code.'], 400);
    }

    $pdo->prepare("UPDATE canvas_auth_codes SET used_at = NOW() WHERE id = ?")
        ->execute([(int) $row['id']]);

    $userStmt = $pdo->prepare("SELECT id, username, badge_color, role, is_banned FROM canvas_users WHERE email_canonical = ? LIMIT 1");
    $userStmt->execute([$emailInfo['canonical']]);
    $userRow = $userStmt->fetch();

    if ($userRow) {
        if ((int) $userRow['is_banned'] === 1) {
            json_response(['error' => 'Account is suspended.'], 403);
        }
        $userId = (int) $userRow['id'];
    } else {
        $nameInfo = validate_username($row['username_candidate']);
        if (!$nameInfo) {
            json_response(['error' => 'Invalid username state.'], 400);
        }
        $badgeColor = pick_badge_color($nameInfo['lower']);
        $ins = $pdo->prepare("
            INSERT INTO canvas_users (username, username_lower, email_canonical, email_raw, badge_color, role)
            VALUES (?, ?, ?, ?, ?, 'painter')
        ");
        $ins->execute([
            $nameInfo['username'],
            $nameInfo['lower'],
            $emailInfo['canonical'],
            $emailInfo['raw'],
            $badgeColor,
        ]);
        $userId = (int) $pdo->lastInsertId();
    }

    set_user_session_and_cookie($pdo, $userId);
    $user = canvas_get_current_user($pdo);
    $activeDrawing = $user ? get_user_active_drawing($pdo, $user['id']) : null;

    json_response([
        'status' => 'authenticated',
        'user' => $user,
        'activeDrawing' => $activeDrawing,
    ]);
}

if ($action === 'logout' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!empty($_COOKIE[REMEMBER_COOKIE_NAME])) {
        $hash = hash('sha256', (string) $_COOKIE[REMEMBER_COOKIE_NAME]);
        $pdo->prepare("DELETE FROM canvas_device_tokens WHERE token_hash = ?")->execute([$hash]);
        if (PHP_VERSION_ID >= 70300) {
            setcookie(REMEMBER_COOKIE_NAME, '', ['expires' => time() - 3600, 'path' => '/']);
        } else {
            setcookie(REMEMBER_COOKIE_NAME, '', time() - 3600, '/');
        }
    }
    unset($_SESSION['canvas_user_id']);
    json_response(['status' => 'logged_out']);
}

if ($action === 'start_drawing' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user) {
        json_response(['error' => 'Sign in with your verified email to paint.'], 401);
    }

    $existing = get_user_active_drawing($pdo, $user['id']);
    if ($existing) {
        json_response(['drawing' => $existing]);
    }

    $ins = $pdo->prepare("
        INSERT INTO canvas_drawings (user_id, title, status)
        VALUES (?, 'Untitled Drawing', 'in_progress')
    ");
    $ins->execute([$user['id']]);
    $drawing = get_user_active_drawing($pdo, $user['id']);
    json_response(['drawing' => $drawing]);
}

if ($action === 'save_strokes' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user) {
        json_response(['error' => 'Authentication required.'], 401);
    }

    if (!check_rate_limit($pdo, 'paint_user_' . $user['id'], 90, 60)) {
        json_response(['error' => 'Ink stamina recharging—slow down slightly!'], 429);
    }

    $input = get_json_input();
    $drawingId = (int) ($input['drawingId'] ?? 0);
    $activeSeconds = max(0, min(86400, (int) ($input['activeSeconds'] ?? 0)));
    $strokes = $input['strokes'] ?? [];

    if ($drawingId <= 0 || !is_array($strokes) || count($strokes) === 0) {
        json_response(['error' => 'Missing drawing or strokes.'], 400);
    }
    if (count($strokes) > 180) {
        $strokes = array_slice($strokes, 0, 180);
    }

    $dStmt = $pdo->prepare("SELECT id, user_id, status, active_seconds FROM canvas_drawings WHERE id = ? LIMIT 1");
    $dStmt->execute([$drawingId]);
    $drawing = $dStmt->fetch();
    if (!$drawing || (int) $drawing['user_id'] !== $user['id'] || $drawing['status'] !== 'in_progress') {
        json_response(['error' => 'Active drawing session not found.'], 403);
    }

    // Sanitize incoming stroke payload & compute batch bounding box for spatial query
    $bMinX = INF; $bMinY = INF; $bMaxX = -INF; $bMaxY = -INF;
    $validated = [];
    foreach ($strokes as $s) {
        if (!isset($s['start_x'], $s['start_y'], $s['end_x'], $s['end_y'], $s['color'], $s['size'])) {
            continue;
        }
        $sx = (float) $s['start_x'];
        $sy = (float) $s['start_y'];
        $ex = (float) $s['end_x'];
        $ey = (float) $s['end_y'];
        $color = strtoupper((string) $s['color']);
        $size = max(1, min(40, (int) $s['size']));

        if (!is_finite($sx) || !is_finite($sy) || !is_finite($ex) || !is_finite($ey)) continue;
        if (abs($sx) > 500000 || abs($sy) > 500000 || abs($ex) > 500000 || abs($ey) > 500000) continue;
        if (!preg_match('/^#[0-9A-F]{6}$/', $color)) continue;
        if (hypot($ex - $sx, $ey - $sy) > 2500.0) continue;

        $pad = ($size * 0.5) + 25.0;
        $bMinX = min($bMinX, $sx - $pad, $ex - $pad);
        $bMinY = min($bMinY, $sy - $pad, $ey - $pad);
        $bMaxX = max($bMaxX, $sx + $pad, $ex + $pad);
        $bMaxY = max($bMaxY, $sy + $pad, $ey + $pad);

        $validated[] = [
            'start_x' => $sx,
            'start_y' => $sy,
            'end_x' => $ex,
            'end_y' => $ey,
            'color' => $color,
            'size' => $size,
        ];
    }

    if (count($validated) === 0) {
        json_response(['savedStrokes' => [], 'rejectedCount' => count($strokes)]);
    }

    // Authoritative server-side Spatial Territory Guard (ignores legacy 'ERASER' strokes)
    $foreignStmt = $pdo->prepare("
        SELECT start_x, start_y, end_x, end_y, size
        FROM canvas_strokes s
        INNER JOIN canvas_users u ON u.id = s.user_id
        WHERE s.is_deleted = 0
          AND s.color <> 'ERASER'
          AND s.user_id <> ?
          AND u.is_banned = 0
          AND GREATEST(s.start_x, s.end_x) >= ?
          AND LEAST(s.start_x, s.end_x) <= ?
          AND GREATEST(s.start_y, s.end_y) >= ?
          AND LEAST(s.start_y, s.end_y) <= ?
    ");
    $foreignStmt->execute([$user['id'], $bMinX, $bMaxX, $bMinY, $bMaxY]);
    $foreignStrokes = $foreignStmt->fetchAll();

    $accepted = [];
    $rejectedCount = 0;

    foreach ($validated as $seg) {
        $blocked = false;
        $r1 = $seg['size'] * 0.5;
        foreach ($foreignStrokes as $f) {
            $r2 = ((int) $f['size']) * 0.5;
            $minAllowed = $r1 + $r2 + OVERLAP_MARGIN_PX;
            $dSq = dist_segments_sq(
                $seg['start_x'], $seg['start_y'], $seg['end_x'], $seg['end_y'],
                (float) $f['start_x'], (float) $f['start_y'], (float) $f['end_x'], (float) $f['end_y']
            );
            if ($dSq < ($minAllowed * $minAllowed)) {
                $blocked = true;
                break;
            }
        }
        if ($blocked) {
            $rejectedCount++;
        } else {
            $accepted[] = $seg;
        }
    }

    $savedRows = [];
    if (count($accepted) > 0) {
        $ins = $pdo->prepare("
            INSERT INTO canvas_strokes (user_id, drawing_id, start_x, start_y, end_x, end_y, color, size, ink_length)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $pdo->beginTransaction();
        foreach ($accepted as $seg) {
            $dist = hypot($seg['end_x'] - $seg['start_x'], $seg['end_y'] - $seg['start_y']);
            $ink = max(2.0, $dist) * (1.0 + ($seg['size'] / 20.0));
            $ins->execute([
                $user['id'],
                $drawingId,
                $seg['start_x'],
                $seg['start_y'],
                $seg['end_x'],
                $seg['end_y'],
                $seg['color'],
                $seg['size'],
                round($ink, 2),
            ]);
            $newId = (int) $pdo->lastInsertId();
            $savedRows[] = [
                'id' => $newId,
                'user_id' => $user['id'],
                'drawing_id' => $drawingId,
                'start_x' => $seg['start_x'],
                'start_y' => $seg['start_y'],
                'end_x' => $seg['end_x'],
                'end_y' => $seg['end_y'],
                'color' => $seg['color'],
                'size' => $seg['size'],
            ];
        }
        $pdo->commit();
        recompute_drawing_metrics($pdo, $drawingId);
    }

    if ($activeSeconds > (int) $drawing['active_seconds']) {
        $pdo->prepare("UPDATE canvas_drawings SET active_seconds = ? WHERE id = ?")
            ->execute([$activeSeconds, $drawingId]);
    }

    json_response([
        'savedStrokes' => $savedRows,
        'rejectedCount' => $rejectedCount,
        'drawing' => get_user_active_drawing($pdo, $user['id']),
    ]);
}

if ($action === 'erase_strokes' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user) {
        json_response(['error' => 'Authentication required.'], 401);
    }

    $input = get_json_input();
    $drawingId = (int) ($input['drawingId'] ?? 0);
    $strokeIds = $input['strokeIds'] ?? [];
    if ($drawingId <= 0 || !is_array($strokeIds) || count($strokeIds) === 0) {
        json_response(['erasedIds' => []]);
    }

    $cleanIds = array_values(array_unique(array_filter(array_map('intval', $strokeIds), function ($id) {
        return $id > 0;
    })));
    if (count($cleanIds) === 0) {
        json_response(['erasedIds' => []]);
    }
    if (count($cleanIds) > 250) {
        $cleanIds = array_slice($cleanIds, 0, 250);
    }

    // Only strokes inside the user's own `in_progress` drawing can be erased
    $dStmt = $pdo->prepare("SELECT id FROM canvas_drawings WHERE id = ? AND user_id = ? AND status = 'in_progress'");
    $dStmt->execute([$drawingId, $user['id']]);
    if (!$dStmt->fetchColumn()) {
        json_response(['error' => 'You can only erase strokes inside your active drawing.'], 403);
    }

    $placeholders = implode(',', array_fill(0, count($cleanIds), '?'));
    $params = array_merge([$user['id'], $drawingId], $cleanIds);
    $upd = $pdo->prepare("
        UPDATE canvas_strokes
        SET is_deleted = 1
        WHERE user_id = ? AND drawing_id = ? AND id IN ($placeholders)
    ");
    $upd->execute($params);
    recompute_drawing_metrics($pdo, $drawingId);

    json_response([
        'erasedIds' => $cleanIds,
        'drawing' => get_user_active_drawing($pdo, $user['id']),
    ]);
}

if ($action === 'finish_drawing' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user) {
        json_response(['error' => 'Authentication required.'], 401);
    }

    $input = get_json_input();
    $drawingId = (int) ($input['drawingId'] ?? 0);
    $activeSeconds = max(1, min(86400, (int) ($input['activeSeconds'] ?? 1)));
    $title = trim((string) ($input['title'] ?? ''));
    $caption = trim((string) ($input['caption'] ?? ''));

    $dStmt = $pdo->prepare("SELECT id, user_id, status FROM canvas_drawings WHERE id = ? LIMIT 1");
    $dStmt->execute([$drawingId]);
    $drawing = $dStmt->fetch();
    if (!$drawing || (int) $drawing['user_id'] !== $user['id'] || $drawing['status'] !== 'in_progress') {
        json_response(['error' => 'Active drawing not found.'], 404);
    }

    recompute_drawing_metrics($pdo, $drawingId);
    $countStmt = $pdo->prepare("SELECT stroke_count FROM canvas_drawings WHERE id = ?");
    $countStmt->execute([$drawingId]);
    $strokeCount = (int) $countStmt->fetchColumn();

    if ($strokeCount < MIN_STROKES_TO_PUBLISH) {
        json_response([
            'error' => 'Paint at least ' . MIN_STROKES_TO_PUBLISH . ' strokes before publishing your drawing.',
        ], 400);
    }

    if ($title === '') {
        $existingCompleted = $pdo->prepare("SELECT COUNT(*) FROM canvas_drawings WHERE user_id = ? AND status = 'completed'");
        $existingCompleted->execute([$user['id']]);
        $num = ((int) $existingCompleted->fetchColumn()) + 1;
        $title = "Untitled #{$num}";
    } else {
        $title = function_exists('mb_substr') ? mb_substr($title, 0, 80) : substr($title, 0, 80);
    }
    $caption = function_exists('mb_substr') ? mb_substr($caption, 0, 140) : substr($caption, 0, 140);

    $pdo->prepare("
        UPDATE canvas_drawings
        SET title = ?, caption = ?, status = 'completed', active_seconds = ?, completed_at = NOW()
        WHERE id = ?
    ")->execute([$title, $caption, $activeSeconds, $drawingId]);

    json_response([
        'status' => 'completed',
        'drawings' => fetch_completed_drawings($pdo),
        'leaderboard' => fetch_leaderboard($pdo),
    ]);
}

if ($action === 'discard_drawing' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user) {
        json_response(['error' => 'Authentication required.'], 401);
    }
    $input = get_json_input();
    $drawingId = (int) ($input['drawingId'] ?? 0);

    $dStmt = $pdo->prepare("SELECT id FROM canvas_drawings WHERE id = ? AND user_id = ? AND status = 'in_progress'");
    $dStmt->execute([$drawingId, $user['id']]);
    if (!$dStmt->fetchColumn()) {
        json_response(['error' => 'Draft not found.'], 404);
    }

    $pdo->prepare("UPDATE canvas_strokes SET is_deleted = 1 WHERE drawing_id = ? AND user_id = ?")->execute([$drawingId, $user['id']]);
    $pdo->prepare("UPDATE canvas_drawings SET status = 'deleted' WHERE id = ? AND user_id = ?")->execute([$drawingId, $user['id']]);
    json_response(['status' => 'discarded']);
}

if ($action === 'delete_drawing' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user) {
        json_response(['error' => 'Authentication required.'], 401);
    }
    $input = get_json_input();
    $drawingId = (int) ($input['drawingId'] ?? 0);

    $dStmt = $pdo->prepare("SELECT id, user_id FROM canvas_drawings WHERE id = ? AND status <> 'deleted'");
    $dStmt->execute([$drawingId]);
    $d = $dStmt->fetch();
    if (!$d) {
        json_response(['error' => 'Drawing not found.'], 404);
    }
    if ((int) $d['user_id'] !== $user['id'] && $user['role'] !== 'admin') {
        json_response(['error' => 'You can only delete your own drawings.'], 403);
    }

    $pdo->prepare("UPDATE canvas_strokes SET is_deleted = 1 WHERE drawing_id = ?")->execute([$drawingId]);
    $pdo->prepare("UPDATE canvas_drawings SET status = 'deleted' WHERE id = ?")->execute([$drawingId]);

    json_response([
        'status' => 'deleted',
        'drawings' => fetch_completed_drawings($pdo),
        'leaderboard' => fetch_leaderboard($pdo),
    ]);
}

if ($action === 'admin_ban' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = canvas_get_current_user($pdo);
    if (!$user || $user['role'] !== 'admin') {
        json_response(['error' => 'Admin privileges required.'], 403);
    }
    $input = get_json_input();
    $targetUserId = (int) ($input['userId'] ?? 0);
    if ($targetUserId <= 0 || $targetUserId === $user['id']) {
        json_response(['error' => 'Invalid target user.'], 400);
    }

    $pdo->prepare("UPDATE canvas_users SET is_banned = 1 WHERE id = ?")->execute([$targetUserId]);
    $pdo->prepare("UPDATE canvas_drawings SET status = 'deleted' WHERE user_id = ?")->execute([$targetUserId]);
    $pdo->prepare("UPDATE canvas_strokes SET is_deleted = 1 WHERE user_id = ?")->execute([$targetUserId]);

    json_response([
        'status' => 'banned',
        'drawings' => fetch_completed_drawings($pdo),
        'leaderboard' => fetch_leaderboard($pdo),
    ]);
}

json_response(['error' => 'Unknown API action.'], 400);
