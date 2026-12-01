<?php
/**
 * api.php - the data service behind the admin portal.
 *
 * The browser (assets/js/admin.js) calls this file as:  api.php?action=<name>
 * and always receives JSON back (except export_csv, which sends a file).
 *
 *   1. Setup and small helpers
 *   2. Security checks (login + CSRF)
 *   3. READ actions   (overview, reservations, availability, guests, report, room service, manage ...)
 *   4. WRITE actions  (create, approve, cancel, payments, room service, settings ...)
 *   5. Error handling
 */

require __DIR__ . '/config.php';
require __DIR__ . '/lib.php';

ini_set('display_errors', '0');   // keep PHP warnings out of the JSON responses

/* =====================================================
   1. SETUP AND SMALL HELPERS
   ===================================================== */

function out($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

/** Only the Super Admin may continue. */
function need_super(): void
{
    if (!is_super()) {
        throw new ApiError('Only the Super Admin can do this.', 403);
    }
}

/** Read a date from the URL (?from=2026-01-01), or use $default if empty. */
function date_param(string $key, string $default): string
{
    $value = trim((string)($_GET[$key] ?? ''));
    return $value === '' ? $default : valid_date($value);
}

/** Stop spreadsheet programs from running text such as "=SUM(...)" as a formula. */
function csv_safe($value): string
{
    $value = (string)$value;
    return preg_match('/^[=+\-@\t\r]/', $value) ? "'" . $value : $value;
}

/** Payment methods the front desk can record. */
const METHODS = ['Cash at desk', 'GCash', 'Maya', 'Card', 'Bank transfer'];
function method_of($v): string
{
    return in_array($v, METHODS, true) ? $v : 'Cash at desk';
}


/** Ingredients and allergens typed for a menu item (the guest sees them behind the ? next to the dish). */
function menu_food_info(array $b): array
{
    $ing = trim(preg_replace('/\s+/u', ' ', (string)($b['ingredients'] ?? '')));
    $alg = trim(preg_replace('/\s+/u', ' ', (string)($b['allergens'] ?? '')));
    if (mb_strlen($ing) > 400) {
        throw new ApiError('The ingredients list is too long (400 characters at most).');
    }
    if (mb_strlen($alg) > 200) {
        throw new ApiError('The allergen list is too long (200 characters at most).');
    }
    return [$ing !== '' ? $ing : null, $alg !== '' ? $alg : null];
}

/** Payments guests say they made, waiting for staff to check against the bank / GCash / Maya record. */
function pending_claims(PDO $pdo): array
{
    $rows = qa($pdo, "SELECT c.id, c.amount, c.method, c.reference, c.created_at, u.name AS guest, u.phone
                        FROM payment_claims c JOIN customers u ON u.id = c.customer_id
                       WHERE c.status = 'pending' ORDER BY c.id");
    $keep = [];
    foreach ($rows as $c) {
        $items = qa($pdo, 'SELECT i.reservation_id, r.status FROM payment_claim_items i JOIN reservations r ON r.id = i.reservation_id WHERE i.claim_id = ? ORDER BY i.reservation_id', [$c['id']]);
        // If staff already approved every room another way (e.g. Record payment), the claim is settled.
        // A claim for a cancelled booking stays, so staff can still record money that really arrived.
        // A claim for a checked-in stay (room service / balance paid online) stays until staff verify it, unless nothing is owed any more.
        $open = array_filter($items, fn($i) => in_array($i['status'], ['Pending', 'Cancelled'], true)
            || ($i['status'] === 'Checked-in' && ($g = getres($i['reservation_id'])) && balance_of($g) > 0));
        if (!$open) {
            $pdo->prepare("UPDATE payment_claims SET status = 'confirmed', note = 'Handled in the reservation', decided_at = NOW() WHERE id = ?")->execute([$c['id']]);
            continue;
        }
        $c['ids'] = array_column($items, 'reservation_id');
        $c['cancelled'] = array_column(array_filter($items, fn($i) => $i['status'] === 'Cancelled'), 'reservation_id');
        $c['balance'] = (bool)array_filter($items, fn($i) => $i['status'] === 'Checked-in');
        $keep[] = $c;
    }
    return $keep;
}

/** Security deposits guests say they paid online, waiting for staff to check them against the GCash / Maya / bank record. */
function pending_dep_claims(PDO $pdo): array
{
    $rows = qa($pdo, "SELECT c.id, c.batch, c.reservation_id, c.amount, c.method, c.reference, c.created_at, u.name AS guest, u.phone,
                             r.status AS res_status, r.deposit_status
                        FROM deposit_claims c JOIN customers u ON u.id = c.customer_id JOIN reservations r ON r.id = c.reservation_id
                       WHERE c.status = 'pending' ORDER BY c.id");
    $keep = [];   // one entry per payment: rooms paid together (same batch) show as a single line with the total
    foreach ($rows as $c) {
        if ($c['deposit_status'] !== 'None') {   // staff already took the deposit another way (e.g. Collect deposit)
            $pdo->prepare("UPDATE deposit_claims SET status = 'confirmed', note = 'Handled in the reservation', decided_at = NOW() WHERE id = ?")->execute([$c['id']]);
            continue;
        }
        $closed = !in_array($c['res_status'], ['Approved', 'Checked-in'], true);   // cancelled meanwhile: the money may still have arrived
        $k = $c['batch'] ?: 'one-' . $c['id'];
        if (!isset($keep[$k])) {
            $c['ids'] = [$c['reservation_id']];
            $c['closed'] = $closed;
            $keep[$k] = $c;
        } else {
            $keep[$k]['ids'][] = $c['reservation_id'];
            $keep[$k]['amount'] = (float)$keep[$k]['amount'] + (float)$c['amount'];
            $keep[$k]['closed'] = $keep[$k]['closed'] || $closed;
        }
    }
    return array_values($keep);
}

/** Name of the saved payment QR image for one method (file inside /uploads), or null. */
function pay_qr_file(string $m = 'qrph'): ?string
{
    $f = (string)setting(pay_qr_key($m), '');
    return ($f !== '' && is_file(dirname(__DIR__) . '/uploads/' . $f)) ? $f : null;
}


/* =====================================================
   2. SECURITY CHECKS
   ===================================================== */

if (!auth_ok()) {
    out(['error' => 'Your session expired. Please log in again.'], 401);
}

$action = (string)($_GET['action'] ?? '');

// Housekeeping staff can only use the room-status actions (and change their own password).
$isHk = ($_SESSION['role'] ?? '') === 'housekeeping';
if ($isHk && !in_array($action, ['housekeeping', 'hk_set', 'change_password'], true)) {
    out(['error' => 'Housekeeping accounts can only update room status.'], 403);
}
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';

// Actions that change data. These must be POST and carry the CSRF token.
$writeActions = [
    'create_reservation', 'approve', 'set_status', 'cancel', 'refund', 'add_payment', 'change_password',
    'delete_reservation', 'rs_status',
    'room_add', 'room_del', 'staff_add', 'staff_del', 'set_settings', 'deposit_collect', 'deposit_settle',
    'menu_add', 'menu_edit', 'menu_toggle', 'menu_del', 'unit_info_save',
    'claim_confirm', 'claim_reject', 'dep_claim_confirm', 'dep_claim_reject', 'dc_approve', 'dc_reject', 'set_payment', 'unit_rate', 'hk_set', 'reschedule',
    'chat_reply', 'chat_mode',
];

$body = [];

try {
    if (in_array($action, $writeActions, true)) {
        if (!$isPost) {
            throw new ApiError('This action needs a POST request.', 405);
        }
        if (!csrf_check($_SERVER['HTTP_X_CSRF_TOKEN'] ?? null)) {
            throw new ApiError('Security token mismatch. Refresh the page and try again.', 403);
        }
        $body = json_decode((string)file_get_contents('php://input'), true) ?: [];
    }

    // Values shared by many actions below.
    $pdo = db();
    $today = date('Y-m-d');
    $staffId = (int)$_SESSION['staff_id'];
    $by = (string)($_SESSION['u'] ?? 'staff');   // username written to payments and the activity log

    switch ($action) {

        /* =====================================================
           3. READ ACTIONS
           ===================================================== */

        // ---------- Rooms, rates and rules (used by the forms) ----------
        case 'meta':
            $units = [];
            $roomCount = [];
            foreach (qa($pdo, 'SELECT unit, COUNT(*) n FROM rooms GROUP BY unit') as $x) {
                $roomCount[$x['unit']] = (int)$x['n'];
            }
            foreach (units_all() as $u) {
                $units[] = [
                    'code' => $u['code'], 'type' => $u['type'],
                    'group' => ['std' => 'Standard', 'fam' => 'Family', 'hall' => 'Event Hall'][$u['type']],
                    'rate' => (float)$u['rate'], 'base_capacity' => (int)$u['base_capacity'],
                    'max_capacity' => (int)$u['max_capacity'], 'extra_fee' => (float)$u['extra_fee'],
                    'rooms' => $roomCount[$u['code']] ?? 0,
                ];
            }
            out([
                'units' => $units, 'id_types' => ID_TYPES, 'event_types' => EVENT_TYPES, 'methods' => METHODS,
                'hall' => ['hours' => HALL_HOURS, 'max_ext' => HALL_MAX_EXT, 'first' => HALL_FIRST_START, 'last_end' => HALL_LATEST_END],
                'dp_pct' => dp(), 'ext_rate' => hall_rate(), 'rs_kinds' => RS_KINDS,
            ]);

        // ---------- Overview tab ----------
        case 'overview':
            $data = [
                'pending' => (int)q1($pdo, "SELECT COUNT(*) FROM reservations WHERE status = 'Pending'"),
                'occupied' => (int)q1(
                    $pdo,
                    "SELECT COUNT(DISTINCT room_no) FROM reservations
                      WHERE status = 'Checked-in' AND check_in <= ? AND check_out > ?",
                    [$today, $today]
                ),
                'total_rooms' => (int)q1($pdo, 'SELECT COUNT(*) FROM rooms'),
                'rs_open' => (int)q1($pdo, "SELECT COUNT(*) FROM service_requests WHERE status IN ('New','In progress')"),
                'total_reservations' => (int)q1($pdo, 'SELECT COUNT(*) FROM reservations'),
                'upcoming' => (int)q1($pdo, "SELECT COUNT(*) FROM reservations WHERE status = 'Approved' AND check_in >= ?", [$today]),
                // every deposit the hotel is holding, with how it was paid (it goes back the same way), so staff can return it from the Overview
                'deposits_list' => qa($pdo, res_select() . " WHERE r.deposit_status = 'Held' ORDER BY FIELD(r.status, 'Cancelled', 'No-show', 'Checked-in', 'Approved'), r.check_out, r.id"),
                'deposits_held' => money(q1($pdo, "SELECT COALESCE(SUM(deposit_amount), 0) FROM reservations WHERE deposit_status = 'Held'")),
                // cancelled early (3+ days) and not yet paid back: a running list, with how it was paid (it goes back the same way), so staff can record it from the Overview
                'refunds_list' => array_values(array_filter(
                    qa($pdo, res_select() . " WHERE r.status = 'Cancelled' AND r.refund_status = 'Refund due' ORDER BY r.cancelled_at, r.id"),
                    fn($x) => money($x['paid']) > 0
                )),
                'arrivals' => qa(
                    $pdo,
                    res_select() . " WHERE r.check_in = ? AND r.status IN ('Approved','Checked-in') ORDER BY r.room_no",
                    [$today]
                ),
                'departures' => qa(
                    $pdo,
                    res_select() . " WHERE r.check_out = ? AND r.status IN ('Checked-in','Completed') ORDER BY r.room_no",
                    [$today]
                ),
                'pending_list' => qa($pdo, res_select() . " WHERE r.status = 'Pending' ORDER BY r.check_in, r.id LIMIT 6"),
                'month_collected' => null,
                'claims' => pending_claims($pdo),
                'dep_claims' => pending_dep_claims($pdo),
                'date_requests' => qa($pdo, "SELECT d.id, d.reservation_id, d.new_in, d.new_out, d.new_pax, d.created_at, r.unit, r.check_in, r.check_out, r.pax, r.guest_name AS guest, r.status
                                               FROM date_change_requests d JOIN reservations r ON r.id = d.reservation_id
                                              WHERE d.status = 'pending' ORDER BY d.id"),
            ];
            // Money figures are for the Super Admin only.
            if (is_super()) {
                $data['today_collected'] = money(q1($pdo, 'SELECT COALESCE(SUM(amount), 0) FROM payments WHERE DATE(created_at) = ?', [$today]));
                $data['month_collected'] = money(q1(
                    $pdo,
                    "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE DATE_FORMAT(created_at, '%Y-%m') = ?",
                    [date('Y-m')]
                ));
            }
            out($data);

        // ---------- Reservations tab: list with filters ----------
        case 'reservations':
            $where = [];
            $params = [];
            // Dashboard cards: today's arrivals / departures
            $when = (string)($_GET['when'] ?? '');
            if ($when === 'arrivals') {
                $where[] = "r.check_in = ? AND r.status IN ('Approved','Checked-in')";
                $params[] = $today;
            } elseif ($when === 'departures') {
                $where[] = "r.check_out = ? AND r.status IN ('Checked-in','Completed')";
                $params[] = $today;
            }
            $status = (string)($_GET['status'] ?? '');
            if ($status !== '') {
                if (status_from_slug($status) === null) {
                    throw new ApiError('Unknown status.');
                }
                $where[] = 'r.status = ?';
                $params[] = status_from_slug($status);
            }
            // Search box: guest name, email, phone, room type, room number or reservation number (e.g. PINE-482).
            $search = trim((string)($_GET['q'] ?? ''));
            if ($search !== '') {
                $like = '%' . addcslashes($search, '%_\\') . '%';
                // "room 301", "301", "Amethyst", "Diamond", a guest name or a reservation number all work
                $where[] = "(r.guest_name LIKE ? OR r.email LIKE ? OR r.phone LIKE ? OR r.unit LIKE ? OR r.room_no LIKE ? OR r.id LIKE ?
                             OR CONCAT('Room ', r.room_no) LIKE ? OR CONCAT(r.unit, ' ', r.room_no) LIKE ?)";
                array_push($params, $like, $like, $like, $like, $like, $like, $like, $like);
            }
            $sql = res_select();
            if ($where) {
                $sql .= ' WHERE ' . implode(' AND ', $where);
            }
            out(qa($pdo, $sql . ' ORDER BY r.check_in DESC, r.created_at DESC LIMIT 500', $params));

        // ---------- One reservation with its payment history ----------
        case 'reservation':
            $r = get_reservation($pdo, (string)($_GET['id'] ?? ''));
            $r['payments'] = qa(
                $pdo,
                "SELECT p.id, p.amount, p.method, p.reference, p.note, p.kind AS type, p.created_at AS paid_at, p.received_by AS staff
                   FROM payments p WHERE p.reservation_id = ? ORDER BY p.created_at, p.id",
                [$r['id']]
            );
            $r['deposits'] = qa($pdo, "SELECT id, kind, amount, method, note, staff, created_at FROM deposit_log WHERE reservation_id = ? ORDER BY id", [$r['id']]);
            $r['dep_wait'] = (int)q1($pdo, "SELECT COUNT(*) FROM deposit_claims WHERE reservation_id = ? AND status = 'pending'", [$r['id']]);
            $r['days_before'] = days_between($today, $r['check_in']);   // used by the 3-day cancellation rule
            $r['requests'] = qa(
                $pdo,
                "SELECT id, kind, total, status, created_at FROM service_requests WHERE reservation_id = ? ORDER BY id DESC",
                [$r['id']]
            );
            out($r);

        // ---------- Live cost + availability for the "New reservation" form ----------
        case 'quote':
            $x = [
                'unit' => (string)($_GET['unit'] ?? ''), 'in' => (string)($_GET['check_in'] ?? ''), 'out' => (string)($_GET['check_out'] ?? ''),
                'px' => (int)($_GET['guests'] ?? 0), 'event_type' => (string)($_GET['event_type'] ?? ''),
                'event_start' => (string)($_GET['event_start'] ?? ''), 'ext' => (int)($_GET['ext'] ?? 0),
            ];
            $p = validate($x, [], false);
            $free = free_count($x['unit'], $p['in'], $p['out']);
            out([
                'nights' => $p['nights'], 'rate' => $p['rate'], 'base_amount' => $p['base'], 'extra_persons' => $p['extra_guests'],
                'extra_person_fee' => $p['extra_guest_fee'], 'extra_fee' => $p['extra'], 'total' => $p['total'],
                'available' => $free > 0, 'free_rooms' => $free,
                'conflict' => $free > 0 ? null : "{$x['unit']} is fully booked for those dates.",
                'dp_suggested' => round($p['total'] * dp() / 100, 2),
            ]);

        // ---------- Smart Booking: recommend rooms for a guest (same rules and prices as the guest website) ----------
        case 'recommend':
            require_once __DIR__ . '/../includes/recommend.php';
            $bud = trim((string)($_GET['budget'] ?? ''));
            out(smart_recommend([
                'purpose' => (string)($_GET['purpose'] ?? 'stay'),
                'in' => (string)($_GET['in'] ?? ''),
                'out' => (string)($_GET['out'] ?? ''),
                'px' => (int)($_GET['px'] ?? 0),
                'budget' => $bud === '' ? null : (float)$bud,
                'type' => (string)($_GET['type'] ?? 'any'),
                'priority' => (string)($_GET['priority'] ?? 'balanced'),
                'event_type' => (string)($_GET['event_type'] ?? ''),
                'flex' => ($_GET['flex'] ?? '') === '1',
            ]));

        // ---------- Availability tab: status of every numbered room for a date range ----------
        case 'availability':
            $from = date_param('from', $today);
            $to = date_param('to', date('Y-m-d', strtotime('+1 day')));
            if (days_between($from, $to) < 1) {
                throw new ApiError('Check-out must be after check-in.');
            }
            $rooms = qa(
                $pdo,
                "SELECT m.room_no, m.floor, m.unit, " . TYPE_LABEL_SQL . " AS type, u.max_capacity, u.rate
                   FROM rooms m JOIN units u ON u.code = m.unit
                  ORDER BY FIELD(u.type,'std','fam','hall'), m.unit, m.room_no"
            );
            $rows = qa(
                $pdo,
                "SELECT r.id, r.room_no, r.check_in, r.check_out, " . STATUS_SQL . " AS status, r.guest_name
                   FROM reservations r
                  WHERE r.status IN ('Pending','Approved','Checked-in') AND r.check_in < ? AND r.check_out > ?
                  ORDER BY r.check_in",
                [$to, $from]
            );
            // If a room has more than one match, the strongest status wins.
            $rank = ['pending' => 1, 'approved' => 2, 'checked_in' => 3];
            $stateOf = ['pending' => 'pending', 'approved' => 'booked', 'checked_in' => 'occupied'];
            $byRoom = [];
            foreach ($rows as $row) {
                $k = (string)$row['room_no'];
                if (!isset($byRoom[$k]) || $rank[$row['status']] > $rank[$byRoom[$k]['status']]) {
                    $byRoom[$k] = $row;
                }
            }
            foreach ($rooms as &$room) {
                $hit = $byRoom[(string)$room['room_no']] ?? null;
                $room['name'] = $room['unit'] === 'Event Hall' ? 'Event Hall' : 'Room ' . $room['room_no'];
                $room['state'] = $hit ? $stateOf[$hit['status']] : 'available';
                $room['reservation'] = $hit;
            }
            unset($room);
            out(['from' => $from, 'to' => $to, 'rooms' => $rooms]);

        // ---------- Availability tab: day-by-day calendar ----------
        case 'calendar':
            $start = date_param('start', $today);
            $days = max(7, min(31, (int)($_GET['days'] ?? 14)));
            $end = date('Y-m-d', strtotime("$start +$days days"));
            out([
                'start' => $start,
                'days' => $days,
                'rooms' => qa(
                    $pdo,
                    "SELECT m.room_no, m.unit, IF(m.unit = 'Event Hall', 'Event Hall', CONCAT('Room ', m.room_no)) AS name
                       FROM rooms m JOIN units u ON u.code = m.unit
                      ORDER BY FIELD(u.type,'std','fam','hall'), m.unit, m.room_no"
                ),
                'reservations' => qa(
                    $pdo,
                    "SELECT r.id, r.room_no, r.check_in, r.check_out, " . STATUS_SQL . " AS status, r.guest_name
                       FROM reservations r
                      WHERE r.status IN ('Pending','Approved','Checked-in','Completed') AND r.check_in < ? AND r.check_out > ?",
                    [$end, $start]
                ),
            ]);

        // ---------- Guests tab (one row per guest, built from reservations: online and walk-in) ----------
        case 'guests':
            $search = trim((string)($_GET['q'] ?? ''));
            $like = '%' . addcslashes($search, '%_\\') . '%';
            out(qa(
                $pdo,
                "SELECT MIN(guest_name) AS full_name, MAX(NULLIF(email, '')) AS email, MAX(NULLIF(phone, '')) AS phone,
                        COUNT(CASE WHEN status NOT IN ('Cancelled', 'No-show') THEN 1 END) AS bookings,
                        COALESCE(SUM(CASE WHEN status IN (" . CONFIRMED . ") THEN total END), 0) AS booked_value,
                        MAX(check_in) AS last_visit
                   FROM (SELECT r.*, COALESCE(NULLIF(LOWER(r.email), ''), NULLIF(r.phone, ''), LOWER(r.guest_name)) AS gkey
                           FROM reservations r
                          WHERE (? = '' OR r.guest_name LIKE ? OR r.email LIKE ? OR r.phone LIKE ?)) t
                  GROUP BY gkey
                  ORDER BY full_name
                  LIMIT 500",
                [$search, $like, $like, $like]
            ));

        // ---------- Room service queue (front desk and super admin) ----------
        case 'rs_list':
            $rows = qa(
                $pdo,
                "SELECT q.id, q.reservation_id, q.kind, q.note, q.total, q.status, q.created_at, r.room_no, r.unit, r.guest_name AS name
                   FROM service_requests q JOIN reservations r ON r.id = q.reservation_id
                  WHERE q.status IN ('New','In progress') OR q.created_at > (NOW() - INTERVAL 3 DAY)
                  ORDER BY q.id DESC LIMIT 100"
            );
            if ($rows) {
                $ids = array_column($rows, 'id');
                $by_req = [];
                foreach (qa($pdo, 'SELECT request_id, name, price, qty FROM service_items WHERE request_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids) as $i) {
                    $by_req[$i['request_id']][] = $i;
                }
                foreach ($rows as &$q) {
                    $q['items'] = $by_req[$q['id']] ?? [];
                }
                unset($q);
            }
            out(['rows' => $rows, 'kinds' => RS_KINDS]);

        // ---------- Customer service chat (includes/chat.php) ----------
        case 'chat_list':
            out(['rows' => qa(
                $pdo,
                "SELECT t.id, t.guest_name, t.guest_email, t.customer_id, t.mode, t.status, t.unread_staff, t.last_at,
                        (SELECT m.body FROM chat_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_body
                   FROM chat_threads t
                  WHERE EXISTS (SELECT 1 FROM chat_messages g WHERE g.thread_id = t.id AND g.sender = 'guest')
                  ORDER BY (t.status = 'open' AND t.unread_staff > 0) DESC, t.last_at DESC LIMIT 60"
            )]);

        case 'chat_thread':
            require_once __DIR__ . '/../includes/chat.php';
            $t = qa($pdo, 'SELECT id, guest_name, guest_email, customer_id, mode, status FROM chat_threads WHERE id = ?', [(int)($_GET['id'] ?? 0)])[0] ?? null;
            if (!$t) {
                throw new ApiError('Conversation not found.', 404);
            }
            $pdo->prepare('UPDATE chat_threads SET unread_staff = 0 WHERE id = ?')->execute([$t['id']]);   // opening it counts as reading it
            $t['balances'] = '';
            if ($t['customer_id']) {
                $t['balances'] = chat_my_bookings(['id' => $t['customer_id']]);
            }
            out(['thread' => $t, 'messages' => chat_messages((int)$t['id'], (int)($_GET['after'] ?? 0))]);

        // ---------- Pop-up notifications (new booking, payment sent, booking confirmed ...) ----------
        case 'notifications':
            out([
                'max' => (int)q1($pdo, 'SELECT COALESCE(MAX(id), 0) FROM notifications'),
                'chat_unread' => (int)q1($pdo, "SELECT COUNT(*) FROM chat_threads WHERE unread_staff > 0 AND status = 'open'"),
                'hk_problems' => (int)q1($pdo, "SELECT COUNT(*) FROM housekeeping WHERE status = 'Under Maintenance'"),
                'rows' => qa($pdo, 'SELECT id, kind, title, body, reservation_id, created_at FROM notifications ORDER BY id DESC LIMIT 30'),
            ]);

        // ---------- Housekeeping: status of every numbered room ----------
        case 'housekeeping':
            $rooms = qa(
                $pdo,
                "SELECT m.room_no, m.floor, m.unit, " . TYPE_LABEL_SQL . " AS type, h.status AS hk, h.note, h.updated_by, h.updated_at
                   FROM rooms m JOIN units u ON u.code = m.unit LEFT JOIN housekeeping h ON h.room_no = m.room_no
                  ORDER BY FIELD(u.type,'std','fam','hall'), m.unit, m.room_no"
            );
            $stay = [];     // who is in the room right now
            foreach (qa($pdo, "SELECT room_no, guest_name, check_out FROM reservations WHERE status = 'Checked-in' AND check_in <= ? AND check_out >= ?", [$today, $today]) as $x) {
                $stay[(string)$x['room_no']] = $x;
            }
            $arr = [];      // who arrives next (today or later)
            foreach (qa($pdo, "SELECT room_no, guest_name, check_in FROM reservations WHERE status = 'Approved' AND check_in >= ? ORDER BY check_in DESC", [$today]) as $x) {
                $arr[(string)$x['room_no']] = $x;   // ORDER BY DESC, so the soonest arrival is written last
            }
            $counts = array_fill_keys(HK_STATUSES, 0);
            foreach ($rooms as &$room) {
                $k = (string)$room['room_no'];
                // No status saved yet: a checked-in guest means Occupied, otherwise Available.
                $room['status'] = $room['hk'] ?: (isset($stay[$k]) ? 'Occupied' : 'Available');
                $room['name'] = $room['unit'] === 'Event Hall' ? 'Event Hall' : 'Room ' . $room['room_no'];
                $room['occupied'] = isset($stay[$k]);
                $room['guest'] = $isHk ? null : ($stay[$k]['guest_name'] ?? null);   // housekeeping does not need guest names
                $room['leaves'] = $stay[$k]['check_out'] ?? null;
                $room['next_guest'] = $isHk ? null : ($arr[$k]['guest_name'] ?? null);
                $room['arriving_today'] = isset($arr[$k]) && $arr[$k]['check_in'] === $today;
                $room['next_in'] = $arr[$k]['check_in'] ?? null;
                $counts[$room['status']] = ($counts[$room['status']] ?? 0) + 1;
            }
            unset($room);
            out(['rooms' => $rooms, 'counts' => $counts, 'statuses' => HK_STATUSES, 'today' => $today]);

        // ---------- Reports tab (Super Admin only) ----------
        case 'report':
            need_super();
            $from = date_param('from', date('Y-01-01'));
            $to = date_param('to', $today);
            if (days_between($from, $to) < 0) {
                throw new ApiError('The "from" date must be before the "to" date.');
            }
            // A cancelled / no-show booking belongs to the period when its STAY was due OR when it was CANCELLED. Without the second
            // part, a booking cancelled today for a future stay would not show up in a report that ends today.
            $incl = "(r.check_in BETWEEN ? AND ? OR (r.status IN ('Cancelled', 'No-show') AND DATE(r.cancelled_at) BETWEEN ? AND ?))";
            $inclArgs = [$from, $to, $from, $to];
            $paidPerReservation = '
                LEFT JOIN (SELECT reservation_id, SUM(amount) AS paid FROM payments GROUP BY reservation_id) pp ON pp.reservation_id = r.id
                LEFT JOIN (SELECT reservation_id, SUM(total) AS rs FROM service_requests WHERE status <> \'Cancelled\' GROUP BY reservation_id) sr ON sr.reservation_id = r.id';

            $totals = qa(
                $pdo,
                "SELECT COUNT(*) AS all_count,
                        COALESCE(SUM(r.status IN (" . CONFIRMED . ")), 0) AS confirmed,
                        COALESCE(SUM(r.status IN ('Cancelled', 'No-show')), 0) AS cancelled,
                        COALESCE(SUM(CASE WHEN r.status IN (" . CONFIRMED . ") THEN r.total + COALESCE(sr.rs, 0) END), 0) AS booked_revenue,
                        -- what is still unpaid (room + room service). One booking that paid extra never hides another one's balance.
                        COALESCE(SUM(CASE WHEN r.status IN (" . CONFIRMED . ") THEN GREATEST(0, r.total + COALESCE(sr.rs, 0) - COALESCE(pp.paid, 0)) END), 0) AS outstanding
                   FROM reservations r $paidPerReservation
                  WHERE $incl",
                $inclArgs
            )[0];
            // Cash actually received in the period (refunds are negative amounts).
            $totals['collected'] = q1($pdo, 'SELECT COALESCE(SUM(amount), 0) FROM payments WHERE DATE(created_at) BETWEEN ? AND ?', [$from, $to]);
            // Money handed back to guests in the period (refunds are stored as negative payments), shown as a positive number.
            $totals['refunded'] = -1 * (float)q1($pdo, 'SELECT COALESCE(SUM(amount), 0) FROM payments WHERE amount < 0 AND DATE(created_at) BETWEEN ? AND ?', [$from, $to]);
            // Security deposits handed back to guests in the period (kept in deposit_log, NOT in payments, so it is separate from "refunded").
            $totals['deposit_refunded'] = q1($pdo, "SELECT COALESCE(SUM(amount), 0) FROM deposit_log WHERE kind = 'returned' AND DATE(created_at) BETWEEN ? AND ?", [$from, $to]);
            // Downpayments kept because the guest cancelled less than 3 days before check-in, or never arrived (no-show).
            $totals['forfeited'] = q1(
                $pdo,
                "SELECT COALESCE(SUM(pp.paid), 0) FROM reservations r $paidPerReservation
                  WHERE r.status IN ('Cancelled', 'No-show') AND r.refund_status = 'Non-refundable' AND $incl",
                $inclArgs
            );
            // Security deposits (refundable, so they are NOT part of revenue; the part kept for damage is income).
            $depSum = ['collected' => 0.0, 'returned' => 0.0, 'kept' => 0.0];
            foreach (qa($pdo, 'SELECT kind, SUM(amount) AS amt FROM deposit_log WHERE DATE(created_at) BETWEEN ? AND ? GROUP BY kind', [$from, $to]) as $x) {
                $depSum[$x['kind']] = money($x['amt']);
            }
            $depSum['held'] = money(q1($pdo, "SELECT COALESCE(SUM(deposit_amount), 0) FROM reservations WHERE deposit_status = 'Held'"));   // right now
            $depRows = qa($pdo, "SELECT l.id, l.reservation_id, l.kind, l.amount, l.method, l.note, l.staff, l.created_at, r.guest_name, r.room_no, r.unit
                                   FROM deposit_log l LEFT JOIN reservations r ON r.id = l.reservation_id
                                  WHERE DATE(l.created_at) BETWEEN ? AND ? ORDER BY l.id DESC LIMIT 300", [$from, $to]);
            out([
                'deposit' => ['sum' => $depSum, 'rows' => $depRows],
                'from' => $from, 'to' => $to, 'totals' => $totals,
                'monthly' => qa(
                    $pdo,
                    "SELECT DATE_FORMAT(r.check_in, '%Y-%m') AS month, COUNT(*) AS bookings, SUM(r.total + COALESCE(sr.rs, 0)) AS revenue
                       FROM reservations r $paidPerReservation WHERE r.status IN (" . CONFIRMED . ") AND r.check_in BETWEEN ? AND ?
                      GROUP BY DATE_FORMAT(r.check_in, '%Y-%m') ORDER BY month",
                    [$from, $to]
                ),
                // Booked revenue (rooms + room service of approved, checked-in and completed bookings) by check-in day / week (Monday) / month
                'booked_day' => qa(
                    $pdo,
                    "SELECT r.check_in AS period, COUNT(*) AS bookings, SUM(r.total + COALESCE(sr.rs, 0)) AS revenue
                       FROM reservations r $paidPerReservation WHERE r.status IN (" . CONFIRMED . ") AND r.check_in BETWEEN ? AND ?
                      GROUP BY period ORDER BY period",
                    [$from, $to]
                ),
                'booked_week' => qa(
                    $pdo,
                    "SELECT DATE_SUB(r.check_in, INTERVAL WEEKDAY(r.check_in) DAY) AS period, COUNT(*) AS bookings, SUM(r.total + COALESCE(sr.rs, 0)) AS revenue
                       FROM reservations r $paidPerReservation WHERE r.status IN (" . CONFIRMED . ") AND r.check_in BETWEEN ? AND ?
                      GROUP BY period ORDER BY period",
                    [$from, $to]
                ),
                'booked_month' => qa(
                    $pdo,
                    "SELECT DATE_FORMAT(r.check_in, '%Y-%m') AS period, COUNT(*) AS bookings, SUM(r.total + COALESCE(sr.rs, 0)) AS revenue
                       FROM reservations r $paidPerReservation WHERE r.status IN (" . CONFIRMED . ") AND r.check_in BETWEEN ? AND ?
                      GROUP BY period ORDER BY period",
                    [$from, $to]
                ),
                // Cash actually received (refunds deducted), grouped by the day the payment was recorded
                'cash_day' => qa(
                    $pdo,
                    "SELECT DATE(created_at) AS period, COUNT(*) AS payments, SUM(amount) AS revenue
                       FROM payments WHERE DATE(created_at) BETWEEN ? AND ? GROUP BY DATE(created_at) ORDER BY period DESC",
                    [$from, $to]
                ),
                // ... by week (Monday to Sunday; `period` is the Monday)
                'cash_week' => qa(
                    $pdo,
                    "SELECT DATE_SUB(DATE(created_at), INTERVAL WEEKDAY(created_at) DAY) AS period, COUNT(*) AS payments, SUM(amount) AS revenue
                       FROM payments WHERE DATE(created_at) BETWEEN ? AND ? GROUP BY period ORDER BY period DESC",
                    [$from, $to]
                ),
                // ... and by month
                'cash_month' => qa(
                    $pdo,
                    "SELECT DATE_FORMAT(created_at, '%Y-%m') AS period, COUNT(*) AS payments, SUM(amount) AS revenue
                       FROM payments WHERE DATE(created_at) BETWEEN ? AND ? GROUP BY period ORDER BY period DESC",
                    [$from, $to]
                ),
                'by_room' => qa(
                    $pdo,
                    "SELECT r.unit AS name, " . TYPE_LABEL_SQL . " AS type, COUNT(*) AS bookings, SUM(r.nights) AS nights, SUM(r.total + COALESCE(sr.rs, 0)) AS revenue
                       FROM reservations r $paidPerReservation JOIN units u ON u.code = r.unit
                      WHERE r.status IN (" . CONFIRMED . ") AND r.check_in BETWEEN ? AND ?
                      GROUP BY r.unit, u.type ORDER BY FIELD(u.type,'std','fam','hall'), r.unit",
                    [$from, $to]
                ),
                'by_status' => qa(
                    $pdo,
                    "SELECT " . STATUS_SQL . " AS status, COUNT(*) AS bookings, SUM(r.total + COALESCE(sr.rs, 0)) AS amount
                       FROM reservations r $paidPerReservation WHERE $incl GROUP BY r.status",
                    $inclArgs
                ),
            ]);

        // ---------- The bookings or payments behind one report card / bar / row (Super Admin only) ----------
        case 'report_detail':
            need_super();
            $from = date_param('from', date('Y-01-01'));
            $to = date_param('to', $today);
            if (days_between($from, $to) < 0) {
                throw new ApiError('The "from" date must be before the "to" date.');
            }
            $kind = (string)($_GET['kind'] ?? 'confirmed');
            if ($kind === 'collected') {
                out(['kind' => $kind, 'payments' => qa(
                    $pdo,
                    "SELECT p.id, p.reservation_id, r.guest_name, p.amount, p.kind, p.method, p.reference, p.created_at, p.received_by
                       FROM payments p JOIN reservations r ON r.id = p.reservation_id
                      WHERE DATE(p.created_at) BETWEEN ? AND ? ORDER BY p.created_at DESC, p.id DESC LIMIT 500",
                    [$from, $to]
                )]);
            }
            if ($kind === 'deposit_refunded') {
                out(['kind' => $kind, 'deposits' => qa(
                    $pdo,
                    "SELECT l.id, l.reservation_id, r.guest_name, r.unit, r.room_no, l.amount, l.method, l.note, l.staff, l.created_at,
                            COALESCE((SELECT SUM(k.amount) FROM deposit_log k WHERE k.reservation_id = l.reservation_id AND k.kind = 'kept'), 0) AS kept,
                            r.deposit_status
                       FROM deposit_log l LEFT JOIN reservations r ON r.id = l.reservation_id
                      WHERE l.kind = 'returned' AND DATE(l.created_at) BETWEEN ? AND ? ORDER BY l.created_at DESC, l.id DESC LIMIT 500",
                    [$from, $to]
                )]);
            }
            if ($kind === 'refunded') {
                out(['kind' => $kind, 'payments' => qa(
                    $pdo,
                    "SELECT p.id, p.reservation_id, r.guest_name, p.amount, p.kind, p.method, p.reference, p.created_at, p.received_by
                       FROM payments p JOIN reservations r ON r.id = p.reservation_id
                      WHERE p.amount < 0 AND DATE(p.created_at) BETWEEN ? AND ? ORDER BY p.created_at DESC, p.id DESC LIMIT 500",
                    [$from, $to]
                )]);
            }
            $rsSql = "COALESCE((SELECT SUM(q.total) FROM service_requests q WHERE q.reservation_id = r.id AND q.status <> 'Cancelled'), 0)";
            $paidSql = "COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.reservation_id = r.id), 0)";
            $where = ['r.check_in BETWEEN ? AND ?'];
            $args = [$from, $to];
            // Cancelled / no-show lists use "stay due OR cancelled in the period", the same as the report totals
            $cancelSlug = in_array((string)($_GET['status'] ?? ''), ['cancelled', 'no_show'], true);
            if (in_array($kind, ['cancelled', 'forfeited'], true) || $cancelSlug) {
                $where = ["(r.check_in BETWEEN ? AND ? OR (r.status IN ('Cancelled', 'No-show') AND DATE(r.cancelled_at) BETWEEN ? AND ?))"];
                $args = [$from, $to, $from, $to];
            }
            switch ($kind) {
                case 'confirmed':
                case 'revenue':
                    $where[] = 'r.status IN (' . CONFIRMED . ')';
                    break;
                case 'outstanding':
                    $where[] = 'r.status IN (' . CONFIRMED . ')';
                    $where[] = "(r.total + $rsSql - $paidSql) > 0.004";
                    break;
                case 'cancelled':
                    $where[] = "r.status IN ('Cancelled', 'No-show')";
                    break;
                case 'forfeited':
                    $where[] = "r.status IN ('Cancelled', 'No-show') AND r.refund_status = 'Non-refundable'";
                    break;
                case 'all':
                    break;
                default:
                    throw new ApiError('Unknown report card.');
            }
            // Optional narrowing: a month bar, a room row or a status row
            $month = (string)($_GET['month'] ?? '');
            if (preg_match('/^\d{4}-\d{2}$/', $month)) {
                $where[] = "DATE_FORMAT(r.check_in, '%Y-%m') = ?";
                $args[] = $month;
            }
            $unit = trim((string)($_GET['unit'] ?? ''));
            if ($unit !== '') {
                $where[] = 'r.unit = ?';
                $args[] = $unit;
            }
            $slug = (string)($_GET['status'] ?? '');
            if ($slug !== '') {
                $db = status_from_slug($slug);
                if ($db === null) {
                    throw new ApiError('Unknown status.');
                }
                $where[] = 'r.status = ?';
                $args[] = $db;
            }
            out(['kind' => $kind, 'rows' => qa(
                $pdo,
                "SELECT r.id, r.guest_name, r.unit, r.room_no, r.check_in, r.check_out, " . STATUS_SQL . " AS status,
                        r.total, $rsSql AS rs, $paidSql AS paid, GREATEST(0, r.total + $rsSql - $paidSql) AS balance
                   FROM reservations r WHERE " . implode(' AND ', $where) . " ORDER BY r.check_in DESC, r.id LIMIT 500",
                $args
            )]);

        // ---------- Download reservations as a CSV file (Super Admin only) ----------
        case 'export_csv':
            need_super();
            $from = date_param('from', date('Y-01-01'));
            $to = date_param('to', $today);
            $rows = qa($pdo, res_select() . ' WHERE r.check_in BETWEEN ? AND ? ORDER BY r.check_in, r.id', [$from, $to]);

            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="bellavista-reservations-' . $from . '-to-' . $to . '.csv"');
            $file = fopen('php://output', 'w');
            fwrite($file, "\xEF\xBB\xBF"); // lets Excel show the peso sign correctly
            $put = static fn(array $row) => fputcsv($file, $row, ',', '"', '\\');
            $put(['Reservation', 'Guest', 'Email', 'Phone', 'Room/Facility', 'Room no.', 'Check-in', 'Check-out', 'Nights', 'Guests',
                  'Total', 'Room service', 'Paid', 'Balance', 'Status', 'Source']);
            foreach ($rows as $r) {
                $balance = in_array($r['status'], ['cancelled', 'no_show'], true) ? '' : max(0, round($r['total'] + $r['rs_due'] - $r['paid'], 2));
                $put([$r['id'], csv_safe($r['guest_name']), csv_safe($r['email']), csv_safe($r['phone']), $r['room_name'], $r['room_no'],
                      $r['check_in'], $r['check_out'], $r['nights'], $r['guests'], $r['total'], $r['rs_due'], $r['paid'], $balance, $r['status'], $r['source']]);
            }
            fclose($file);
            exit;

        // ---------- Manage tab (Super Admin): everything the owner can configure ----------
        case 'manage':
            need_super();
            out([
                'rooms' => qa($pdo, "SELECT m.room_no, m.floor, m.unit,
                                    (SELECT COUNT(*) FROM reservations x WHERE x.room_no = m.room_no) AS uses
                               FROM rooms m JOIN units u ON u.code = m.unit ORDER BY FIELD(u.type,'std','fam','hall'), m.unit, m.room_no"),
                'staff' => qa($pdo, 'SELECT id, username, full_name, role FROM staff ORDER BY id'),
                'room_info' => unit_info_rows(),
                'dp_pct' => dp(),
                'deposit_room' => deposit_for('Amethyst'), 'deposit_hall' => deposit_for('Event Hall'),
                'ext_rate' => hall_rate(),
                'units' => array_values(array_map(fn($u) => ['code' => $u['code'], 'type' => $u['type'], 'base_capacity' => (int)$u['base_capacity'], 'max_capacity' => (int)$u['max_capacity'], 'rate' => (float)$u['rate'], 'extra_fee' => (float)$u['extra_fee']], units_all())),
                'pay' => ['qrs' => pay_qrs(), 'name' => setting('pay_acct_name', ''), 'number' => setting('pay_acct_no', ''), 'gcash_no' => setting('pay_gcash_no', ''), 'maya_no' => setting('pay_maya_no', ''), 'bank' => setting('pay_bank', '')],
                'menu' => qa($pdo, 'SELECT id, category, name, price, available, ingredients, allergens FROM menu_items ORDER BY id'),
                'reviews' => qa($pdo, "SELECT v.id, v.rating, v.comment, v.anonymous, v.updated_at, c.name,
                                      EXISTS(SELECT 1 FROM reservations x WHERE x.customer_id = v.customer_id AND x.status IN ('Checked-in','Completed')) AS verified
                                 FROM reviews v JOIN customers c ON c.id = v.customer_id ORDER BY v.updated_at DESC LIMIT 60"),
                'log' => qa($pdo, 'SELECT created_at, username, action FROM activity_log ORDER BY id DESC LIMIT 40'),
            ]);


        /* =====================================================
           4. WRITE ACTIONS
           ===================================================== */

        // ---------- New reservation (walk-in or phone booking) ----------
        case 'create_reservation':
            $name = trim((string)($body['guest_name'] ?? ''));
            $email = trim((string)($body['email'] ?? ''));
            $phone = trim((string)($body['phone'] ?? ''));
            if ($name === '' || mb_strlen($name) > 100) {
                throw new ApiError("Please enter the guest's name.");
            }
            if ($email === '' || $phone === '') {
                throw new ApiError('Mobile number and email are both required so the guest can be reached.');
            }
            $phone = preg_replace('/^\+?63(?=9\d{9}$)/', '0', $phone);
            if (!preg_match('/^09\d{9}$/', $phone)) {
                throw new ApiError('Enter the mobile number as 11 digits, numbers only (e.g. 09171234567).');
            }
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                throw new ApiError('That email address does not look right.');
            }
            // Walk-in guests must show a valid ID: the desk records which kind (not the number)
            $idType = trim((string)($body['id_type'] ?? ''));
            if (!in_array($idType, ID_TYPES, true)) {
                throw new ApiError('Please choose the type of valid ID the guest presented.');
            }
            if ($idType === 'Other') {
                $idOther = trim((string)($body['id_other'] ?? ''));
                if ($idOther === '' || mb_strlen($idOther) > 40) {
                    throw new ApiError('Please type what kind of ID was presented (up to 40 characters).');
                }
                $idType = 'Other: ' . $idOther;
            }
            if (mb_strlen($phone) > 30 || mb_strlen((string)($body['notes'] ?? '')) > 500) {
                throw new ApiError('Phone or notes are too long.');
            }
            $x = [
                'name' => $name, 'email' => $email, 'phone' => $phone, 'notes' => (string)($body['notes'] ?? ''),
                'unit' => (string)($body['unit'] ?? ''), 'in' => (string)($body['check_in'] ?? ''), 'out' => (string)($body['check_out'] ?? ''),
                'px' => (int)($body['guests'] ?? 0), 'event_type' => (string)($body['event_type'] ?? ''), 'id_type' => $idType,
                'event_start' => (string)($body['event_start'] ?? ''), 'ext' => (int)($body['ext'] ?? 0),
            ];
            $price = validate($x, [], false);                       // price + rules first, so we can check the downpayment
            $grand = $price['total'];
            // Smart Booking can book several rooms together (same dates): rooms = [{unit, guests}, ...], the first one is the main room.
            if (isset($body['rooms']) && is_array($body['rooms']) && count($body['rooms']) > 1) {
                if (count($body['rooms']) > MAX_ROOMS_PER_BOOKING) {
                    throw new ApiError('You can book up to ' . MAX_ROOMS_PER_BOOKING . ' rooms in one booking.');
                }
                $x['rooms'] = [];
                $grand = 0;
                foreach ($body['rooms'] as $rm) {
                    $y = $x;
                    $y['unit'] = (string)($rm['unit'] ?? '');
                    $y['px'] = (int)($rm['guests'] ?? $rm['px'] ?? 0);
                    if ($y['unit'] === 'Event Hall') {
                        throw new ApiError('The Event Hall is booked on its own. Choose rooms only for a multi-room booking.');
                    }
                    $grand += validate($y, [], false)['total'];
                    $x['rooms'][] = ['unit' => $y['unit'], 'px' => $y['px']];
                }
            }
            $down = money($body['downpayment'] ?? 0);
            if ($down < 0 || $down > $grand) {
                throw new ApiError('The downpayment cannot be negative or more than the total (' . number_format($grand, 2) . ').');
            }
            // A downpayment confirms the booking straight away; otherwise it stays pending.
            $made = create($x, 'walk-in', $down > 0 ? 'Approved' : 'Pending', null, $by, $down > 0 ? $down : null);
            logit('Walk-in booking ' . implode(', ', $made['ids']), $by);
            out(['ok' => true, 'id' => $made['id'], 'ids' => $made['ids']]);

        // ---------- Approve a pending reservation ----------
        case 'approve':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $downpayment = money($body['downpayment'] ?? 0);
            $method = method_of($body['method'] ?? '');
            tx($pdo, function () use ($pdo, $id, $downpayment, $method, $by) {
                $r = get_reservation($pdo, $id);
                if ($r['status'] !== 'pending') {
                    throw new ApiError('Only pending reservations can be approved.');
                }
                $balance = money($r['total'] - $r['paid']);
                if ($downpayment < 0 || $downpayment > $balance) {
                    throw new ApiError('The downpayment cannot be negative or more than the balance of ' . number_format($balance, 2) . '.');
                }
                // A downpayment is required to confirm (policy). It may already be on record (e.g. paid online).
                if (money($r['paid']) + $downpayment <= 0) {
                    throw new ApiError('A downpayment is required to confirm a reservation. Enter the amount received.');
                }
                if ($downpayment > 0) {
                    pay_rec($id, $downpayment, $method, null, 'downpayment', $by, 'Downpayment');
                }
                $pdo->prepare("UPDATE reservations SET status = 'Approved' WHERE id = ?")->execute([$id]);
                logit("$id -> Approved", $by);
                gnotify_res($id, 'confirmed', 'Booking confirmed', 'Your booking ' . $id . ' (' . date('M j', strtotime($r['check_in'])) . ' → ' . date('M j', strtotime($r['check_out'])) . ') is confirmed. Check-in is from 2:00 PM.');
                notify('confirmed', 'Booking confirmed', "{$r['guest_name']} · " . room_label($r) . ' · ' . date('M j', strtotime($r['check_in'])) . ' → ' . date('M j', strtotime($r['check_out'])) . " · approved by $by", $id);
            });
            out(['ok' => true]);

        // ---------- Check in / complete a stay ----------
        case 'set_status':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $newStatus = (string)($body['status'] ?? '');
            // The rules (arrival date, room ready, balance paid, early check-out) are in includes/core.php.
            tx($pdo, function () use ($id, $newStatus, $by) {
                if ($newStatus === 'checked_in') {
                    checkin_res($id, $by);
                } elseif ($newStatus === 'completed') {
                    complete_res($id, $by);
                } elseif ($newStatus === 'no_show') {
                    noshow_res($id, $by);
                } else {
                    throw new ApiError('That status change is not allowed.');
                }
            });
            out(['ok' => true]);

        // ---------- Cancel a reservation (3-day refund policy) ----------
        case 'cancel':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $result = tx($pdo, function () use ($pdo, $id, $body, $by) {
                $r = get_reservation($pdo, $id);
                if (!in_array($r['status'], ['pending', 'approved'], true)) {
                    throw new ApiError('Only pending or approved reservations can be cancelled.');
                }
                $res = cancel_res(['id' => $id, 'check_in' => $r['check_in'], 'paid' => $r['paid']], !empty($body['refund']),
                                  trim((string)($body['reason'] ?? '')), $by);
                logit("Cancelled $id", $by);
                return $res;
            });
            out($result);

        // ---------- Record the refund of a cancelled reservation that is "Refund due" ----------
        case 'refund':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $rRef = trim((string)($body['ref'] ?? ''));
            tx($pdo, function () use ($pdo, $id, $by, $rRef) {
                $r = get_reservation($pdo, $id);
                $paid = money($r['paid']);
                if ($r['status'] !== 'cancelled' || $r['refund_status'] !== 'Refund due' || $paid <= 0) {
                    throw new ApiError('There is no refund waiting on this reservation.');
                }
                // The refund always goes back the way the guest paid (GCash back to GCash, bank back to bank, cash back as cash).
                $rMethod = refund_origin($id)['method'];
                if ($rMethod !== 'Cash at desk' && !preg_match('/^[0-9]{6,13}$/', $rRef)) {
                    throw new ApiError('Enter the transfer reference number (digits only, 6 to 13 digits).');
                }
                if ($rMethod === 'Cash at desk' && $rRef !== '' && !preg_match('/^[0-9]{1,13}$/', $rRef)) {
                    throw new ApiError('The reference number must be digits only (up to 13).');
                }
                pay_rec($id, -$paid, $rMethod, $rRef !== '' ? $rRef : null, 'refund', $by, 'Refund - cancelled 3+ days before check-in · returned to ' . $rMethod);
                $pdo->prepare("UPDATE reservations SET refund_status = 'Refunded' WHERE id = ?")->execute([$id]);
                logit("Refunded $id to $rMethod", $by);
            });
            out(['ok' => true]);

        // ---------- Record a payment (downpayment or balance) ----------
        case 'add_payment':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $amount = money($body['amount'] ?? 0);
            $note = mb_substr(trim((string)($body['note'] ?? '')), 0, 255);
            $method = method_of($body['method'] ?? '');
            tx($pdo, function () use ($pdo, $id, $amount, $note, $method, $by) {
                $r = get_reservation($pdo, $id);
                if ($r['status'] === 'cancelled') {
                    throw new ApiError('You cannot record a payment on a cancelled reservation.');
                }
                $balance = money($r['total'] + $r['rs_due'] - $r['paid']);   // room + room-service charges, so room service can be collected too
                if ($amount <= 0) {
                    throw new ApiError('Enter an amount greater than zero.');
                }
                if ($amount > $balance) {
                    throw new ApiError('That is more than the remaining balance of ' . number_format($balance, 2) . '.');
                }
                // The first payment is the downpayment; later ones are balance payments.
                $hasDown = (int)q1($pdo, "SELECT COUNT(*) FROM payments WHERE reservation_id = ? AND kind = 'downpayment'", [$id]) > 0;
                pay_rec($id, $amount, $method, null, $hasDown ? 'balance' : 'downpayment', $by, $note !== '' ? $note : null);
                logit("Payment of $amount recorded for $id", $by);
                notify('payment', 'Payment received', "₱" . number_format($amount, 2) . " ($method) recorded for {$r['guest_name']} · $id · by $by", $id);
            });
            out(['ok' => true]);

        // ---------- Change the dates / guests of a booking ----------
        case 'reschedule':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $r = get_reservation($pdo, $id);
            out(reschedule_res($id, [
                'in' => (string)($body['check_in'] ?? ''), 'out' => (string)($body['check_out'] ?? ''), 'px' => (int)($body['guests'] ?? $r['guests']),
                'event_start' => (string)($body['event_start'] ?? $r['event_start']), 'ext' => (int)($body['ext'] ?? $r['ext_hours']),
            ], true, !empty($body['dry_run']), $by));

        // ---------- Delete a reservation (Super Admin) ----------
        case 'delete_reservation':
            need_super();
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            get_reservation($pdo, $id);
            if ((int)q1($pdo, 'SELECT COUNT(*) FROM payments WHERE reservation_id = ?', [$id])) {
                throw new ApiError('This reservation has payment records, so it cannot be deleted. Cancel it instead; the records stay for your reports and audit.');
            }
            $pdo->prepare('DELETE FROM reservations WHERE id = ?')->execute([$id]);
            logit("Deleted $id", $by);
            out(['ok' => true]);

        // ---------- Change the logged-in staff member's password ----------
        case 'change_password':
            $row = qa($pdo, 'SELECT password_hash FROM staff WHERE id = ?', [$staffId])[0] ?? null;
            if (!$row || !password_verify((string)($body['current'] ?? ''), $row['password_hash'])) {
                throw new ApiError('Your current password is incorrect.');
            }
            $newPassword = (string)($body['new'] ?? '');
            if ($msg = staff_pw_error($newPassword, (string)($_SESSION['u'] ?? ''))) {
                throw new ApiError($msg);
            }
            $pdo->prepare('UPDATE staff SET password_hash = ?, must_change_pw = 0 WHERE id = ?')->execute([password_hash($newPassword, PASSWORD_DEFAULT), $staffId]);
            logit('Changed own password', $by);
            out(['ok' => true]);

        // ---------- Chat: staff reply / change who answers ----------
        case 'chat_reply':
            require_once __DIR__ . '/../includes/chat.php';
            $t = qa($pdo, 'SELECT id FROM chat_threads WHERE id = ?', [(int)($body['id'] ?? 0)])[0] ?? null;
            $txt = trim((string)($body['text'] ?? ''));
            if (!$t || $txt === '') {
                throw new ApiError('Type a reply first.');
            }
            if (mb_strlen($txt) > 1000) {
                throw new ApiError('Please keep replies under 1000 characters.');
            }
            chat_add((int)$t['id'], 'staff', $txt, (string)($_SESSION['staff_name'] ?? 'Front desk'));
            $pdo->prepare("UPDATE chat_threads SET mode = 'staff', status = 'open', unread_staff = 0 WHERE id = ?")->execute([$t['id']]);   // a person answered, so the bot stays quiet
            out(['ok' => true]);

        case 'chat_mode':   // mode = bot (hand back to the assistant) | staff (take over) | closed | open
            $t = qa($pdo, 'SELECT id FROM chat_threads WHERE id = ?', [(int)($body['id'] ?? 0)])[0] ?? null;
            $m = (string)($body['mode'] ?? '');
            if (!$t || !in_array($m, ['bot', 'staff', 'closed', 'open'], true)) {
                throw new ApiError('Invalid request.');
            }
            if ($m === 'closed' || $m === 'open') {
                $pdo->prepare('UPDATE chat_threads SET status = ?, unread_staff = 0 WHERE id = ?')->execute([$m === 'closed' ? 'closed' : 'open', $t['id']]);
            } else {
                require_once __DIR__ . '/../includes/chat.php';
                $pdo->prepare('UPDATE chat_threads SET mode = ? WHERE id = ?')->execute([$m, $t['id']]);
                chat_add((int)$t['id'], 'bot', $m === 'bot' ? 'You are now chatting with the Bella Vista assistant again. Type “staff” anytime to reach a person.' : 'A staff member has joined the chat.');
            }
            out(['ok' => true]);

        // ---------- Room service status ----------
        case 'rs_status':
            $q = qa($pdo, 'SELECT * FROM service_requests WHERE id = ?', [(int)($body['id'] ?? 0)])[0] ?? null;
            $st = (string)($body['status'] ?? '');
            $ok = ['New' => ['In progress', 'Done', 'Cancelled'], 'In progress' => ['Done', 'Cancelled']];
            if (!$q || !in_array($st, $ok[$q['status']] ?? [], true)) {
                throw new ApiError('Invalid status change.');
            }
            $pdo->prepare('UPDATE service_requests SET status = ? WHERE id = ?')->execute([$st, $q['id']]);
            logit("Room service #{$q['id']} -> $st", $by);
            out(['ok' => true]);

        // ---------- Room inventory (Super Admin) ----------
        case 'room_add':
            need_super();
            $no = trim((string)($body['room_no'] ?? ''));
            $fl = (int)($body['floor'] ?? 0);
            if ($no === '' || strlen($no) > 20 || $fl < 0 || $fl > 99) {
                throw new ApiError('Enter a room number and a floor (0-99).');
            }
            if (!isset(units_all()[(string)($body['unit'] ?? '')])) {
                throw new ApiError('Choose a room type.');
            }
            if (q1($pdo, 'SELECT COUNT(*) FROM rooms WHERE room_no = ?', [$no])) {
                throw new ApiError('That room number already exists.');
            }
            $pdo->prepare('INSERT INTO rooms (room_no, floor, unit) VALUES (?, ?, ?)')->execute([$no, $fl, $body['unit']]);
            logit("Added room $no", $by);
            out(['ok' => true]);

        case 'room_del':
            need_super();
            $no = trim((string)($body['room_no'] ?? ''));
            if (q1($pdo, 'SELECT COUNT(*) FROM reservations WHERE room_no = ?', [$no])) {
                throw new ApiError('This room has reservations, so it cannot be removed.');
            }
            $pdo->prepare('DELETE FROM rooms WHERE room_no = ?')->execute([$no]);
            logit("Removed room $no", $by);
            out(['ok' => true]);

        // ---------- Receptionist accounts (Super Admin) ----------
        case 'staff_add':
            need_super();
            $u = trim((string)($body['username'] ?? ''));
            $fn = trim((string)($body['full_name'] ?? ''));
            if ($u === '' || strlen($u) > 50) {
                throw new ApiError('Enter a username.');
            }
            if ($msg = staff_pw_error((string)($body['password'] ?? ''), $u)) {
                throw new ApiError($msg);
            }
            if (q1($pdo, 'SELECT COUNT(*) FROM staff WHERE username = ?', [$u])) {
                throw new ApiError('That username already exists.');
            }
            // must_change_pw: the new receptionist chooses their own password at the first login
            $newRole = ($body['role'] ?? '') === 'housekeeping' ? 'housekeeping' : 'receptionist';
            $pdo->prepare("INSERT INTO staff (username, full_name, password_hash, role, must_change_pw) VALUES (?, ?, ?, ?, 1)")
                ->execute([$u, $fn !== '' ? mb_substr($fn, 0, 100) : $u, password_hash((string)$body['password'], PASSWORD_DEFAULT), $newRole]);
            logit("Added $newRole $u", $by);
            out(['ok' => true]);

        case 'staff_del':
            need_super();
            $pdo->prepare("DELETE FROM staff WHERE id = ? AND role IN ('receptionist','housekeeping')")->execute([(int)($body['id'] ?? 0)]);
            logit('Removed staff #' . (int)($body['id'] ?? 0), $by);
            out(['ok' => true]);

        // ---------- Settings: downpayment %, Event Hall extra-hour rate (Super Admin) ----------
        case 'deposit_collect':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $dMethod = method_of($body['method'] ?? '');
            tx($pdo, function () use ($id, $by, $dMethod) {
                deposit_collect($id, $by, $dMethod);   // the deposit is returned the same way it was received
            });
            out(['ok' => true]);

        case 'deposit_settle':
            $id = strtoupper(trim((string)($body['id'] ?? '')));
            $dMethod = method_of($body['method'] ?? '');
            out(['ok' => true] + tx($pdo, function () use ($id, $body, $by, $dMethod) {
                return deposit_settle($id, (float)($body['deduct'] ?? 0), (string)($body['note'] ?? ''), $by, $dMethod, (string)($body['ref'] ?? ''));
            }));

        // ---------- Security deposit the guest paid online: confirm (recorded as collected) or reject ----------
        case 'dep_claim_confirm':
            $cid = (int)($body['id'] ?? 0);
            tx($pdo, function () use ($pdo, $cid, $by) {
                $s = $pdo->prepare("SELECT * FROM deposit_claims WHERE id = ? AND status = 'pending' FOR UPDATE");
                $s->execute([$cid]);
                $first = $s->fetch();
                if (!$first) {
                    throw new ApiError('This payment was already handled.');
                }
                // one payment may cover several rooms: confirm every room of the same payment together
                if ($first['batch']) {
                    $s = $pdo->prepare("SELECT * FROM deposit_claims WHERE batch = ? AND status = 'pending' ORDER BY id FOR UPDATE");
                    $s->execute([$first['batch']]);
                    $claims = $s->fetchAll();
                } else {
                    $claims = [$first];
                }
                $total = 0.0;
                $rooms = [];
                foreach ($claims as $c) {
                    $r = getres($c['reservation_id']);
                    if (!$r) {
                        throw new ApiError('Reservation not found.', 404);
                    }
                    if ($r['deposit_status'] === 'None') {
                        deposit_collect($r['id'], $by, $c['method'], 'Paid online · ref ' . $c['reference'], true);
                        if (!in_array($r['status'], ['Approved', 'Checked-in'], true)) {
                            notify('payment', 'Security deposit to return', $r['id'] . ' was ' . strtolower($r['status']) . ' but its online security deposit arrived. Return it to the guest (open the reservation > Return deposit).', $r['id']);
                        }
                    }
                    $pdo->prepare("UPDATE deposit_claims SET status = 'confirmed', decided_by = ?, decided_at = NOW() WHERE id = ?")->execute([$by, $c['id']]);
                    $total += (float)$c['amount'];
                    $rooms[] = $r['id'];
                }
                $r0 = getres($rooms[0]);
                notify('confirmed', 'Security deposit received', $r0['guest_name'] . ' · ₱' . number_format($total, 2) . ' deposit verified (ref ' . $first['reference'] . ')' . (count($rooms) > 1 ? ' for ' . count($rooms) . ' rooms' : '') . " by $by", $rooms[0]);
            });
            out(['ok' => true]);

        case 'dep_claim_reject':
            $cid = (int)($body['id'] ?? 0);
            $note = mb_substr(trim((string)($body['note'] ?? '')), 0, 200);
            $s = $pdo->prepare('SELECT batch FROM deposit_claims WHERE id = ?');
            $s->execute([$cid]);
            $batch = (string)$s->fetchColumn();
            $u = $pdo->prepare("UPDATE deposit_claims SET status = 'rejected', note = ?, decided_by = ?, decided_at = NOW() WHERE status = 'pending' AND (id = ? OR (? <> '' AND batch = ?))");
            $u->execute([$note !== '' ? $note : 'We could not find this payment. Please check the reference number and try again.', $by, $cid, $batch, $batch]);
            if (!$u->rowCount()) {
                throw new ApiError('This payment was already handled.');
            }
            logit("Security deposit payment #$cid rejected", $by);
            out(['ok' => true]);

        case 'set_settings':
            need_super();
            foreach (['deposit_room' => 'room', 'deposit_hall' => 'Event Hall'] as $k => $what) {
                if (isset($body[$k])) {
                    $v = round((float)$body[$k], 2);
                    if ($v < 0 || $v > 100000) {
                        throw new ApiError('The security deposit must be between 0 and 100,000.');
                    }
                    $pdo->prepare('REPLACE INTO settings (k, v) VALUES (?, ?)')->execute([$k, $v]);
                    logit("Security deposit ($what) set to ₱" . number_format($v, 2), $by);
                }
            }
            if (isset($body['dp_pct'])) {
                $p = max(1, min(100, (int)$body['dp_pct']));
                $pdo->prepare("REPLACE INTO settings (k, v) VALUES ('downpayment_pct', ?)")->execute([$p]);
                logit("Downpayment set to $p%", $by);
            }
            out(['ok' => true]);

        // ---------- Confirm / reject a payment the guest submitted ----------
        // ---------- Date-change requests sent by guests ----------
        case 'dc_approve':
            $did = (int)($body['id'] ?? 0);
            $d = qa($pdo, "SELECT * FROM date_change_requests WHERE id = ? AND status = 'pending'", [$did])[0] ?? null;
            if (!$d) {
                throw new ApiError('This request was already handled.');
            }
            $r = getres($d['reservation_id']);
            $hall = $r && $r['unit'] === 'Event Hall';
            // Staff approval: the same booking rules apply (availability, capacity, price), but not the guest's 3-day limit.
            reschedule_res($d['reservation_id'], [
                'in' => $d['new_in'], 'out' => (string)$d['new_out'], 'px' => (int)$d['new_pax'],
                'event_start' => $hall ? (string)$d['event_start'] : '', 'ext' => (int)$d['ext_hours'],
            ], true, false, $by);
            $pdo->prepare("UPDATE date_change_requests SET status = 'approved', decided_by = ?, decided_at = NOW() WHERE id = ?")->execute([$by, $did]);
            logit('Date change approved for ' . $d['reservation_id'], $by);
            gnotify_res($d['reservation_id'], 'info', 'Date change approved', 'Your booking ' . $d['reservation_id'] . ' is now ' . date('M j', strtotime($d['new_in'])) . ' → ' . date('M j', strtotime((string)$d['new_out'])) . '.');
            out(['ok' => true]);

        case 'dc_reject':
            $did = (int)($body['id'] ?? 0);
            $note = mb_substr(trim((string)($body['note'] ?? '')), 0, 255);
            $d = qa($pdo, "SELECT * FROM date_change_requests WHERE id = ? AND status = 'pending'", [$did])[0] ?? null;
            if (!$d) {
                throw new ApiError('This request was already handled.');
            }
            $pdo->prepare("UPDATE date_change_requests SET status = 'rejected', note = ?, decided_by = ?, decided_at = NOW() WHERE id = ?")->execute([$note !== '' ? $note : 'The front desk could not move your booking to those dates.', $by, $did]);
            logit('Date change rejected for ' . $d['reservation_id'], $by);
            gnotify_res($d['reservation_id'], 'info', 'Date change not approved', ($note !== '' ? $note : 'The front desk could not move your booking to those dates.') . ' Your original dates still stand.');
            out(['ok' => true]);

        case 'claim_confirm':
            $cid = (int)($body['id'] ?? 0);
            tx($pdo, function () use ($pdo, $cid, $by) {
                $c = $pdo->prepare("SELECT * FROM payment_claims WHERE id = ? AND status = 'pending' FOR UPDATE");
                $c->execute([$cid]);
                $c = $c->fetch();
                if (!$c) {
                    throw new ApiError('This payment was already handled.');
                }
                $ids = array_column(qa($pdo, 'SELECT reservation_id FROM payment_claim_items WHERE claim_id = ? ORDER BY reservation_id', [$cid]), 'reservation_id');
                foreach ($ids as $rid) {
                    $r = getres($rid);
                    if (!$r) {
                        continue;
                    }
                    $due = money($r['downpayment'] - $r['paid']);
                    if ($r['status'] === 'Pending') {
                        if ($due > 0) {
                            pay_rec($rid, $due, $c['method'], $c['reference'], 'downpayment', $by, 'Confirmed by staff');
                        }
                        $pdo->prepare("UPDATE reservations SET status = 'Approved' WHERE id = ?")->execute([$rid]);
                    } elseif ($r['status'] === 'Checked-in') {
                        // Room service / outstanding balance paid online by a guest who is already staying
                        $take = min(money(balance_of($r)), money($c['amount']));
                        if ($take > 0) {
                            pay_rec($rid, $take, $c['method'], $c['reference'], 'balance', $by, 'Balance / room service paid online, confirmed by staff');
                        } else {
                            notify('payment', 'Payment but nothing owed', "₱" . number_format($c['amount'], 2) . " was reported for $rid but no balance is left. Check whether it needs a refund.", $rid);
                        }
                    } elseif ($r['status'] === 'Cancelled') {
                        // The guest cancelled (or it was released) while this payment was waiting. The money really arrived,
                        // so it is recorded and marked for refund instead of being lost.
                        record_late_payment($r, $due > 0 ? $due : money($c['amount']), $c['method'], $c['reference'], $by);
                    }
                }
                $pdo->prepare("UPDATE payment_claims SET status = 'confirmed', decided_by = ?, decided_at = NOW() WHERE id = ?")->execute([$by, $cid]);
                gnotify((int)$c['customer_id'], 'confirmed', 'Payment received', 'We received your payment of ₱' . number_format((float)$c['amount'], 2) . ' (ref ' . $c['reference'] . ') for ' . implode(', ', $ids) . '. Thank you! Your room number is shown in My bookings once the booking is confirmed.', $ids[0] ?? null);
                logit('Payment confirmed for ' . implode(',', $ids) . ' (ref ' . $c['reference'] . ')', $by);
                $g = $ids ? getres($ids[0]) : null;
                notify('confirmed', 'Booking confirmed', ($g ? $g['guest_name'] . ' · ' : '') . '₱' . number_format($c['amount'], 2) . ' payment verified (ref ' . $c['reference'] . ") by $by", $ids[0] ?? null);
            });
            out(['ok' => true]);

        case 'claim_reject':
            $cid = (int)($body['id'] ?? 0);
            $note = mb_substr(trim((string)($body['note'] ?? '')), 0, 200);
            $u = $pdo->prepare("UPDATE payment_claims SET status = 'rejected', note = ?, decided_by = ?, decided_at = NOW() WHERE id = ? AND status = 'pending'");
            $u->execute([$note !== '' ? $note : 'We could not find this payment. Please check the reference number and try again.', $by, $cid]);
            if (!$u->rowCount()) {
                throw new ApiError('This payment was already handled.');
            }
            logit("Payment #$cid rejected", $by);
            $cl = qa($pdo, 'SELECT customer_id, reference, amount FROM payment_claims WHERE id = ?', [$cid])[0] ?? null;
            if ($cl) {
                $first = qa($pdo, 'SELECT reservation_id FROM payment_claim_items WHERE claim_id = ? ORDER BY reservation_id LIMIT 1', [$cid])[0]['reservation_id'] ?? null;
                gnotify((int)$cl['customer_id'], 'payment', 'Payment not received', 'We could not verify your payment (ref ' . $cl['reference'] . '). ' . ($note !== '' ? $note : 'Please check the reference number and send it again.'), $first);
            }
            out(['ok' => true]);

        // ---------- Payment details shown to guests: QR image + account (Super Admin) ----------
        case 'set_payment':
            need_super();
            foreach (['pay_acct_name' => 'name', 'pay_acct_no' => 'number', 'pay_gcash_no' => 'gcash_no', 'pay_maya_no' => 'maya_no', 'pay_bank' => 'bank'] as $k => $f) {
                if (isset($body[$f])) {
                    $pdo->prepare('REPLACE INTO settings (k, v) VALUES (?, ?)')->execute([$k, mb_substr(trim((string)$body[$f]), 0, 100)]);
                }
            }
            $dir = dirname(__DIR__) . '/uploads';
            $labels = ['qrph' => 'QR Ph', 'maya' => 'Maya', 'gcash' => 'GCash'];
            // One QR image per method: QR Ph, Maya and GCash are saved and deleted separately
            foreach (PAY_METHODS as $m) {
                $dropOld = function () use ($dir, $m) {
                    $old = pay_qr_file($m);
                    if ($old) {
                        @unlink($dir . '/' . $old);
                    }
                };
                if (!empty($body['remove_qr_' . $m])) {
                    $dropOld();   // Delete QR: the uploaded file is removed and guests no longer see this QR
                    $pdo->prepare('REPLACE INTO settings (k, v) VALUES (?, ?)')->execute([pay_qr_key($m), 'none']);
                    logit('Payment QR deleted (' . $labels[$m] . ')', $by);
                }
                if (!empty($body['qr_data_' . $m])) {
                    if (!preg_match('#^data:image/[a-z+]+;base64,(.+)$#s', (string)$body['qr_data_' . $m], $mm)) {
                        throw new ApiError('Please choose an image file (PNG or JPG) for the ' . $labels[$m] . ' QR.');
                    }
                    $raw = base64_decode($mm[1], true);
                    if ($raw === false || strlen($raw) > 2 * 1024 * 1024) {
                        throw new ApiError('The ' . $labels[$m] . ' QR image must be 2 MB or smaller.');
                    }
                    $info = @getimagesizefromstring($raw);
                    $ext = $info ? [IMAGETYPE_PNG => 'png', IMAGETYPE_JPEG => 'jpg', IMAGETYPE_WEBP => 'webp'][$info[2]] ?? null : null;
                    if (!$ext) {
                        throw new ApiError('Please choose a PNG, JPG or WEBP image for the ' . $labels[$m] . ' QR.');
                    }
                    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
                        throw new ApiError('Cannot create the uploads folder. Create a folder named "uploads" inside bellavista and allow writing.', 500);
                    }
                    $name = 'payment_qr_' . $m . '_' . time() . '.' . $ext;
                    if (@file_put_contents($dir . '/' . $name, $raw) === false) {
                        throw new ApiError('Cannot save the image. Make sure the "uploads" folder is writable.', 500);
                    }
                    $dropOld();
                    $pdo->prepare('REPLACE INTO settings (k, v) VALUES (?, ?)')->execute([pay_qr_key($m), $name]);
                }
            }
            logit('Payment details updated', $by);
            out(['ok' => true]);

        // ---------- Housekeeping: staff change a room's status ----------
        case 'hk_set':
            $no = trim((string)($body['room_no'] ?? ''));
            $st = (string)($body['status'] ?? '');
            if (!in_array($st, HK_STATUSES, true)) {
                throw new ApiError('Choose a valid room status.');
            }
            if (!q1($pdo, 'SELECT COUNT(*) FROM rooms WHERE room_no = ?', [$no])) {
                throw new ApiError('Room not found.', 404);
            }
            // The guest's stay controls Occupied, for every role: it is set by check-in and cleared by check-out.
            $prev = hk_status($no);
            $inRoom = q1($pdo, "SELECT COUNT(*) FROM reservations WHERE room_no = ? AND status = 'Checked-in'", [$no]);
            if ($st === 'Occupied' && !$inRoom) {
                throw new ApiError('A room becomes Occupied when the front desk checks a guest in.');
            }
            if ($inRoom && $st !== 'Occupied') {
                throw new ApiError('A guest is checked in to this room. Check the guest out first (or move them to another room).');
            }
            if ($st === $prev && !($st === 'Under Maintenance' && $isHk)) {
                out(['ok' => true, 'moved' => [], 'needs_attention' => []]);   // nothing to change
            }
            $note = trim((string)($body['note'] ?? ''));
            if ($isHk && $st === 'Under Maintenance' && $note === '') {
                throw new ApiError('Please describe the problem so the front desk and maintenance know what to fix.');
            }
            hk_set($no, $st, $by, $note);
            logit("Housekeeping: room $no -> $st" . ($st === 'Under Maintenance' && $note !== '' ? ' (' . mb_substr($note, 0, 120) . ')' : ''), $by);
            $label = $no === 'Hall' ? 'the Event Hall' : "Room $no";
            if (!$isHk) {
                // the front desk made this change themselves: no alert needed
            } elseif ($st === 'Under Maintenance') {                 // front desk is told what is wrong
                notify('maint', 'Problem reported: ' . ucfirst($label), ($note !== '' ? $note : 'Set to Under Maintenance') . " · by $by");
            } elseif ($st === 'Ready for Check-in' && in_array($prev, ['Needs Cleaning', 'Under Maintenance'], true)) {   // front desk is told it can be sold
                notify('hk_ready', ucfirst($label) . ' is ready', ($prev === 'Under Maintenance' ? 'Problem fixed, back in service' : 'Cleaned, ready for check-in') . " · by $by");
            }
            $moved = $stuck = [];
            if ($st === 'Under Maintenance') {           // upcoming bookings in this room move to another free room of the same type
                $res = reassign_upcoming($no, $by);
                $moved = $res['moved'];
                $stuck = $res['stuck'];
            }
            out(['ok' => true, 'moved' => $moved, 'needs_attention' => $stuck]);

        // ---------- Edit the rate of a room type (Super Admin) ----------
        case 'unit_rate':
            need_super();
            $code = (string)($body['code'] ?? '');
            $u = units_all()[$code] ?? null;
            if (!$u) {
                throw new ApiError('Unknown room type.');
            }
            $rate = round((float)($body['rate'] ?? 0), 2);
            $extra = round((float)($body['extra_fee'] ?? 0), 2);
            if ($rate < 1 || $rate > 1000000) {
                throw new ApiError('Enter a rate between 1 and 1,000,000.');
            }
            if ($extra < 0 || $extra > 100000) {
                throw new ApiError('The extra-guest fee must be between 0 and 100,000.');
            }
            if ((int)$u['max_capacity'] <= (int)$u['base_capacity']) {
                $extra = (float)$u['extra_fee'];   // this room has no extra-guest fee, so leave it alone
            }
            $pdo->prepare('UPDATE units SET rate = ?, extra_fee = ? WHERE code = ?')->execute([$rate, $extra, $code]);
            logit("Rate for $code changed from " . number_format((float)$u['rate'], 2) . ' to ' . number_format($rate, 2), $by);
            out(['ok' => true]);

        // ---------- Room service menu and guest reviews (Super Admin) ----------
        case 'menu_add':
            need_super();
            $cat = trim((string)($body['category'] ?? ''));
            $nm = trim((string)($body['name'] ?? ''));
            $pr = (float)($body['price'] ?? 0);
            if ($cat === '' || $nm === '' || mb_strlen($cat) > 30 || mb_strlen($nm) > 80 || $pr <= 0 || $pr > 99999) {
                throw new ApiError('Enter a category, an item name and a price.');
            }
            [$ing, $alg] = menu_food_info($body);
            $pdo->prepare('INSERT INTO menu_items (category, name, price, ingredients, allergens) VALUES (?, ?, ?, ?, ?)')->execute([$cat, $nm, $pr, $ing, $alg]);
            logit("Menu: added $nm", $by);
            out(['ok' => true]);

        case 'menu_edit':
            need_super();
            $cat = trim((string)($body['category'] ?? ''));
            $nm = trim((string)($body['name'] ?? ''));
            $pr = (float)($body['price'] ?? 0);
            if ($cat === '' || $nm === '' || mb_strlen($cat) > 30 || mb_strlen($nm) > 80 || $pr <= 0 || $pr > 99999) {
                throw new ApiError('Enter a category, an item name and a price.');
            }
            [$ing, $alg] = menu_food_info($body);
            $pdo->prepare('UPDATE menu_items SET category = ?, name = ?, price = ?, ingredients = ?, allergens = ? WHERE id = ?')->execute([$cat, $nm, $pr, $ing, $alg, (int)($body['id'] ?? 0)]);
            logit("Menu: updated $nm (" . number_format($pr, 2) . ')', $by);
            out(['ok' => true]);

        case 'menu_toggle':
            need_super();
            $pdo->prepare('UPDATE menu_items SET available = 1 - available WHERE id = ?')->execute([(int)($body['id'] ?? 0)]);
            out(['ok' => true]);

        case 'menu_del':
            need_super();
            $pdo->prepare('DELETE FROM menu_items WHERE id = ?')->execute([(int)($body['id'] ?? 0)]);
            logit('Menu: removed item #' . (int)($body['id'] ?? 0), $by);
            out(['ok' => true]);


        // ---------- Room details shown on the website: tagline, description, features, photos (Super Admin) ----------
        case 'unit_info_save':
            need_super();
            $code = (string)($body['code'] ?? '');
            if (!isset(units_all()[$code])) {
                throw new ApiError('Unknown room type.', 404);
            }
            $tag = mb_substr(trim((string)($body['tagline'] ?? '')), 0, 120);
            $desc = mb_substr(trim((string)($body['description'] ?? '')), 0, 1500);
            $am = [];
            foreach (preg_split('/\R/', (string)($body['amenities'] ?? '')) as $line) {
                $line = mb_substr(trim($line), 0, 80);
                if ($line !== '') $am[] = $line;
            }
            $am = array_slice($am, 0, 20);

            $cur = [];
            foreach (unit_info_rows() as $u) {
                if ($u['code'] === $code) $cur = $u['photos'];
            }
            $order = is_array($body['photos'] ?? null) ? $body['photos'] : [];
            $news = is_array($body['new_photos'] ?? null) ? $body['new_photos'] : [];
            if (count($order) > ROOM_PHOTO_MAX) {
                throw new ApiError('A room can have up to ' . ROOM_PHOTO_MAX . ' photos.');
            }
            $root = dirname(__DIR__);
            $dir = $root . '/uploads/rooms';
            $final = [];
            $written = [];
            $undo = function () use (&$written) {
                foreach ($written as $w) @unlink($w);
            };
            foreach ($order as $tok) {
                $tok = (string)$tok;
                if (preg_match('/^new:(\d+)$/', $tok, $m)) {
                    $raw = null;
                    if (isset($news[(int)$m[1]]) && preg_match('#^data:image/[a-z+]+;base64,(.+)$#s', (string)$news[(int)$m[1]], $mm)) {
                        $raw = base64_decode($mm[1], true);
                    }
                    $info = $raw !== false && $raw !== null ? @getimagesizefromstring($raw) : false;
                    $ext = $info ? [IMAGETYPE_PNG => 'png', IMAGETYPE_JPEG => 'jpg', IMAGETYPE_WEBP => 'webp'][$info[2]] ?? null : null;
                    if (!$ext) {
                        $undo();
                        throw new ApiError('Please choose PNG, JPG or WEBP pictures.');
                    }
                    if (strlen($raw) > 3 * 1024 * 1024) {
                        $undo();
                        throw new ApiError('Each photo must be 3 MB or smaller.');
                    }
                    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
                        $undo();
                        throw new ApiError('Cannot create the uploads/rooms folder. Make sure the "uploads" folder is writable.', 500);
                    }
                    $name = 'room_' . preg_replace('/[^a-z0-9]/i', '', $code) . '_' . time() . '_' . bin2hex(random_bytes(3)) . '.' . $ext;
                    if (@file_put_contents($dir . '/' . $name, $raw) === false) {
                        $undo();
                        throw new ApiError('Cannot save the photo. Make sure the "uploads" folder is writable.', 500);
                    }
                    $written[] = $dir . '/' . $name;
                    $final[] = 'uploads/rooms/' . $name;
                } elseif (in_array($tok, $cur, true) && !in_array($tok, $final, true)) {
                    $final[] = $tok;     // only photos this room already has can be kept
                }
            }
            if (count($final) < 1) {
                $undo();
                throw new ApiError('Keep at least one photo for this room.');
            }
            foreach ($cur as $old) {      // photos taken off the list are deleted (only files staff uploaded; the shipped images/ stay)
                if (!in_array($old, $final, true) && preg_match('#^uploads/rooms/[A-Za-z0-9_.-]+$#', $old)) {
                    @unlink($root . '/' . $old);
                }
            }
            $pdo->prepare('REPLACE INTO unit_info (unit, tagline, description, amenities, photos) VALUES (?, ?, ?, ?, ?)')
                ->execute([$code, $tag, $desc, json_encode($am, JSON_UNESCAPED_UNICODE), json_encode($final)]);
            logit('Room details updated: ' . $code, $by);
            out(['ok' => true]);

        default:
            throw new ApiError('Unknown action.', 400);
    }


/* =====================================================
   5. ERROR HANDLING
   ===================================================== */

} catch (ApiError $e) {
    out(['error' => $e->getMessage()], $e->status);   // a message that is safe to show the staff member

} catch (PDOException $e) {
    error_log('[bellavista-admin] ' . $e->getMessage());
    out(['error' => 'Database error. Check that sql/bellavista.sql was imported and includes/db_config.php is correct.'], 500);

} catch (Throwable $e) {
    error_log('[bellavista-admin] ' . $e->getMessage());
    out(['error' => 'Unexpected server error.'], 500);
}
