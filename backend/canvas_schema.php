<?php
/**
 *  MySQL Schema Migration for The Shared Field v2 (`canvas_schema.php`)
 *
 * Design notes:
 *  - Starts with a fast-path `SELECT 1` check so already-upgraded databases skip
 *    DDL metadata locks on every API request.
 *  - Migrates large v1 `canvas_strokes` tables (116k+ rows) using single-query
 *    bulk SQL instead of PHP row-by-row loops to avoid shared-hosting timeouts.
 *  - Assigns legacy v1 strokes to a non-login archive user (`Ethan, Katie, Alan,
 *    Sadie & More`) while keeping my admin account (`Daniel Sage`)
 *    clean on the leaderboard.
 */

function ensure_canvas_schema(PDO $pdo): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;

    // Fast path: if tables and v2 columns already exist, exit in < 1ms
    try {
        $pdo->query("SELECT 1 FROM canvas_users LIMIT 1");
        $pdo->query("SELECT 1 FROM canvas_drawings LIMIT 1");
        $hasUserId = $pdo->query("SHOW COLUMNS FROM canvas_strokes LIKE 'user_id'")->fetch();
        if ($hasUserId) {
            return;
        }
    } catch (\Throwable $e) {
        // Proceed with table creation / migration below
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(64) NOT NULL,
            username_lower VARCHAR(64) NOT NULL,
            email_canonical VARCHAR(255) NOT NULL,
            email_raw VARCHAR(255) NOT NULL,
            badge_color VARCHAR(16) NOT NULL DEFAULT '#8b5cf6',
            role ENUM('painter', 'admin') NOT NULL DEFAULT 'painter',
            is_banned TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_username_lower (username_lower),
            UNIQUE KEY uniq_email_canonical (email_canonical)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_auth_codes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            email_canonical VARCHAR(255) NOT NULL,
            username_candidate VARCHAR(32) NOT NULL,
            code_hash VARCHAR(255) NOT NULL,
            attempts INT NOT NULL DEFAULT 0,
            expires_at DATETIME NOT NULL,
            used_at DATETIME NULL,
            created_ip VARCHAR(64) NOT NULL DEFAULT '',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_email_active (email_canonical, used_at, expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_device_tokens (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            token_hash CHAR(64) NOT NULL,
            expires_at DATETIME NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_token_hash (token_hash),
            INDEX idx_user_expires (user_id, expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_nonces (
            nonce CHAR(64) PRIMARY KEY,
            used_at DATETIME NULL,
            expires_at DATETIME NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_rate_limits (
            rate_key VARCHAR(128) PRIMARY KEY,
            hits INT NOT NULL DEFAULT 0,
            window_start INT NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_drawings (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            title VARCHAR(80) NOT NULL DEFAULT 'Untitled',
            caption VARCHAR(140) NOT NULL DEFAULT '',
            status ENUM('in_progress', 'completed', 'deleted') NOT NULL DEFAULT 'in_progress',
            active_seconds INT NOT NULL DEFAULT 0,
            stroke_count INT NOT NULL DEFAULT 0,
            ink_length DOUBLE NOT NULL DEFAULT 0,
            top_colors_json TEXT NULL,
            min_x DOUBLE NOT NULL DEFAULT 0,
            min_y DOUBLE NOT NULL DEFAULT 0,
            max_x DOUBLE NOT NULL DEFAULT 0,
            max_y DOUBLE NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            completed_at DATETIME NULL,
            INDEX idx_user_status (user_id, status),
            INDEX idx_status_ink (status, ink_length)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS canvas_strokes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            drawing_id INT NULL,
            start_x DOUBLE NOT NULL,
            start_y DOUBLE NOT NULL,
            end_x DOUBLE NOT NULL,
            end_y DOUBLE NOT NULL,
            color VARCHAR(16) NOT NULL,
            size INT NOT NULL,
            ink_length DOUBLE NOT NULL DEFAULT 0,
            is_deleted TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_deleted_id (is_deleted, id),
            INDEX idx_drawing (drawing_id, is_deleted),
            INDEX idx_user (user_id, is_deleted)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    // Safely extend pre-existing v1 `canvas_strokes` columns if upgrading in-place
    $cols = [];
    foreach ($pdo->query("SHOW COLUMNS FROM canvas_strokes")->fetchAll() as $col) {
        $cols[$col['Field']] = $col;
    }
    if (!isset($cols['id'])) {
        $pdo->exec("ALTER TABLE canvas_strokes ADD COLUMN id INT AUTO_INCREMENT PRIMARY KEY FIRST");
    }
    if (!isset($cols['user_id'])) {
        $pdo->exec("ALTER TABLE canvas_strokes ADD COLUMN user_id INT NULL AFTER id, ADD INDEX idx_user (user_id, is_deleted)");
    }
    if (!isset($cols['drawing_id'])) {
        $pdo->exec("ALTER TABLE canvas_strokes ADD COLUMN drawing_id INT NULL AFTER user_id, ADD INDEX idx_drawing (drawing_id, is_deleted)");
    }
    if (!isset($cols['ink_length'])) {
        $pdo->exec("ALTER TABLE canvas_strokes ADD COLUMN ink_length DOUBLE NOT NULL DEFAULT 0 AFTER size");
    }
    if (!isset($cols['is_deleted'])) {
        $pdo->exec("ALTER TABLE canvas_strokes ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0 AFTER ink_length, ADD INDEX idx_deleted_id (is_deleted, id)");
    }
    if (!isset($cols['created_at'])) {
        $pdo->exec("ALTER TABLE canvas_strokes ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP");
    }
    if (isset($cols['start_x']) && stripos((string) $cols['start_x']['Type'], 'int') !== false) {
        $pdo->exec("ALTER TABLE canvas_strokes MODIFY start_x DOUBLE NOT NULL, MODIFY start_y DOUBLE NOT NULL, MODIFY end_x DOUBLE NOT NULL, MODIFY end_y DOUBLE NOT NULL, MODIFY color VARCHAR(16) NOT NULL");
    }

    // Seed site admin account (replace email as needed)
    $founderStmt = $pdo->prepare("SELECT id FROM canvas_users WHERE username_lower = 'daniel_sage' LIMIT 1");
    $founderStmt->execute();
    $founderId = $founderStmt->fetchColumn();

    if (!$founderId) {
        $insFounder = $pdo->prepare("
            INSERT INTO canvas_users (username, username_lower, email_canonical, email_raw, badge_color, role)
            VALUES ('Daniel Sage', 'daniel_sage', 'danieldagedj@gmail.com', 'danieldagedj@gmail.com', '#8b5cf6', 'admin')
        ");
        $insFounder->execute();
    }

    // Fast pure-SQL bulk migration for any unassigned v1 strokes
    $hasUnassigned = $pdo->query("SELECT 1 FROM canvas_strokes WHERE user_id IS NULL LIMIT 1")->fetchColumn();
    if ($hasUnassigned) {
        $crewStmt = $pdo->prepare("SELECT id FROM canvas_users WHERE username_lower = 'legacy_original_crew' LIMIT 1");
        $crewStmt->execute();
        $crewId = $crewStmt->fetchColumn();
        if (!$crewId) {
            $pdo->prepare("
                INSERT INTO canvas_users (username, username_lower, email_canonical, email_raw, badge_color, role)
                VALUES ('Ethan, Katie, Alan, Sadie & More', 'legacy_original_crew', 'legacy-archive@local.invalid', 'legacy-archive@local.invalid', '#14b8a6', 'painter')
            ")->execute();
            $crewId = (int) $pdo->lastInsertId();
        } else {
            $crewId = (int) $crewId;
        }

        $legacyDrawingStmt = $pdo->prepare("
            SELECT id FROM canvas_drawings
            WHERE user_id = ? AND title = 'Original Shared Field'
            ORDER BY id ASC LIMIT 1
        ");
        $legacyDrawingStmt->execute([$crewId]);
        $legacyDrawingId = $legacyDrawingStmt->fetchColumn();

        if (!$legacyDrawingId) {
            $insLegacy = $pdo->prepare("
                INSERT INTO canvas_drawings (user_id, title, caption, status, active_seconds, completed_at)
                VALUES (?, 'Original Shared Field', 'Original canvas by Ethan, Katie, Alan, Sadie, and more', 'completed', 0, NOW())
            ");
            $insLegacy->execute([$crewId]);
            $legacyDrawingId = (int) $pdo->lastInsertId();
        } else {
            $legacyDrawingId = (int) $legacyDrawingId;
        }

        $bulkUpdate = $pdo->prepare("
            UPDATE canvas_strokes
            SET
                user_id = ?,
                drawing_id = ?,
                ink_length = CASE
                    WHEN color = 'ERASER' THEN 0
                    ELSE ROUND(GREATEST(2, SQRT(POW(end_x - start_x, 2) + POW(end_y - start_y, 2))) * (1 + (size / 20)), 2)
                END
            WHERE user_id IS NULL
        ");
        $bulkUpdate->execute([$crewId, $legacyDrawingId]);

        $statsStmt = $pdo->prepare("
            SELECT
                COUNT(*) AS cnt,
                COALESCE(SUM(ink_length), 0) AS total_ink,
                COALESCE(MIN(LEAST(start_x, end_x)), 0) AS b_min_x,
                COALESCE(MIN(LEAST(start_y, end_y)), 0) AS b_min_y,
                COALESCE(MAX(GREATEST(start_x, end_x)), 0) AS b_max_x,
                COALESCE(MAX(GREATEST(start_y, end_y)), 0) AS b_max_y
            FROM canvas_strokes
            WHERE drawing_id = ? AND is_deleted = 0 AND color <> 'ERASER'
        ");
        $statsStmt->execute([$legacyDrawingId]);
        $stats = $statsStmt->fetch();

        $topColorStmt = $pdo->prepare("
            SELECT UPPER(color) AS hex, COUNT(*) AS freq
            FROM canvas_strokes
            WHERE drawing_id = ? AND is_deleted = 0 AND color <> 'ERASER'
            GROUP BY UPPER(color)
            ORDER BY freq DESC
            LIMIT 3
        ");
        $topColorStmt->execute([$legacyDrawingId]);
        $topColors = array_values(array_filter(array_column($topColorStmt->fetchAll(), 'hex')));

        $updDrawing = $pdo->prepare("
            UPDATE canvas_drawings
            SET stroke_count = ?, ink_length = ?, top_colors_json = ?, min_x = ?, min_y = ?, max_x = ?, max_y = ?
            WHERE id = ?
        ");
        $updDrawing->execute([
            (int) ($stats['cnt'] ?? 0),
            round((float) ($stats['total_ink'] ?? 0), 2),
            json_encode($topColors),
            (float) ($stats['b_min_x'] ?? 0),
            (float) ($stats['b_min_y'] ?? 0),
            (float) ($stats['b_max_x'] ?? 0),
            (float) ($stats['b_max_y'] ?? 0),
            $legacyDrawingId,
        ]);
    }
}
