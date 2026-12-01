<?php
// Database connection + shared helpers (business rules live here, on the server)
ini_set('display_errors', 0);
date_default_timezone_set('Asia/Manila');
require_once __DIR__ . '/../includes/core.php';   // database settings + business rules shared with the admin portal
// Guest session cookie: not readable by scripts, not sent along with requests started by other websites, and https-only when the site uses https.
session_set_cookie_params([
  'lifetime' => 0, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
  'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
]);
session_start();
header('Content-Type: application/json; charset=utf-8');

// ---- Customer service chat ----
// The chat bubble on the website always works: an automatic assistant answers with live rates and rules, and the front desk can
// take over from Admin portal > Chat. OPTIONAL: paste an Anthropic API key (https://console.anthropic.com) so the assistant writes its
// answers with AI instead (needs PHP cURL; it only gets the hotel's facts and the guest's own bookings). Leave empty to stay rule-based.
const CHAT_AI_KEY   = '';                   // e.g. sk-ant-xxxxxxxx  (keep private, never put in JS)
const CHAT_AI_MODEL = 'claude-haiku-5-5';

// ---- Hotel name (shown on receipts) ----
const HOTEL_NAME = 'Bella Vista Hotel & Events Place';

// ---- Forgot password ----
// A guest picks a new password with just their email (no emailed link).
const RESET_WITHOUT_EMAIL = true;        // Insecure on a real site: anyone who knows an email can reset it. Set false to disable (then the front desk resets passwords).

set_exception_handler(function ($e) {
  if ($e instanceof ApiError) { http_response_code($e->status); echo json_encode(['error' => $e->getMessage()]); exit; }
  error_log('[bellavista] ' . $e->getMessage());
  http_response_code(500);   // a missing table usually means sql/bellavista.sql has not been imported yet
  echo json_encode(['error' => 'Server error. If you just updated the files, re-import sql/bellavista.sql in phpMyAdmin (see README).']); exit;
});
try { $pdo = bv_pdo(); } catch (Exception $e) {
  http_response_code(500);
  echo json_encode(['error' => 'Cannot connect to the database. Start MySQL in XAMPP and import sql/bellavista.sql.']); exit;
}
function out($d, $c = 200) { http_response_code($c); echo json_encode($d); exit; }
function in_() { return json_decode(file_get_contents('php://input'), true) ?: []; }
// First / middle / last name from the request. First and last are required, middle is optional. Returns [first, middle, last, full name].
function name_parts($d) {
  $cl = fn($v) => trim(preg_replace('/\s+/u', ' ', (string)$v));
  $f = $cl($d['first_name'] ?? ''); $m = $cl($d['middle_name'] ?? ''); $l = $cl($d['last_name'] ?? '');
  if ($f === '' || $l === '') out(['error' => 'Please enter your first name and last name.'], 422);
  foreach ([$f, $m, $l] as $p) {
    if (mb_strlen($p) > 60 || !preg_match('/^[\p{L}\p{M}\s.\'\-]*$/u', $p)) out(['error' => 'Names can only contain letters, spaces, apostrophes, hyphens and dots (up to 60 characters each).'], 422);
  }
  return [$f, $m, $l, trim($f . ' ' . $m . ' ' . $l)];
}
function cust() {
  global $pdo; if (empty($_SESSION['cid'])) out(['error' => 'Please log in.'], 401);
  $s = $pdo->prepare('SELECT id,name,first_name,middle_name,last_name,email,phone,created_at,(password_hash IS NOT NULL) has_pw FROM customers WHERE id=?'); $s->execute([$_SESSION['cid']]); $c = $s->fetch();
  if (!$c) out(['error' => 'Please log in.'], 401);
  $c['has_pw'] = (bool)$c['has_pw'];
  return $c;
}
// One password rule for everybody (guests and staff): PW_MIN+ characters, and not just the email address
function pw_error($pw, $email = '') {
  $pw = (string)$pw;
  if (mb_strlen($pw) < PW_MIN) return 'The password must be at least ' . PW_MIN . ' characters.';
  if ($email !== '' && strtolower($pw) === strtolower($email)) return 'The password cannot be your email address.';
  return null;
}
// Split "A,B,C" into a clean list of reservation numbers
function ids_of($raw) {
  return array_values(array_filter(array_map(fn($x) => strtoupper(trim($x)), explode(',', (string)$raw))));
}
// Guests only see their room number and floor once the booking is confirmed
function mask($rows) {
  foreach ($rows as &$r) if (!in_array($r['status'], ['Approved', 'Checked-in', 'Completed'])) { $r['room_no'] = null; $r['floor'] = null; }
  return $rows;
}

// ---------- Room service helpers ----------
// Requests with their items. $where uses q = service_requests, r = reservations.
function rs_rows($where, $args) {
  global $pdo;
  $s = $pdo->prepare("SELECT q.id,q.reservation_id,q.kind,q.note,q.total,q.status,q.created_at,r.room_no,m.floor,r.unit,r.guest_name name FROM service_requests q JOIN reservations r ON r.id=q.reservation_id LEFT JOIN rooms m ON m.room_no=r.room_no $where ORDER BY q.id DESC LIMIT 100");
  $s->execute($args); $rows = $s->fetchAll();
  if ($rows) {
    $ids = array_column($rows, 'id'); $s = $pdo->prepare('SELECT request_id,name,price,qty FROM service_items WHERE request_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')');
    $s->execute($ids); $by = []; foreach ($s->fetchAll() as $i) $by[$i['request_id']][] = $i;
    foreach ($rows as &$q) $q['items'] = $by[$q['id']] ?? []; unset($q);
  }
  return $rows;
}
// "Lance Andrey Silva" -> "Lance S." (reviews are public, so we only show a short name)
function shortname($n) { $p = preg_split('/\s+/', trim($n)); return count($p) > 1 ? $p[0] . ' ' . mb_strtoupper(mb_substr(end($p), 0, 1)) . '.' : $p[0]; }
