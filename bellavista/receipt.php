<?php
// Guest receipt page: receipt.php?id=<payment id>. A guest can only open receipts of their own bookings.
ini_set('display_errors', 0);
date_default_timezone_set('Asia/Manila');
require_once __DIR__ . '/includes/core.php';
require_once __DIR__ . '/includes/receipt.php';
session_set_cookie_params([
  'lifetime' => 0, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
  'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
]);
session_start();
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: private, no-store');

function receipt_msg(string $text, int $code): void
{
  http_response_code($code);
  echo '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Receipt</title>'
     . '<body style="font:16px/1.5 system-ui,sans-serif;background:#f2ecdc;color:#2f2b1d;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px">'
     . '<div style="max-width:420px;background:#fffdf8;border:1px solid #e4dac2;border-radius:20px;padding:26px;text-align:center">'
     . '<p style="margin:0 0 14px">' . htmlspecialchars($text) . '</p><a href="account.html" style="color:#5c5436">← My bookings</a></div></body>';
  exit;
}

try { $pdo = bv_pdo(); } catch (Exception $e) { receipt_msg('Cannot connect to the database.', 500); }
if (empty($_SESSION['cid'])) receipt_msg('Please log in to view your receipt.', 401);
$d = receipt_load((int)($_GET['id'] ?? 0), (int)$_SESSION['cid']);
if (!$d) receipt_msg('Receipt not found.', 404);
echo receipt_html($d, 'images/logo.png', 'account.html', 'My bookings');
