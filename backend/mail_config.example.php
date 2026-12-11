<?php
/**
 * Outgoing Email Configuration Template (copy to `mail_config.php` in production)
 *
 * WHY THIS EXISTS:
 * Visitors verify their email via a 6-digit one-time code before claiming a painter
 * name. this server needs a "From" mailbox on my domain (e.g. noreply@yourdomain.com)
 * to dispatch these codes. .
 *
 
 *
 * LOCAL DEV MODE:
 *   When running on localhost / 127.0.0.1 with empty SMTP credentials, the 6-digit
 *   OTP is returned in `devPreviewCode` so you can test the full signup flow offline.
 */

if (!defined('CANVAS_HMAC_SECRET')) {
    define('CANVAS_HMAC_SECRET', 'replace-with-a-long-random-secret-string');
}

if (!defined('SMTP_HOST')) {
    define('SMTP_HOST', 'smtp.hostinger.com');
}
if (!defined('SMTP_PORT')) {
    define('SMTP_PORT', 465); // 465 for SSL, 587 for STARTTLS
}
if (!defined('SMTP_USER')) {
    define('SMTP_USER', ''); // e.g. 'noreply@yourdomain.com'
}
if (!defined('SMTP_PASS')) {
    define('SMTP_PASS', ''); // Mailbox password
}
if (!defined('SMTP_FROM_EMAIL')) {
    define('SMTP_FROM_EMAIL', 'noreply@yourdomain.com');
}
if (!defined('SMTP_FROM_NAME')) {
    define('SMTP_FROM_NAME', 'The Shared Field');
}

function is_local_dev_request(): bool
{
    $remote = $_SERVER['REMOTE_ADDR'] ?? '';
    $host = strtolower($_SERVER['HTTP_HOST'] ?? '');
    $hostOnly = explode(':', $host)[0];
    return in_array($remote, ['127.0.0.1', '::1'], true)
        || in_array($hostOnly, ['localhost', '127.0.0.1'], true);
}

/** Reads multi-line SMTP server status codes and checks against `$expectedCodes`. */
function smtp_expect($socket, array $expectedCodes): bool
{
    $response = '';
    while (($line = fgets($socket, 515)) !== false) {
        $response .= $line;
        if (strlen($line) < 4 || $line[3] === ' ') {
            break;
        }
    }
    $code = (int) substr($response, 0, 3);
    return in_array($code, $expectedCodes, true);
}

function smtp_send_command($socket, string $command, array $expectedCodes): bool
{
    fwrite($socket, $command . "\r\n");
    return smtp_expect($socket, $expectedCodes);
}

/**
 * Pure-PHP SMTP client (requires zero Composer packages or external SDKs).
 * Supports SSL (port 465), STARTTLS (port 587), PHP `mail()` fallback, and
 * localhost dev-preview mode.
 */
function send_canvas_verification_email(
    string $toEmail,
    string $username,
    string $code,
    bool $isNewAccount
): array {
    $subject = $isNewAccount
        ? "Your Shared Field verification code: {$code}"
        : "Your Shared Field sign-in code: {$code}";

    $actionText = $isNewAccount
        ? "Welcome to The Shared Field, {$username}! Enter this code to lock in your painter name:"
        : "Welcome back, {$username}! Enter this code to sign in on your device:";

    $htmlBody = "<!DOCTYPE html><html><body style=\"font-family:Inter,Arial,sans-serif;background:#f8fafc;padding:24px;color:#334155;\">"
        . "<div style=\"max-width:460px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;border:1px solid #e2e8f0;\">"
        . "<p style=\"margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#8b5cf6;text-transform:uppercase;\">The Shared Field</p>"
        . "<h2 style=\"margin:0 0 12px;font-size:20px;color:#0f172a;\">Verification Code</h2>"
        . "<p style=\"margin:0 0 20px;font-size:14px;line-height:1.5;\">" . htmlspecialchars($actionText, ENT_QUOTES, 'UTF-8') . "</p>"
        . "<div style=\"background:#f5f3ff;border:1px solid #ddd6fe;border-radius:12px;padding:16px;text-align:center;font-size:28px;font-weight:800;letter-spacing:0.25em;color:#5b21b6;\">{$code}</div>"
        . "<p style=\"margin:20px 0 0;font-size:12px;color:#64748b;\">This code expires in 10 minutes. Your email is never shown publicly.</p>"
        . "</div></body></html>";

    if (SMTP_USER === '' || SMTP_PASS === '') {
        if (is_local_dev_request()) {
            return ['ok' => true, 'devCode' => $code, 'error' => null];
        }
        $headers = "MIME-Version: 1.0\r\n"
            . "Content-type: text/html; charset=UTF-8\r\n"
            . "From: " . SMTP_FROM_NAME . " <" . SMTP_FROM_EMAIL . ">\r\n";
        $sent = @mail($toEmail, $subject, $htmlBody, $headers);
        return $sent
            ? ['ok' => true, 'devCode' => null, 'error' => null]
            : ['ok' => false, 'devCode' => null, 'error' => 'Email delivery is not configured on the server yet.'];
    }

    $transport = ((int) SMTP_PORT === 465) ? 'ssl://' : 'tcp://';
    $socket = @stream_socket_client(
        $transport . SMTP_HOST . ':' . (int) SMTP_PORT,
        $errno,
        $errstr,
        12
    );

    if (!$socket) {
        return ['ok' => false, 'devCode' => null, 'error' => "SMTP connection failed: {$errstr}"];
    }

    stream_set_timeout($socket, 12);
    $ok = smtp_expect($socket, [220])
        && smtp_send_command($socket, 'EHLO ' . ($_SERVER['HTTP_HOST'] ?? 'localhost'), [250]);

    if ($ok && (int) SMTP_PORT === 587) {
        $ok = smtp_send_command($socket, 'STARTTLS', [220])
            && @stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)
            && smtp_send_command($socket, 'EHLO ' . ($_SERVER['HTTP_HOST'] ?? 'localhost'), [250]);
    }

    if ($ok) {
        $ok = smtp_send_command($socket, 'AUTH LOGIN', [334])
            && smtp_send_command($socket, base64_encode(SMTP_USER), [334])
            && smtp_send_command($socket, base64_encode(SMTP_PASS), [235])
            && smtp_send_command($socket, 'MAIL FROM:<' . SMTP_FROM_EMAIL . '>', [250])
            && smtp_send_command($socket, 'RCPT TO:<' . $toEmail . '>', [250, 251])
            && smtp_send_command($socket, 'DATA', [354]);
    }

    if ($ok) {
        $message = "From: " . SMTP_FROM_NAME . " <" . SMTP_FROM_EMAIL . ">\r\n"
            . "To: <{$toEmail}>\r\n"
            . "Subject: =?UTF-8?B?" . base64_encode($subject) . "?=\r\n"
            . "MIME-Version: 1.0\r\n"
            . "Content-Type: text/html; charset=UTF-8\r\n"
            . "Content-Transfer-Encoding: base64\r\n\r\n"
            . chunk_split(base64_encode($htmlBody))
            . "\r\n.";
        fwrite($socket, $message . "\r\n");
        $ok = smtp_expect($socket, [250]);
    }

    @fwrite($socket, "QUIT\r\n");
    @fclose($socket);

    return $ok
        ? ['ok' => true, 'devCode' => null, 'error' => null]
        : ['ok' => false, 'devCode' => null, 'error' => 'Failed to dispatch verification email via SMTP.'];
}
