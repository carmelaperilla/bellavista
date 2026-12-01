<?php
require 'config.php';
require_once __DIR__ . '/../includes/receipt.php';
$a = $_GET['a'] ?? ''; $d = in_(); $id = strtoupper(trim($d['id'] ?? ''));
// Only these read-only actions may be called with GET. Every other action must be a POST with a JSON body. A page on another
// website cannot send that (the browser would first ask us for permission, and we never give it), so this also blocks
// cross-site request forgery.
$readOnly = ['slots', 'settings', 'cme', 'mybookings', 'reservation', 'pay_info', 'reviews', 'rs_menu', 'rs_mine'];
if (!in_array($a, $readOnly, true)) {
  $ct = strtolower($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? '');
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || strpos($ct, 'application/json') !== 0) out(['error' => 'Invalid request.'], 400);
}
$sel = "SELECT r.id,r.booking_id,r.guest_name name,r.email,r.phone,r.unit,r.room_no,m.floor,r.check_in ci,r.check_out co,r.pax,r.event_type,r.event_start,r.event_hours,r.total,r.downpayment down," . PAID_SQL . " paid,(SELECT COALESCE(SUM(q.total),0) FROM service_requests q WHERE q.reservation_id=r.id AND q.status<>'Cancelled') rs,r.refund_status rf,r.deposit_amount dep,r.deposit_status dep_st,r.deposit_deducted dep_kept,(SELECT p.method FROM payments p WHERE p.reservation_id=r.id AND p.amount>0 ORDER BY p.id LIMIT 1) via,(SELECT d.method FROM deposit_log d WHERE d.reservation_id=r.id AND d.kind='collected' ORDER BY d.id LIMIT 1) dep_via,(SELECT COUNT(*) FROM deposit_claims x WHERE x.reservation_id=r.id AND x.status='pending') dep_wait,(SELECT CONCAT(d.status,'|',d.new_in,'|',COALESCE(d.new_out,''),'|',COALESCE(d.decided_at,''),'|',COALESCE(d.note,'')) FROM date_change_requests d WHERE d.reservation_id=r.id ORDER BY d.id DESC LIMIT 1) dc,r.status,r.source,r.created_at FROM reservations r LEFT JOIN rooms m ON m.room_no=r.room_no";
switch ($a) {
  // ---------- public ----------
  case 'slots':  // bookings + how many numbered rooms each type has (so the page can show availability)
    $cap = []; foreach ($pdo->query("SELECT m.unit,COUNT(*) n FROM rooms m WHERE NOT EXISTS (SELECT 1 FROM housekeeping h WHERE h.room_no=m.room_no AND h.status='Under Maintenance') GROUP BY m.unit")->fetchAll() as $x) $cap[$x['unit']] = (int)$x['n'];
    out(['slots' => $pdo->query("SELECT unit,check_in ci,check_out co FROM reservations WHERE status NOT IN ('Cancelled','No-show')")->fetchAll(), 'cap' => $cap]);
  case 'settings':
    out(['info' => unit_info_public(), 'units' => array_map(fn($u) => ['rate' => (float)$u['rate'], 'extra_fee' => (float)$u['extra_fee'], 'base' => (int)$u['base_capacity'], 'max' => (int)$u['max_capacity']], units_all()), 'dp' => dp(), 'deposit' => ['room' => deposit_for('Amethyst'), 'hall' => deposit_for('Event Hall')], 'ext_rate' => hall_rate(), 'event_types' => EVENT_TYPES, 'rs_kinds' => RS_KINDS,
         'extra_per_night' => EXTRA_FEE_PER_NIGHT, 'hall' => ['hours' => HALL_HOURS, 'max_ext' => HALL_MAX_EXT, 'first' => HALL_FIRST_START, 'last_end' => HALL_LATEST_END]]);
  // ---------- Smart Booking Assistant (login required, read-only: it only looks at rooms, prices and availability) ----------
  case 'recommend':   // d: purpose (stay|event), in, out, px, budget?, type?, priority?, event_type?, flex?  (see includes/recommend.php)
    if (empty($_SESSION['cid'])) out(['error' => 'Please log in first to use the Smart Booking Assistant.', 'login' => true], 401);   // the assistant is for logged-in guests
    require_once __DIR__ . '/../includes/recommend.php'; out(smart_recommend($d));
  // ---------- Customer service chat (anyone can use it; logged-in guests are linked to their account). includes/chat.php ----------
  case 'chat_open': case 'chat_send': case 'chat_poll': case 'chat_human':
    require_once __DIR__ . '/../includes/chat.php';
    $cu = null;
    if (!empty($_SESSION['cid'])) { $q = $pdo->prepare('SELECT id,name,email FROM customers WHERE id=?'); $q->execute([$_SESSION['cid']]); $cu = $q->fetch() ?: null; }
    $tok = (string)($d['token'] ?? ''); $t = chat_find($tok, $cu ? (int)$cu['id'] : null);
    // A thread that belongs to an account is only shown to that account (never to someone else on the same browser, or after logging out)
    if ($t && $t['customer_id'] && (!$cu || (int)$t['customer_id'] !== (int)$cu['id'])) $t = $a === 'chat_open' ? (($cu ? chat_find('', (int)$cu['id']) : null)) : null;
    if ($a === 'chat_open') {
      if (!$t) $t = chat_create($cu);
      elseif ($cu && !$t['customer_id']) { $pdo->prepare('UPDATE chat_threads SET customer_id=?,guest_name=?,guest_email=? WHERE id=?')->execute([$cu['id'], $cu['name'], $cu['email'], $t['id']]); }
      $ms = chat_messages((int)$t['id'], 0);
      if (!$ms) { chat_welcome($t, $cu); $ms = chat_messages((int)$t['id'], 0); }   // an old chat whose messages expired starts again with the welcome message
      out(['token' => $t['token'], 'mode' => $t['mode'], 'messages' => $ms, 'user' => $cu ? $cu['name'] : null]);
    }
    if (!$t) out(['error' => 'Chat not found. Please reopen the chat.', 'reset' => true], 404);
    $after = (int)($d['after'] ?? 0);
    if ($a === 'chat_poll') out(['mode' => $t['mode'], 'messages' => chat_messages((int)$t['id'], $after)]);
    $ip = client_ip(); if (rate_count('chat', 'ip', $ip, 1) >= CHAT_FLOOD_PER_MIN) out(['error' => 'You are sending messages too fast. Please wait a moment.'], 429);
    if ($a === 'chat_human') { rate_add('chat', $ip); chat_add((int)$t['id'], 'guest', 'I would like to talk to a staff member.'); $pdo->prepare("UPDATE chat_threads SET unread_staff=unread_staff+1,status='open' WHERE id=?")->execute([$t['id']]); chat_handoff($t, 'asked for a staff member'); out(['mode' => 'staff', 'messages' => chat_messages((int)$t['id'], $after)]); }
    $txt = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', (string)($d['text'] ?? '')));
    if ($txt === '') out(['error' => 'Please type a message.'], 422);
    if (mb_strlen($txt) > CHAT_MAX_LEN) out(['error' => 'Please keep messages under ' . CHAT_MAX_LEN . ' characters.'], 422);
    rate_add('chat', $ip);
    chat_add((int)$t['id'], 'guest', $txt);
    $pdo->prepare("UPDATE chat_threads SET unread_staff=unread_staff+1,status='open' WHERE id=?")->execute([$t['id']]);
    if ($t['mode'] === 'bot') chat_bot_answer($t, $txt, $cu);
    elseif ((int)$t['unread_staff'] === 0 || $t['status'] === 'closed') notify('chat', 'New chat message', ($t['guest_name'] ?: 'A visitor') . ': ' . mb_substr($txt, 0, 150));
    $t = chat_find($t['token'], null);
    out(['mode' => $t['mode'], 'messages' => chat_messages((int)$t['id'], $after)]);
  // ---------- client accounts ----------
  case 'signup':
    $ip = client_ip(); if (rate_count('signup', 'ip', $ip, 60) >= 10) out(['error' => 'Too many sign-ups from this connection. Please try again later.'], 429); rate_add('signup', $ip);
    [$fn, $mn, $ln, $n] = name_parts($d); $e = strtolower(trim($d['email'] ?? '')); $p = preg_replace('/^\+?63(?=9\d{9}$)/', '0', trim($d['phone'] ?? ''));
    if (!filter_var($e, FILTER_VALIDATE_EMAIL) || !preg_match('/^09\d{9}$/', $p)) out(['error' => 'First name, last name, a valid email, an 11-digit mobile number (numbers only, e.g. 09171234567) and a password are required.'], 422);
    if ($pe = pw_error($d['password'] ?? '', $e)) out(['error' => $pe], 422);
    try { $pdo->prepare('INSERT INTO customers(name,first_name,middle_name,last_name,email,phone,password_hash) VALUES(?,?,?,?,?,?,?)')->execute([$n, $fn, $mn !== '' ? $mn : null, $ln, $e, $p, password_hash($d['password'], PASSWORD_DEFAULT)]); }
    catch (PDOException $x) { out(['error' => 'That email is already registered. Please log in.'], 422); }
    session_regenerate_id(true); $_SESSION['cid'] = $pdo->lastInsertId(); $_SESSION['cname'] = $n; $res = cust();
    out($res);
  case 'clogin':
    $em = strtolower(trim($d['email'] ?? ''));
    if (login_blocked('guest', $em)) out(['error' => 'Too many failed attempts. Please wait ' . LOGIN_WINDOW_SEC . ' seconds and try again.'], 429);
    $s = $pdo->prepare('SELECT * FROM customers WHERE email=?'); $s->execute([$em]); $c = $s->fetch();
    if ($c && !$c['password_hash']) out(['error' => 'This account has no password yet. Click Forgot password to choose one.'], 401);
    if (!$c || !password_verify($d['password'] ?? '', $c['password_hash'])) { login_fail('guest', $em); out(['error' => 'Invalid email or password.'], 401); }
    login_ok('guest', $em); session_regenerate_id(true); $_SESSION['cid'] = $c['id']; $_SESSION['cname'] = $c['name']; out(cust());
  // ---------- forgot password ----------
  case 'reset_direct':   // choose a new password with just the email (no emailed link). Anyone who knows an email can reset it; turn RESET_WITHOUT_EMAIL off to disable it.
    if (!RESET_WITHOUT_EMAIL) out(['error' => 'Password reset is switched off. Please contact the front desk.'], 403);
    $e = strtolower(trim($d['email'] ?? '')); $new = (string)($d['password'] ?? '');
    $ip = client_ip(); if (rate_count('forgot', 'ip', $ip, 60) >= 20) out(['error' => 'Too many requests. Please try again later.'], 429); rate_add('forgot', $ip);
    $s = $pdo->prepare('SELECT id,email FROM customers WHERE email=?'); $s->execute([$e]); $c = $s->fetch();
    if (!$c) out(['error' => 'We could not find an account with that email.'], 404);
    if ($pe = pw_error($new, $c['email'])) out(['error' => $pe], 422);
    $pdo->prepare('UPDATE customers SET password_hash=? WHERE id=?')->execute([password_hash($new, PASSWORD_DEFAULT), $c['id']]);
    logit('Guest reset password without email (prototype) for ' . $c['email'], 'guest');
    out(['ok' => 1, 'email' => $c['email']]);
  // ---------- profile + password ----------
  case 'profile':
    $c = cust(); [$fn, $mn, $ln, $n] = name_parts($d); $p = preg_replace('/^\+?63(?=9\d{9}$)/', '0', trim($d['phone'] ?? ''));
    if (mb_strlen($n) > 100) out(['error' => 'Your full name is too long.'], 422);
    if ($p === '' && $c['phone']) out(['error' => 'Phone number cannot be empty.'], 422);
    if ($p !== '' && !preg_match('/^09\d{9}$/', $p)) out(['error' => 'Enter a valid mobile number: 11 digits, numbers only (e.g. 09171234567).'], 422);
    $pdo->prepare('UPDATE customers SET name=?,first_name=?,middle_name=?,last_name=?,phone=? WHERE id=?')->execute([$n, $fn, $mn !== '' ? $mn : null, $ln, $p === '' ? null : $p, $c['id']]);
    $_SESSION['cname'] = $n; out(cust());
  case 'chpw':   // an account with no password yet can simply set one
    $c = cust(); $s = $pdo->prepare('SELECT password_hash FROM customers WHERE id=?'); $s->execute([$c['id']]); $h = $s->fetchColumn(); $new = (string)($d['new'] ?? '');
    if ($pe = pw_error($new, $c['email'])) out(['error' => $pe], 422);
    if ($h && !password_verify($d['current'] ?? '', $h)) out(['error' => 'Your current password is incorrect.'], 422);
    if ($h && password_verify($new, $h)) out(['error' => 'Please choose a password different from your current one.'], 422);
    $pdo->prepare('UPDATE customers SET password_hash=? WHERE id=?')->execute([password_hash($new, PASSWORD_DEFAULT), $c['id']]);
    session_regenerate_id(true); logit($h ? 'Guest changed password' : 'Guest set a password'); out(['ok' => 1, 'has_pw' => true]);
  case 'clogout': unset($_SESSION['cid'], $_SESSION['cname']); out(['ok' => 1]);
  case 'cme': out(cust());
  // ---------- Guest notifications (the bell). POST only, because asking also creates the 30-minute check-out reminder when it is due ----------
  case 'notifs':
    $c = cust(); guest_checkout_reminders((int)$c['id']);
    $s = $pdo->prepare('SELECT id,reservation_id rid,kind,title,body,is_read,created_at FROM guest_notifications WHERE customer_id=? ORDER BY id DESC LIMIT 30'); $s->execute([$c['id']]);
    $items = $s->fetchAll(); foreach ($items as &$n) { $n['id'] = (int)$n['id']; $n['is_read'] = (int)$n['is_read']; } unset($n);
    $u = $pdo->prepare('SELECT COUNT(*) FROM guest_notifications WHERE customer_id=? AND is_read=0'); $u->execute([$c['id']]);
    out(['items' => $items, 'unread' => (int)$u->fetchColumn()]);
  case 'notif_read':   // d: id (one notification) or all=true
    $c = cust();
    if (!empty($d['all'])) $pdo->prepare('UPDATE guest_notifications SET is_read=1 WHERE customer_id=? AND is_read=0')->execute([$c['id']]);
    else $pdo->prepare('UPDATE guest_notifications SET is_read=1 WHERE customer_id=? AND id=?')->execute([$c['id'], (int)($d['id'] ?? 0)]);
    out(['ok' => 1]);
  case 'book':
    $c = cust();
    $ph = $c['phone'] ?: trim($d['phone'] ?? '');
    if ($ph === '') out(['error' => 'Please add your phone number so we can reach you.'], 422);
    if (!$c['phone']) $pdo->prepare('UPDATE customers SET phone=? WHERE id=?')->execute([$ph, $c['id']]);
    $d['name'] = $c['name']; $d['email'] = $c['email']; $d['phone'] = $ph; out(create($d, 'online', 'Pending', $c['id']));
  case 'mybookings': $c = cust(); $s = $pdo->prepare($sel . ' WHERE customer_id=? ORDER BY created_at DESC'); $s->execute([$c['id']]); $rows = mask($s->fetchAll()); out(['rows' => $rows, 'receipts' => receipts_of(array_column($rows, 'id'))]);
  case 'reservation':  // one id, or several separated by commas (a multi-room booking)
    $c = cust(); $rows = [];
    foreach (ids_of($d['id'] ?? '') as $one) { $s = $pdo->prepare($sel . ' WHERE id=? AND customer_id=?'); $s->execute([$one, $c['id']]); if ($r = $s->fetch()) $rows[] = $r; }
    $rows = mask($rows);
    $claim = null;   // the latest payment the guest submitted for these rooms (so the page can say "under review")
    if ($rows) { $s = $pdo->prepare("SELECT c.status,c.method,c.reference,c.amount,c.note,c.created_at FROM payment_claims c JOIN payment_claim_items i ON i.claim_id=c.id WHERE c.customer_id=? AND i.reservation_id=? ORDER BY c.id DESC LIMIT 1"); $s->execute([$c['id'], $rows[0]['id']]); $claim = $s->fetch() ?: null; }
    $dclaim = null;   // the latest security-deposit payment the guest submitted for the first room
    if ($rows) {   // the latest deposit payment for any of these rooms; its amount is the whole payment (rooms paid together share a batch)
      $in = implode(',', array_fill(0, count($rows), '?'));
      $s = $pdo->prepare("SELECT status,method,reference,amount,note,created_at,batch FROM deposit_claims WHERE reservation_id IN ($in) ORDER BY id DESC LIMIT 1"); $s->execute(array_column($rows, 'id')); $dclaim = $s->fetch() ?: null;
      if ($dclaim && $dclaim['batch']) { $s = $pdo->prepare('SELECT COALESCE(SUM(amount),0) FROM deposit_claims WHERE batch=?'); $s->execute([$dclaim['batch']]); $dclaim['amount'] = (float)$s->fetchColumn(); }
    }
    out($rows ? ['r' => $rows[0], 'rows' => $rows, 'claim' => $claim, 'dclaim' => $dclaim, 'receipts' => receipts_of(array_column($rows, 'id'))] : ['error' => 'Reservation not found.'], $rows ? 200 : 404);
  case 'pay_info':   // what the guest needs to pay: the hotel's QR + account details (set by the Super Admin in Manage > Payment)
    cust();   // the QR the owner uploaded, the one that ships with the site, or '' once the owner deleted it
    out(['qr' => pay_qr_src('qrph'), 'qrs' => pay_qrs(), 'name' => setting('pay_acct_name', ''), 'number' => setting('pay_acct_no', ''),
         'numbers' => ['gcash' => setting('pay_gcash_no', '') ?: setting('pay_acct_no', ''), 'maya' => setting('pay_maya_no', '') ?: setting('pay_acct_no', '')], 'bank' => setting('pay_bank', '')]);
  case 'pay_claim':  // guest paid by QR / bank transfer and sends the reference no.; staff confirms it with one click
    $c = cust(); $ids = []; $amt = 0;
    $modes = [];   // 'down' = downpayment of a Pending booking, 'bal' = outstanding balance (room + room service) of a Checked-in stay
    foreach (ids_of($d['id'] ?? '') as $one) {
      $r = getres($one);
      if (!$r || $r['customer_id'] != $c['id'] || !in_array($r['status'], ['Pending', 'Checked-in'], true)) out(['error' => 'This reservation is not awaiting payment.'], 422);
      if ($r['status'] == 'Pending') { $modes['down'] = 1; $ids[] = $r['id']; $amt += $r['downpayment'] - $r['paid']; }
      else { $modes['bal'] = 1; $b = balance_of($r); if ($b <= 0) out(['error' => 'There is nothing left to pay on this stay.'], 422); $ids[] = $r['id']; $amt += $b; }
    }
    if (count($modes) > 1) out(['error' => 'Please pay the downpayment and the room-service balance separately.'], 422);
    $m = ['bank' => 'Bank transfer', 'gcash' => 'GCash', 'maya' => 'Maya', 'card' => 'Card'][$d['method'] ?? ''] ?? 'QR Ph'; $ref = trim(preg_replace('/\s+/', ' ', (string)($d['ref'] ?? '')));
    if (!$ids) out(['error' => 'This reservation is not awaiting payment.'], 422);
    if ($m === 'Card' ? (mb_strlen($ref) < 6 || mb_strlen($ref) > 40) : !preg_match('/^[0-9]{6,13}$/', $ref)) out(['error' => 'Enter the reference number from your payment receipt (digits only, 6 to 13 digits).'], 422);
    sort($ids); $list = implode(',', $ids); $key = substr(strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $ref)), 0, 60);
    if (strlen($key) < 6) out(['error' => 'That does not look like a reference number. Please copy it from your receipt.'], 422);
    $s = $pdo->prepare("SELECT c.id FROM payment_claims c WHERE c.customer_id=? AND c.status='pending' AND (SELECT GROUP_CONCAT(i.reservation_id ORDER BY i.reservation_id) FROM payment_claim_items i WHERE i.claim_id=c.id)=?"); $s->execute([$c['id'], $list]);
    $old = $s->fetchColumn();   // the same guest sending the same rooms again just corrects the reference
    $s = $pdo->prepare("SELECT c.id FROM payment_claims c WHERE c.ref_key=? AND c.method=? AND c.status IN ('pending','confirmed') AND c.id<>?"); $s->execute([$key, $m, (int)$old]);
    if ($s->fetchColumn()) out(['error' => 'This reference number was already used for another payment. Please check the number on your receipt, or contact the front desk.'], 422);
    if (!$old) {
      $s = $pdo->prepare("SELECT COUNT(*) FROM payment_claims WHERE customer_id=? AND status='pending'"); $s->execute([$c['id']]);
      if ($s->fetchColumn() >= 5) out(['error' => 'You already have several payments waiting to be verified. Please wait for the front desk to confirm them.'], 422);
    }
    $pdo->beginTransaction();
    if ($old) $pdo->prepare('UPDATE payment_claims SET method=?,reference=?,ref_key=?,amount=?,created_at=NOW() WHERE id=?')->execute([$m, $ref, $key, $amt, $old]);
    else {
      $pdo->prepare('INSERT INTO payment_claims(customer_id,amount,method,reference,ref_key) VALUES(?,?,?,?,?)')->execute([$c['id'], $amt, $m, $ref, $key]); $cl = (int)$pdo->lastInsertId();
      foreach ($ids as $one) $pdo->prepare('INSERT INTO payment_claim_items(claim_id,reservation_id) VALUES(?,?)')->execute([$cl, $one]);
    }
    $pdo->commit();
    logit("Payment submitted for $list ($m, ref $ref)");
    notify('payment', isset($modes['bal']) ? 'Balance / room-service payment sent - please verify' : 'Payment sent - please verify', $c['name'] . ' says they paid ₱' . number_format($amt, 2) . " via $m · ref $ref", $ids[0]);
    out(['ok' => 1]);
  case 'dep_claim':  // guest paid the refundable security deposit (one room, or every room of a booking at once) by QR / GCash / Maya and sends the reference no.; staff confirm it
    $c = cust(); $rs = []; $amt = 0.0;
    foreach (ids_of($d['id'] ?? '') as $one) {
      $r = getres($one);
      if (!$r || $r['customer_id'] != $c['id']) out(['error' => 'Reservation not found.'], 404);
      if (!in_array($r['status'], ['Approved', 'Checked-in'], true)) out(['error' => 'You can pay the security deposit once your booking is confirmed.'], 422);
      if ((float)$r['deposit_amount'] <= 0 || $r['deposit_status'] !== 'None') continue;   // nothing to pay for this room (no deposit, or already received)
      $rs[] = $r; $amt += (float)$r['deposit_amount'];
    }
    if (!$rs) out(['error' => 'There is no security deposit left to pay for this booking.'], 422);
    $m = ['gcash' => 'GCash', 'maya' => 'Maya', 'card' => 'Card'][$d['method'] ?? ''] ?? 'QR Ph';
    $ref = trim(preg_replace('/\s+/', ' ', (string)($d['ref'] ?? '')));
    $key = substr(strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $ref)), 0, 60);
    if ($m === 'Card' ? (mb_strlen($ref) < 6 || mb_strlen($ref) > 40) : !preg_match('/^[0-9]{6,13}$/', $ref)) out(['error' => 'Enter the reference number from your payment receipt (digits only, 6 to 13 digits).'], 422);
    $rids = array_column($rs, 'id'); $in = implode(',', array_fill(0, count($rids), '?'));
    $s = $pdo->prepare("SELECT id FROM deposit_claims WHERE status='pending' AND reservation_id IN ($in)"); $s->execute($rids); $old = array_map('intval', $s->fetchAll(PDO::FETCH_COLUMN));   // the same guest sending again just corrects the reference
    $oldIn = $old ? implode(',', $old) : '0';
    $s = $pdo->prepare("SELECT (SELECT COUNT(*) FROM payment_claims WHERE ref_key=? AND method=? AND status IN ('pending','confirmed')) + (SELECT COUNT(*) FROM deposit_claims WHERE ref_key=? AND method=? AND status IN ('pending','confirmed') AND id NOT IN ($oldIn))"); $s->execute([$key, $m, $key, $m]);
    if ($m !== 'Card' && $s->fetchColumn()) out(['error' => 'This reference number was already used for another payment. Please check the number on your receipt, or contact the front desk.'], 422);
    $batch = count($rs) > 1 ? 'D' . strtoupper(bin2hex(random_bytes(6))) : null;
    $pdo->beginTransaction();
    if ($old) $pdo->exec("DELETE FROM deposit_claims WHERE id IN ($oldIn)");
    foreach ($rs as $r) $pdo->prepare('INSERT INTO deposit_claims(reservation_id,customer_id,amount,method,reference,ref_key,batch) VALUES(?,?,?,?,?,?,?)')->execute([$r['id'], $c['id'], (float)$r['deposit_amount'], $m, $ref, $key, $batch]);
    $pdo->commit();
    $list = implode(', ', $rids);
    logit("Security deposit payment submitted for $list ($m, ref $ref)");
    notify('payment', 'Security deposit sent - please verify', $c['name'] . ' says they paid the ₱' . number_format($amt, 2) . ' security deposit' . (count($rs) > 1 ? ' for ' . count($rs) . ' rooms' : '') . " via $m · ref $ref", $rids[0]);
    out(['ok' => 1]);
  case 'ccancel':   // all-or-nothing: if one room cannot be cancelled, none is
    $c = cust(); $rows = [];
    foreach (ids_of($d['id'] ?? '') as $one) {
      $r = getres($one);
      if (!$r || $r['customer_id'] != $c['id'] || !in_array($r['status'], ['Pending', 'Approved'])) out(['error' => 'This reservation can no longer be cancelled.'], 422);
      $rows[] = $r;
    }
    if (!$rows) out(['error' => 'This reservation can no longer be cancelled.'], 422);
    $x = null;
    $pdo->beginTransaction();
    try { foreach ($rows as $r) { $y = cancel_res($r, false, 'Cancelled by guest', 'customer'); $x = ($x === null || $x['refund_status'] == 'None') ? $y : $x; logit('Guest cancelled ' . $r['id']); } $pdo->commit(); }
    catch (Throwable $ex) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $ex; }
    foreach ($rows as $r) notify('cancel', 'Booking cancelled by guest', $c['name'] . ' cancelled ' . room_label($r) . ' · ' . date('M j', strtotime($r['check_in'])) . ' → ' . date('M j', strtotime($r['check_out'])), $r['id']);
    out($x);
  // ---------- change dates ----------
  case 'reschedule':   // guests only SEND A REQUEST; staff approve it in the portal. d: id, in, out, px, event_start + ext (hall only), dry_run = only show the new price
    $c = cust(); $r = getres($id);
    if (!$r || $r['customer_id'] != $c['id']) out(['error' => 'Reservation not found.'], 404);
    $x = ['in' => $d['in'] ?? '', 'out' => $d['out'] ?? '', 'px' => $d['px'] ?? $r['pax'], 'event_start' => $d['event_start'] ?? $r['event_start'],
      'ext' => $d['ext'] ?? max(0, (int)$r['event_hours'] - HALL_HOURS)];
    $q = reschedule_res($r['id'], $x, false, true, 'customer');   // always a dry run: checks the 3-day rule, availability, capacity and price
    unset($q['room_no']);
    if (!empty($d['dry_run'])) out($q);
    $pdo->prepare("UPDATE date_change_requests SET status='rejected',note='Replaced by a newer request',decided_at=NOW() WHERE reservation_id=? AND status='pending'")->execute([$r['id']]);
    $pdo->prepare('INSERT INTO date_change_requests(reservation_id,customer_id,new_in,new_out,new_pax,event_start,ext_hours) VALUES(?,?,?,?,?,?,?)')
        ->execute([$r['id'], $c['id'], $q['in'], $q['out'], (int)$x['px'], $r['unit'] === 'Event Hall' ? (string)$x['event_start'] : null, (int)$x['ext']]);
    logit('Guest requested a date change for ' . $r['id'] . ' to ' . $q['in'] . ' → ' . $q['out']);
    notify('booking', 'Date change requested', $c['name'] . ' wants to move ' . $r['id'] . ' to ' . date('M j', strtotime($q['in'])) . ' → ' . date('M j', strtotime($q['out'])) . '. Please approve or reject it.', $r['id']);
    $q['requested'] = true; out($q);
  // ---------- reviews ----------
  case 'reviews':
    $rows = $pdo->query("SELECT v.id,v.rating,v.comment,v.anonymous,v.updated_at,c.name,EXISTS(SELECT 1 FROM reservations x WHERE x.customer_id=v.customer_id AND x.status IN('Checked-in','Completed')) verified
                         FROM reviews v JOIN customers c ON c.id=v.customer_id ORDER BY v.updated_at DESC LIMIT 60")->fetchAll();
    foreach ($rows as &$r) { $r['name'] = (int)$r['anonymous'] ? 'Anonymous' : shortname($r['name']); unset($r['anonymous']); $r['verified'] = (bool)$r['verified']; $r['rating'] = (int)$r['rating']; } unset($r);
    $g = $pdo->query('SELECT COUNT(*) n,AVG(rating) a FROM reviews')->fetch(); $mine = null;
    if (!empty($_SESSION['cid'])) { $s = $pdo->prepare('SELECT rating,comment,anonymous FROM reviews WHERE customer_id=?'); $s->execute([$_SESSION['cid']]); $mine = $s->fetch() ?: null; if ($mine) $mine['anonymous'] = (int)$mine['anonymous']; }
    out(['rows' => $rows, 'count' => (int)$g['n'], 'avg' => $g['n'] ? round($g['a'], 1) : 0, 'mine' => $mine]);
  case 'review_save':
    $c = cust(); $rt = (int)($d['rating'] ?? 0); $cm = trim($d['comment'] ?? ''); $an = !empty($d['anonymous']) ? 1 : 0;
    if ($rt < 1 || $rt > 5) out(['error' => 'Please choose a star rating.'], 422);
    if (mb_strlen($cm) < 5 || mb_strlen($cm) > 1000) out(['error' => 'Please write a short review (5 to 1000 characters).'], 422);
    $s = $pdo->prepare('SELECT id FROM reviews WHERE customer_id=?'); $s->execute([$c['id']]);
    if ($s->fetchColumn()) $pdo->prepare('UPDATE reviews SET rating=?,comment=?,anonymous=? WHERE customer_id=?')->execute([$rt, $cm, $an, $c['id']]);
    else $pdo->prepare('INSERT INTO reviews(customer_id,rating,comment,anonymous) VALUES(?,?,?,?)')->execute([$c['id'], $rt, $cm, $an]);
    out(['ok' => 1]);
  case 'review_delete': $c = cust(); $pdo->prepare('DELETE FROM reviews WHERE customer_id=?')->execute([$c['id']]); out(['ok' => 1]);
  // ---------- room service (guests) ----------
  case 'rs_menu': out(['rows' => $pdo->query('SELECT id,category,name,price,ingredients,allergens FROM menu_items WHERE available=1 ORDER BY id')->fetchAll()]);
  case 'rs_mine': $c = cust(); out(['rows' => rs_rows('WHERE r.customer_id=?', [$c['id']])]);
  case 'rs_request':
    $c = cust(); $r = getres(strtoupper(trim($d['reservation'] ?? '')));
    if (!$r || $r['customer_id'] != $c['id']) out(['error' => 'Booking not found.'], 404);
    if ($r['unit'] === 'Event Hall') out(['error' => 'Room service is for guest rooms.'], 422);
    if (!in_array($r['status'], RS_STATUSES)) out(['error' => 'Room service opens once you have checked in at the front desk.'], 422);
    $k = $d['kind'] ?? ''; if (!isset(RS_KINDS[$k])) out(['error' => 'Please choose a service.'], 422);
    $note = mb_substr(trim($d['note'] ?? ''), 0, 255); $items = []; $total = 0;
    if ($k === 'food') {
      foreach ((array)($d['items'] ?? []) as $it) {
        $q = min(20, (int)($it['qty'] ?? 0)); if ($q < 1) continue;
        $m = $pdo->prepare('SELECT name,price FROM menu_items WHERE id=? AND available=1'); $m->execute([(int)($it['id'] ?? 0)]); $m = $m->fetch();
        if (!$m) out(['error' => 'An item in your order is no longer available. Please check the menu.'], 422);
        $items[] = [$m['name'], $m['price'], $q]; $total += $m['price'] * $q;
      }
      if (!$items) out(['error' => 'Add at least one item to your order.'], 422);
    } else {   // no spamming: one open request of each kind per room
      $s = $pdo->prepare("SELECT 1 FROM service_requests WHERE reservation_id=? AND kind=? AND status IN('New','In progress')"); $s->execute([$r['id'], $k]);
      if ($s->fetch()) out(['error' => 'You already have an open request for this. Our team is on it.'], 422);
    }
    $pdo->beginTransaction();
    $pdo->prepare('INSERT INTO service_requests(reservation_id,kind,note,total) VALUES(?,?,?,?)')->execute([$r['id'], $k, $note ?: null, $total]); $qid = (int)$pdo->lastInsertId();
    foreach ($items as $i) $pdo->prepare('INSERT INTO service_items(request_id,name,price,qty) VALUES(?,?,?,?)')->execute([$qid, $i[0], $i[1], $i[2]]);
    $pdo->commit(); logit('Room service ' . $k . ' for room ' . $r['room_no']); out(['ok' => 1, 'id' => $qid, 'total' => $total]);
  case 'rs_cancel':
    $c = cust(); $s = $pdo->prepare('SELECT q.id FROM service_requests q JOIN reservations r ON r.id=q.reservation_id WHERE q.id=? AND r.customer_id=? AND q.status=?'); $s->execute([(int)($d['id'] ?? 0), $c['id'], 'New']);
    if (!$s->fetchColumn()) out(['error' => 'This request is already being handled, so it cannot be cancelled here. Please call the front desk.'], 422);
    $pdo->prepare("UPDATE service_requests SET status='Cancelled' WHERE id=?")->execute([(int)$d['id']]); out(['ok' => 1]);
  // Staff features (reservations, payments, room inventory, reports ...) live in the admin portal: /admin/
  default: out(['error' => 'Unknown action.'], 404);
}
