<?php
/**
 * guest.php - opens the guest website from the admin portal as a signed-out visitor.
 * The admin portal and the guest website use separate sessions, so this closes the guest session
 * (default session name, same cookie settings as api/config.php) before redirecting.
 * The staff session (bv_admin) is not touched.
 */
session_set_cookie_params([
    'lifetime' => 0, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
    'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
]);
session_start();
$_SESSION = [];
if (ini_get('session.use_cookies')) {
    $p = session_get_cookie_params();
    setcookie(session_name(), '', time() - 3600, $p['path'], $p['domain'] ?? '', !empty($p['secure']), true);
}
session_destroy();

header('Cache-Control: no-store');
header('Location: ../index.html');
exit;
