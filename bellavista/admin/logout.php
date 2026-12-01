<?php
require __DIR__ . '/config.php';

$_SESSION = [];
if (ini_get('session.use_cookies')) {
    $p = session_get_cookie_params();
    setcookie(session_name(), '', time() - 3600, $p['path'], $p['domain'] ?? '', false, true);
}
session_destroy();

header('Location: login.php');
exit;
