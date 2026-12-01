<?php
declare(strict_types=1);

/**
 * config.php - settings and shared helpers for the Bella Vista admin portal.
 * Database settings are NOT here: they live in ../includes/db_config.php (one place for the whole project).
 */

require_once __DIR__ . '/../includes/core.php';   // business rules shared with the guest website (also sets the time zone)

const CHECK_IN_TIME = '2:00 PM';
const CHECK_OUT_TIME = '12:00 NN';
const SESSION_IDLE_SECONDS = 1800; // auto log-out after 30 minutes of inactivity

// Own session name so this portal never clashes with the guest website's session.
session_name('bv_admin');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'httponly' => true,
    'samesite' => 'Lax',
    'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
]);
if (session_status() === PHP_SESSION_NONE) {
    session_start();
}

/** One shared connection (the business-rule functions in core.php use the global $pdo). */
function db(): PDO
{
    global $pdo;
    if (!isset($pdo)) {
        $pdo = bv_pdo();
    }
    return $pdo;
}

function e($value): string
{
    return htmlspecialchars((string)$value, ENT_QUOTES, 'UTF-8');
}

function csrf_token(): string
{
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

function csrf_check(?string $token): bool
{
    return !empty($_SESSION['csrf']) && is_string($token) && hash_equals($_SESSION['csrf'], $token);
}

/** True when a staff member is logged in and has not been idle too long. */
function auth_ok(): bool
{
    if (empty($_SESSION['staff_id'])) {
        return false;
    }
    if (time() - (int)($_SESSION['last_seen'] ?? 0) > SESSION_IDLE_SECONDS) {
        $_SESSION = [];
        return false;
    }
    $_SESSION['last_seen'] = time();
    return true;
}

function require_login(): void
{
    if (!auth_ok()) {
        header('Location: login.php');
        exit;
    }
}

function is_super(): bool
{
    return ($_SESSION['role'] ?? '') === 'super_admin';
}

/** Staff password rule: PW_MIN+ characters, not the user name and not one of the starter passwords. */
function staff_pw_error(string $pw, string $username = ''): ?string
{
    if (mb_strlen($pw) < PW_MIN) {
        return 'The new password must be at least ' . PW_MIN . ' characters long.';
    }
    if ($username !== '' && strtolower($pw) === strtolower($username)) {
        return 'The password cannot be the same as the username.';
    }
    if (in_array($pw, DEFAULT_STAFF_PASSWORDS, true)) {
        return 'Please choose your own password, not the starter password.';
    }
    return null;
}
