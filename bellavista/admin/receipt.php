<?php
declare(strict_types=1);

/** Staff receipt page: receipt.php?id=<payment id>. Any payment can be opened by a logged-in staff member. */
ini_set('display_errors', '0');
require __DIR__ . '/config.php';
require_once __DIR__ . '/../includes/receipt.php';

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: private, no-store');
if (!auth_ok() || ($_SESSION['role'] ?? '') === 'housekeeping') {   // housekeeping accounts never see payments
    http_response_code(401);
    echo '<!DOCTYPE html><meta charset="utf-8"><title>Receipt</title><p style="font:16px system-ui;padding:30px">Your session expired. <a href="login.php">Log in again</a>.</p>';
    exit;
}
$pdo = db();
$d = receipt_load((int)($_GET['id'] ?? 0));
if (!$d) {
    http_response_code(404);
    echo '<!DOCTYPE html><meta charset="utf-8"><title>Receipt</title><p style="font:16px system-ui;padding:30px">Receipt not found.</p>';
    exit;
}
echo receipt_html($d, 'assets/img/logo.png', 'javascript:window.close()', 'Close');
