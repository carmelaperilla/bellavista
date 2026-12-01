<?php
/**
 * core.php - the business rules, shared by the guest website API (api/) and the admin portal (admin/).
 * Pricing, capacity, room numbers, availability, payments and the cancellation policy live HERE, once,
 * so the website and the portal can never disagree. Nothing in this file prints output.
 *
 * Callers must create the PDO connection first:  $pdo = bv_pdo();   (functions below use the global $pdo)
 */
require_once __DIR__ . '/db_config.php';

date_default_timezone_set('Asia/Manila');

/** An error that is safe to show to the person using the site or the portal. */
class ApiError extends Exception
{
    public int $status;
    public function __construct(string $message, int $status = 422)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

// ---- Business settings ----
// Additional-guest fee (3rd guest in a Standard room, guests over 30 in the Event Hall).
// false = charged once per reservation (formula in the project document: base rate x nights + additional person fees).
// true  = charged for every night. If you change this, nothing else needs editing.
const EXTRA_FEE_PER_NIGHT = false;
const MAX_ROOMS_PER_BOOKING = 10;   // most rooms one booking can hold (booking form, staff walk-in, Smart Booking). 30 guests need 6+ rooms.

// Event Hall rules (project specification): P15,000 per night (booked with check-in / check-out like a room), no hourly charges.
const HALL_HOURS = 14;
const HALL_MAX_EXT = 0;
const HALL_FIRST_START = 8;     // first start: 8:00 AM
const HALL_LATEST_END = 22;     // must end by 10:00 PM
/** Valid IDs a walk-in guest can show at the front desk (only the type is recorded, never the ID number). */
const ID_TYPES = ['Philippine Passport', "Driver's License", 'UMID', 'PhilSys National ID', 'SSS ID', 'PRC ID', 'Postal ID', "Voter's ID", 'PhilHealth ID', 'TIN ID', 'Senior Citizen ID', 'PWD ID', 'Student ID', 'Other'];
const ROOM_PHOTO_MAX = 8;          // most photos one room type can have
const EVENT_TYPES = ['Wedding', 'Birthday party', 'Debut (18th birthday)', 'Christening / Baptism', 'Anniversary', 'Family reunion', 'Corporate meeting', 'Seminar / Workshop', 'Team building', 'Other'];

// Timing rules (all in one place)
// Refundable security deposit (v22). Amounts are settings (Manage > Settings); these are the defaults.
const DEPOSIT_ROOM_DEFAULT = 1000;   // per guest room, per booking
const DEPOSIT_HALL_DEFAULT = 5000;   // for the Event Hall
const PW_MIN = 8;                  // minimum password length for guests and staff
const HOLD_HOURS = 24;             // an unpaid ONLINE booking is released after this many hours
const WALKIN_HOLD_HOURS = 72;      // a desk booking made without a downpayment is released after this many hours
const CLAIM_HOURS = 48;            // a payment the guest reported but staff never verified expires after this many hours
const NOSHOW_AFTER_HOURS = 36;     // an Approved booking whose guest never arrived becomes a No-show this long after midnight of the check-in date
const RESCHEDULE_MIN_DAYS = 3;     // guests can change their dates until this many days before check-in (staff: any time)
const MAINT_EVERY_SECONDS = 60;    // the housekeeping job below runs at most once a minute, not on every request
const CHECKOUT_HOUR = 12;          // check-out time: 12:00 NN (rooms and Event Hall)
const CHECKOUT_REMIND_MIN = 30;    // guests get a bell notification this many minutes before check-out
const GNOTIF_KEEP_DAYS = 30;       // guest notifications older than this are deleted (keeps the table small)
const LOGIN_MAX_FAILS = 5;         // failed logins per account (and window) before a lock-out
const LOGIN_WINDOW_SEC = 30;       // failed logins are counted, and the lock-out lasts, this many seconds
const IP_MAX_FAILS = 25;           // failed logins per IP address in the same window
const DEFAULT_STAFF_PASSWORDS = ['Admin@123', 'Reception@123', 'Housekeeping@123'];
const PAID_SQL = "COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.reservation_id = r.id), 0)";   // net paid amount, for queries that alias reservations as r

// Room service: what guests can request. Only guests who are checked in can order.
const RS_STATUSES = ['Checked-in'];
const RS_KINDS = [
    'food'        => ['label' => 'Food & drinks',          'desc' => 'Order from our menu. We bring it to your room.'],
    'cleaning'    => ['label' => 'Room cleaning',          'desc' => 'Housekeeping cleans and tidies your room.'],
    'linens'      => ['label' => 'Fresh towels & linens',  'desc' => 'Clean towels and bed linens delivered.'],
    'toiletries'  => ['label' => 'Extra toiletries',       'desc' => 'Soap, shampoo, toothbrush and more.'],
    'pillows'     => ['label' => 'Extra pillow / blanket', 'desc' => 'Extra bedding for your stay.'],
    'maintenance' => ['label' => 'Repair / maintenance',   'desc' => 'Something not working? We will fix it.'],
];

/* ---------- connection ---------- */

function bv_pdo(): PDO
{
    $pdo = new PDO(
        'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4',
        DB_USER,
        DB_PASS,
        [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]
    );
    $pdo->exec("SET time_zone = '+08:00'");   // so NOW() matches Philippine time
    $GLOBALS['pdo'] = $pdo;                   // the helper functions below use the global connection
    migrate_v11($pdo);
    migrate_v19($pdo);
    migrate_v24_12($pdo);
    migrate_v22($pdo);
    migrate_v23_deposits($pdo);
    migrate_v24($pdo);
    migrate_v25($pdo);
    migrate_v27($pdo);
    migrate_v30($pdo);
    maintenance($pdo);
    return $pdo;
}


/**
 * One-time upgrade to v11, applied automatically on the first request after the new files are copied over an existing database
 * (so forgetting to import sql/upgrade.sql cannot break the site): gemstone room names and the two chat tables.
 * Safe to repeat; a fresh install from bellavista.sql already has everything, so it only records that it is done.
 */
function migrate_v11(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v11'")->fetchColumn()) {
            return;
        }
        $map = ['Room A' => 'Amethyst', 'Room B' => 'Emerald', 'Room C' => 'Sapphire', 'FR1' => 'Diamond', 'FR2' => 'Ruby', 'FR3' => 'Opal'];   // gemstone names are kept; the spec codes are shown beside them
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
        foreach ($map as $old => $new) {
            foreach (['units' => 'code', 'rooms' => 'unit', 'reservations' => 'unit'] as $t => $col) {
                $pdo->prepare("UPDATE $t SET $col = ? WHERE $col = ?")->execute([$new, $old]);
            }
        }
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
        $pdo->exec("CREATE TABLE IF NOT EXISTS chat_threads(
            id INT AUTO_INCREMENT PRIMARY KEY, token CHAR(32) NOT NULL UNIQUE, customer_id INT NULL,
            guest_name VARCHAR(100) NOT NULL DEFAULT 'Website visitor', guest_email VARCHAR(150) NULL,
            mode ENUM('bot','staff') NOT NULL DEFAULT 'bot', status ENUM('open','closed') NOT NULL DEFAULT 'open',
            unread_staff INT NOT NULL DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, last_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX(customer_id), INDEX(status, last_at))");
        $pdo->exec("CREATE TABLE IF NOT EXISTS chat_messages(
            id INT AUTO_INCREMENT PRIMARY KEY, thread_id INT NOT NULL, sender ENUM('guest','bot','staff') NOT NULL,
            staff_name VARCHAR(60) NULL, body VARCHAR(1500) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX(thread_id, id), FOREIGN KEY(thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE)");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v11','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v11 upgrade failed: ' . $e->getMessage());   // the site keeps working; import sql/upgrade.sql by hand
    }
}

/**
 * One-time upgrade to v19 (project specification limits), applied automatically on the first request after the files are copied
 * over an existing database: Event Hall max 40 guests, Family Rooms max 5 guests with no extra-person fee, no hourly hall charge.
 * Safe to repeat; a fresh install from bellavista.sql already has these values.
 */
function migrate_v19(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v19'")->fetchColumn()) {
            return;
        }
        $pdo->exec("UPDATE units SET max_capacity = 40 WHERE code = 'Event Hall'");
        $pdo->exec("UPDATE units SET max_capacity = 5, extra_fee = 0 WHERE type = 'fam'");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('hall_ext_rate','0')");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v19','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v19 upgrade failed: ' . $e->getMessage());   // the site keeps working; import sql/upgrade.sql by hand
    }
}

/**
 * v24.12: make the guest limits of an existing database match the rate table (applied once, automatically).
 * Standard Rooms 2 included / max 3 (the 3rd guest pays the extra-person fee), Family Rooms 5 included / max 5 (no fee),
 * Event Hall 30 included / max 40 (+extra fee per guest over 30). Only capacities (and the Family fee) are set here;
 * the peso rates and the Standard / Hall extra fees stay whatever the Super Admin chose in Manage > Room rates.
 */
function migrate_v24_12(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v24_12'")->fetchColumn()) {
            return;
        }
        $pdo->exec("UPDATE units SET base_capacity = 2, max_capacity = 3 WHERE type = 'std'");
        $pdo->exec("UPDATE units SET base_capacity = 5, max_capacity = 5, extra_fee = 0 WHERE type = 'fam'");
        $pdo->exec("UPDATE units SET base_capacity = 30, max_capacity = 40 WHERE type = 'hall'");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v24_12','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v24.12 upgrade failed: ' . $e->getMessage());
    }
}

/**
 * One-time upgrade to v22, applied automatically on the first request after the files are copied over an existing database:
 * separate first / middle / last name for guests, and the refundable security deposit columns on reservations.
 * Safe to repeat; a fresh install from bellavista.sql already has everything, so it only records that it is done.
 */
function migrate_v22(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v22'")->fetchColumn()) {
            return;
        }
        $has = function (string $table, string $col) use ($pdo): bool {
            $s = $pdo->prepare('SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?');
            $s->execute([$table, $col]);
            return (int)$s->fetchColumn() > 0;
        };
        foreach (['first_name' => 'VARCHAR(60) NULL', 'middle_name' => 'VARCHAR(60) NULL', 'last_name' => 'VARCHAR(60) NULL'] as $c => $def) {
            if (!$has('customers', $c)) {
                $pdo->exec("ALTER TABLE customers ADD COLUMN $c $def");
            }
        }
        $cols = ['deposit_amount' => "DECIMAL(10,2) NOT NULL DEFAULT 0",
                 'deposit_status' => "ENUM('None','Held','Refunded','Partly refunded','Forfeited') NOT NULL DEFAULT 'None'",
                 'deposit_deducted' => "DECIMAL(10,2) NOT NULL DEFAULT 0",
                 'deposit_note' => "VARCHAR(255) NULL"];
        foreach ($cols as $c => $def) {
            if (!$has('reservations', $c)) {
                $pdo->exec("ALTER TABLE reservations ADD COLUMN $c $def");
            }
        }
        $pdo->exec("INSERT IGNORE INTO settings(k,v) VALUES('deposit_room','" . DEPOSIT_ROOM_DEFAULT . "'),('deposit_hall','" . DEPOSIT_HALL_DEFAULT . "')");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v22','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v22 upgrade failed: ' . $e->getMessage());   // the site keeps working; import sql/upgrade.sql by hand
    }
}

/**
 * v23: the security-deposit record (deposit_log). Created automatically; deposits that were already collected or settled
 * before this version are copied in once so the history is complete. Safe to repeat.
 */
function migrate_v23_deposits(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v23_dep'")->fetchColumn()) {
            return;
        }
        $pdo->exec("CREATE TABLE IF NOT EXISTS deposit_log(
            id INT AUTO_INCREMENT PRIMARY KEY, reservation_id VARCHAR(30) NOT NULL,
            kind ENUM('collected','returned','kept') NOT NULL, amount DECIMAL(10,2) NOT NULL,
            method VARCHAR(30) NULL, note VARCHAR(255) NULL, staff VARCHAR(50) NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX(reservation_id), INDEX(created_at))");
        if (!(int)$pdo->query('SELECT COUNT(*) FROM deposit_log')->fetchColumn()) {
            $pdo->exec("INSERT INTO deposit_log(reservation_id,kind,amount,method,note,staff)
                        SELECT id,'collected',deposit_amount,'Cash at desk','Recorded before v23',NULL FROM reservations WHERE deposit_status <> 'None'");
            $pdo->exec("INSERT INTO deposit_log(reservation_id,kind,amount,method,note,staff)
                        SELECT id,'returned',deposit_amount - deposit_deducted,'Cash at desk','Recorded before v23',NULL FROM reservations
                         WHERE deposit_status IN ('Refunded','Partly refunded') AND deposit_amount - deposit_deducted > 0");
            $pdo->exec("INSERT INTO deposit_log(reservation_id,kind,amount,method,note,staff)
                        SELECT id,'kept',deposit_deducted,NULL,deposit_note,NULL FROM reservations
                         WHERE deposit_status IN ('Partly refunded','Forfeited') AND deposit_deducted > 0");
        }
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v23_dep','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v23 deposit upgrade failed: ' . $e->getMessage());
    }
}

/**
 * v24: guests can pay the security deposit online (deposit_claims, verified by staff like any payment).
 * Created automatically; sql/upgrade.sql does the same.
 */
function migrate_v24(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v24'")->fetchColumn()) {
            return;
        }
        $has = function (string $table, string $col) use ($pdo): bool {
            $s = $pdo->prepare('SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?');
            $s->execute([$table, $col]);
            return (int)$s->fetchColumn() > 0;
        };
        $pdo->exec("CREATE TABLE IF NOT EXISTS deposit_claims(
            id INT AUTO_INCREMENT PRIMARY KEY, reservation_id VARCHAR(30) NOT NULL, customer_id INT NOT NULL,
            amount DECIMAL(10,2) NOT NULL, method VARCHAR(30) NOT NULL, reference VARCHAR(60) NOT NULL, ref_key VARCHAR(60) NOT NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'pending', note VARCHAR(255) NULL, decided_by VARCHAR(50) NULL, decided_at DATETIME NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX(status), INDEX(reservation_id), INDEX(ref_key))");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v24','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v24 upgrade failed: ' . $e->getMessage());
    }
}

/**
 * v25: one security-deposit payment can cover every room of a booking. The deposit_claims rows of one payment share a
 * `batch` code, so staff verify (and the guest sees) a single payment. Created automatically; sql/upgrade.sql does the same.
 */
function migrate_v25(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v25'")->fetchColumn()) {
            return;
        }
        $s = $pdo->prepare("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'deposit_claims' AND COLUMN_NAME = 'batch'");
        $s->execute();
        if (!(int)$s->fetchColumn()) {
            $pdo->exec('ALTER TABLE deposit_claims ADD COLUMN batch VARCHAR(40) NULL, ADD INDEX(batch)');
        }
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v25','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v25 upgrade failed: ' . $e->getMessage());
    }
}

/**
 * v27: ingredients and allergens for every menu item, so guests with food allergies can check a dish before ordering.
 * Created automatically; sql/upgrade.sql does the same. The sample dishes get their details only while the fields are empty.
 */
function migrate_v27(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v27'")->fetchColumn()) {
            return;
        }
        foreach (['ingredients' => 'VARCHAR(400) NULL', 'allergens' => 'VARCHAR(200) NULL'] as $c => $def) {
            $s = $pdo->prepare("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menu_items' AND COLUMN_NAME = ?");
            $s->execute([$c]);
            if (!(int)$s->fetchColumn()) {
                $pdo->exec("ALTER TABLE menu_items ADD COLUMN $c $def");
            }
        }
        $u = $pdo->prepare('UPDATE menu_items SET ingredients = ?, allergens = ? WHERE name = ? AND ingredients IS NULL');
        foreach ([
        ['Tapsilog (beef tapa, garlic rice, egg)', 'Beef tapa (beef, soy sauce, garlic, calamansi, sugar), garlic rice, fried egg, cooking oil', 'Soy, egg'],
        ['Longsilog (longganisa, garlic rice, egg)', 'Pork longganisa (pork, garlic, sugar, vinegar, spices), garlic rice, fried egg, cooking oil', 'Egg. May contain soy'],
        ['Pancakes with maple syrup', 'Wheat flour, milk, egg, butter, sugar, baking powder, maple syrup', 'Wheat (gluten), milk, egg'],
        ['Chicken Adobo with rice', 'Chicken, soy sauce, vinegar, garlic, black peppercorns, bay leaf, cooking oil, steamed rice', 'Soy, wheat (in soy sauce)'],
        ['Sinigang na Baboy with rice', 'Pork, tamarind, tomato, onion, radish, string beans, taro, water spinach, fish sauce, steamed rice', 'Fish (fish sauce)'],
        ['Pancit Canton', 'Wheat noodles, chicken, pork, shrimp, cabbage, carrot, snow peas, soy sauce, oyster sauce, garlic, onion', 'Wheat (gluten), soy, shellfish (shrimp, oyster sauce). Noodles may contain egg'],
        ['Club sandwich with fries', 'Toasted white bread, chicken, bacon, fried egg, lettuce, tomato, cheese, mayonnaise, potato fries', 'Wheat (gluten), egg, milk, soy'],
        ['French fries', 'Potatoes, cooking oil, salt', 'None known. Fried in shared oil'],
        ['Fresh fruit platter', 'Seasonal fruits: watermelon, pineapple, papaya, mango, banana', 'None known'],
        ['Halo-halo', 'Shaved ice, evaporated milk, sweetened beans, saba banana, nata de coco, macapuno, leche flan, ube halaya, ice cream', 'Milk, egg'],
        ['Brewed coffee', 'Brewed coffee. Sugar and milk on request', 'Milk (only if added)'],
        ['Iced tea', 'Black tea, sugar, lemon, ice', 'None known'],
        ['Fresh mango shake', 'Ripe mango, milk, sugar, ice', 'Milk'],
        ['Bottled water', 'Purified drinking water', 'None']
        ] as [$n, $i, $a]) {
            $u->execute([$i, $a, $n]);
        }
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v27','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v27 upgrade failed: ' . $e->getMessage());
    }
}

/**
 * v30: guest notifications (the bell on the guest website). Created automatically on the first request;
 * sql/upgrade.sql does the same by hand. Safe to repeat.
 */
function migrate_v30(PDO $pdo): void
{
    try {
        if ($pdo->query("SELECT 1 FROM settings WHERE k='schema_v30'")->fetchColumn()) {
            return;
        }
        $pdo->exec("CREATE TABLE IF NOT EXISTS guest_notifications(
            id INT AUTO_INCREMENT PRIMARY KEY,
            customer_id INT NOT NULL,
            reservation_id VARCHAR(16) NULL,
            kind VARCHAR(20) NOT NULL,
            title VARCHAR(120) NOT NULL,
            body VARCHAR(400) NOT NULL,
            dedupe VARCHAR(60) NULL,
            is_read TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_dedupe(customer_id, dedupe),
            INDEX(customer_id, is_read, id),
            INDEX(created_at),
            FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
        )");
        $pdo->exec("REPLACE INTO settings(k,v) VALUES('schema_v30','1')");
    } catch (Throwable $e) {
        error_log('[bellavista] v30 upgrade failed: ' . $e->getMessage());
    }
}

/* ---------- guest notifications (the bell on the guest website) ---------- */

/**
 * Save a notification for one guest. $dedupe makes it idempotent: the same dedupe key for the same guest is stored only once
 * (used by the check-out reminder). Never lets a notification problem break a booking or payment.
 */
function gnotify(?int $customerId, string $kind, string $title, string $body, ?string $rid = null, ?string $dedupe = null): void
{
    global $pdo;
    if (!$customerId) {
        return;
    }
    try {
        $pdo->prepare('INSERT IGNORE INTO guest_notifications(customer_id,reservation_id,kind,title,body,dedupe) VALUES(?,?,?,?,?,?)')
            ->execute([$customerId, $rid, $kind, mb_substr($title, 0, 120), mb_substr($body, 0, 400), $dedupe]);
    } catch (Throwable $e) {
        error_log('[bellavista] gnotify failed: ' . $e->getMessage());
    }
}

/** Same as gnotify(), looked up from a reservation id (does nothing for walk-in guests who have no website account). */
function gnotify_res(string $rid, string $kind, string $title, string $body, ?string $dedupe = null): void
{
    global $pdo;
    try {
        $s = $pdo->prepare('SELECT customer_id FROM reservations WHERE id=?');
        $s->execute([$rid]);
        gnotify(($c = $s->fetchColumn()) ? (int)$c : null, $kind, $title, $body, $rid, $dedupe);
    } catch (Throwable $e) {
        error_log('[bellavista] gnotify_res failed: ' . $e->getMessage());
    }
}

/**
 * The check-out reminder. For every checked-in booking of this guest whose check-out (12:00 NN on the check-out date) is
 * CHECKOUT_REMIND_MIN minutes away or less, one notification is created (only once per booking, thanks to the dedupe key).
 * It runs whenever the guest's page asks for notifications, so it does not depend on anything else running.
 */
function guest_checkout_reminders(int $customerId): void
{
    global $pdo;
    try {
        $s = $pdo->prepare("SELECT r.id, r.unit, r.room_no, r.check_out, r.total, " . PAID_SQL . " AS paid,
                                   TIMESTAMPDIFF(MINUTE, NOW(), r.check_out + INTERVAL " . CHECKOUT_HOUR . " HOUR) AS mins
                              FROM reservations r
                             WHERE r.customer_id = ? AND r.status = 'Checked-in'
                               AND NOW() >= r.check_out + INTERVAL " . CHECKOUT_HOUR . " HOUR - INTERVAL " . CHECKOUT_REMIND_MIN . " MINUTE
                               AND NOW() <  r.check_out + INTERVAL " . CHECKOUT_HOUR . " HOUR");
        $s->execute([$customerId]);
        foreach ($s->fetchAll() as $r) {
            $left = max(1, (int)$r['mins']);
            $where = $r['unit'] === 'Event Hall' ? 'the Event Hall' : ($r['room_no'] ? 'Room ' . $r['room_no'] : unit_name((string)$r['unit']));
            $body = "Check-out for $where is at " . date('g:i A', strtotime(sprintf('%02d:00', CHECKOUT_HOUR))) . " today (in about $left minute" . ($left === 1 ? '' : 's') . '). Please get your things ready and return the room key to the front desk.';
            $owed = max(0.0, balance_of($r));
            if ($owed > 0.009) {
                $body .= ' You still have ₱' . number_format($owed, 2) . ' to pay (room service): you can pay online in My bookings or at the front desk.';
            }
            gnotify($customerId, 'checkout', 'Check-out in ' . $left . ' minute' . ($left === 1 ? '' : 's'), $body, $r['id'], 'co30:' . $r['id']);
        }
    } catch (Throwable $e) {
        error_log('[bellavista] checkout reminder failed: ' . $e->getMessage());
    }
}

/** Write one line of the deposit record. */
function deposit_log_add(string $rid, string $kind, float $amount, ?string $method, ?string $note, ?string $by): void
{
    global $pdo;
    if ($amount <= 0.009) {
        return;
    }
    $pdo->prepare('INSERT INTO deposit_log(reservation_id,kind,amount,method,note,staff) VALUES(?,?,?,?,?,?)')
        ->execute([$rid, $kind, round($amount, 2), $method, $note !== null && $note !== '' ? mb_substr($note, 0, 255) : null, $by]);
}

/* ---------- scheduled housekeeping (runs at most once a minute) ---------- */

/**
 * Releases unpaid bookings, expires stale payment reports, turns missed arrivals into No-shows and removes old rows.
 * It used to run (together with three CREATE TABLE statements) on every single request. Now one request a minute
 * wins the right to run it (an atomic UPDATE on settings.maint_at); all other requests skip it. Tables are created
 * only by sql/bellavista.sql. Every change it makes is written to the activity log and shown as a notification.
 */
function maintenance(PDO $pdo): void
{
    try {
        $now = time();
        $pdo->exec("INSERT IGNORE INTO settings(k,v) VALUES('maint_at','0')");
        $c = $pdo->prepare("UPDATE settings SET v=? WHERE k='maint_at' AND CAST(v AS UNSIGNED) <= ?");
        $c->execute([(string)$now, $now - MAINT_EVERY_SECONDS]);
        if ($c->rowCount() !== 1) {
            return;
        }
        expire_claims($pdo);
        release_unpaid($pdo);
        auto_no_show($pdo);
        $pdo->exec('DELETE FROM notifications WHERE created_at < (NOW() - INTERVAL 30 DAY)');
        $pdo->exec('DELETE FROM guest_notifications WHERE created_at < (NOW() - INTERVAL ' . GNOTIF_KEEP_DAYS . ' DAY)');
        require_once __DIR__ . '/chat.php';
        chat_purge($pdo);   // old chats expire so the chat tables stay small
        $pdo->exec('DELETE FROM login_attempts WHERE created_at < (NOW() - INTERVAL 1 DAY)');
    } catch (Throwable $e) {
        error_log('[bellavista] maintenance failed: ' . $e->getMessage());
    }
}

/** Payment reports that staff never verified stop holding the booking after CLAIM_HOURS. */
function expire_claims(PDO $pdo): void
{
    $rows = $pdo->query("SELECT c.id, c.reference, c.amount, u.name FROM payment_claims c JOIN customers u ON u.id = c.customer_id
                          WHERE c.status='pending' AND c.created_at < (NOW() - INTERVAL " . CLAIM_HOURS . " HOUR)")->fetchAll();
    foreach ($rows as $c) {
        $pdo->prepare("UPDATE payment_claims SET status='expired', decided_at=NOW(), decided_by='system',
                       note='This payment could not be verified in time. If you really paid, please contact the hotel with your reference number.' WHERE id=? AND status='pending'")
            ->execute([$c['id']]);
        logit("Payment report #{$c['id']} (ref {$c['reference']}) expired unverified", 'system');
        notify('payment', 'Payment report expired', "{$c['name']}'s report of ₱" . number_format((float)$c['amount'], 2) . " (ref {$c['reference']}) was never verified, so it expired.");
    }
}

/** Pending bookings with no downpayment and no payment waiting for review are released (online: HOLD_HOURS, desk: WALKIN_HOLD_HOURS). */
function release_unpaid(PDO $pdo): void
{
    $rows = $pdo->query("SELECT r.id, r.guest_name, r.unit, r.room_no, r.check_in, r.check_out FROM reservations r
                          WHERE r.status='Pending' AND " . PAID_SQL . " <= 0
                            AND ((r.source='online' AND r.created_at < (NOW() - INTERVAL " . HOLD_HOURS . " HOUR))
                              OR (r.source='walk-in' AND r.created_at < (NOW() - INTERVAL " . WALKIN_HOLD_HOURS . " HOUR)))
                            AND NOT EXISTS (SELECT 1 FROM payment_claim_items i JOIN payment_claims c ON c.id = i.claim_id
                                             WHERE i.reservation_id = r.id AND c.status='pending')")->fetchAll();
    foreach ($rows as $r) {
        $u = $pdo->prepare("UPDATE reservations SET status='Cancelled', cancelled_at=NOW(), cancel_reason='Downpayment not received in time',
                            refund_status='None', refundable=NULL WHERE id=? AND status='Pending'");
        $u->execute([$r['id']]);
        if ($u->rowCount()) {
            logit("{$r['id']} released: downpayment not received in time", 'system');
            notify('cancel', 'Unpaid booking released', "{$r['guest_name']} · " . room_label($r) . ' · ' . date('M j', strtotime($r['check_in'])) . ' → ' . date('M j', strtotime($r['check_out'])) . ' · no downpayment', $r['id']);
        }
    }
}

/** Approved bookings whose guest never arrived. The downpayment is kept (non-refundable) and the room is freed. */
function auto_no_show(PDO $pdo): void
{
    $rows = $pdo->query("SELECT r.id FROM reservations r WHERE r.status='Approved' AND (r.check_in + INTERVAL " . NOSHOW_AFTER_HOURS . " HOUR) <= NOW()")->fetchAll();
    foreach ($rows as $r) {
        mark_no_show($r['id'], 'system');
    }
}

/** Mark an Approved booking as a No-show (the downpayment, if any, is kept). */
function mark_no_show(string $rid, ?string $by): void
{
    global $pdo;
    $r = getres($rid);
    if (!$r || $r['status'] !== 'Approved') {
        throw new ApiError('Only approved bookings can be marked as a no-show.');
    }
    $rs = (float)$r['paid'] > 0 ? 'Non-refundable' : 'None';
    $pdo->prepare("UPDATE reservations SET status='No-show', refund_status=?, refundable=0, cancelled_at=NOW(), cancel_reason='Guest did not arrive' WHERE id=? AND status='Approved'")
        ->execute([$rs, $rid]);
    logit("$rid -> No-show", $by ?? 'system');
    notify('cancel', 'No-show', "{$r['guest_name']} · " . room_label($r) . ' · ' . date('M j', strtotime($r['check_in'])) . ($rs === 'Non-refundable' ? ' · downpayment kept' : '') . ((float)$r['deposit_amount'] > 0 && $r['deposit_status'] === 'Held' ? ' · security deposit must be returned' : ''), $rid);
}

/* ---------- sign-in protection (stored in the database, so deleting the cookie does not reset it) ---------- */

function client_ip(): string
{
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? 'cli'), 0, 45);   // never trust X-Forwarded-For here
}

function rate_count(string $scope, string $by, string $value, int $minutes, int $seconds = 0): int
{
    global $pdo;
    $col = $by === 'ip' ? 'ip' : 'ident';
    $s = $pdo->prepare("SELECT COUNT(*) FROM login_attempts WHERE scope=? AND $col=? AND created_at > (NOW() - INTERVAL " . ($seconds > 0 ? $seconds . ' SECOND' : (int)$minutes . ' MINUTE') . ')');
    $s->execute([$scope, mb_substr(strtolower(trim($value)), 0, 100)]);
    return (int)$s->fetchColumn();
}

function rate_add(string $scope, string $ident): void
{
    global $pdo;
    $pdo->prepare('INSERT INTO login_attempts(scope,ident,ip) VALUES(?,?,?)')->execute([$scope, mb_substr(strtolower(trim($ident)), 0, 100), client_ip()]);
}

/** True while this account (or this IP address) has too many recent failed logins. */
function login_blocked(string $scope, string $ident): bool
{
    return rate_count($scope, 'ident', $ident, 0, LOGIN_WINDOW_SEC) >= LOGIN_MAX_FAILS
        || rate_count($scope, 'ip', client_ip(), 0, LOGIN_WINDOW_SEC) >= IP_MAX_FAILS;
}

function login_fail(string $scope, string $ident): void
{
    rate_add($scope, $ident);
}

function login_ok(string $scope, string $ident): void
{
    global $pdo;
    $pdo->prepare('DELETE FROM login_attempts WHERE scope=? AND ident=?')->execute([$scope, mb_substr(strtolower(trim($ident)), 0, 100)]);
}

/* ---------- staff notifications ---------- */

/** Save a notification that pops up in the admin portal. Never lets a notification problem break a booking or payment. */
function notify(string $kind, string $title, string $body, ?string $rid = null): void
{
    global $pdo;
    try {
        $pdo->prepare('INSERT INTO notifications(kind,title,body,reservation_id) VALUES(?,?,?,?)')
            ->execute([$kind, mb_substr($title, 0, 120), mb_substr($body, 0, 255), $rid]);
    } catch (Throwable $e) {
        error_log('[bellavista] notify failed: ' . $e->getMessage());
    }
}

/** Display name of a room type: "Amethyst (Room A)", "Diamond (FR1)"; other names unchanged. */
function unit_name(string $u): string
{
    static $c = ['Amethyst' => 'Room A', 'Emerald' => 'Room B', 'Sapphire' => 'Room C', 'Diamond' => 'FR1', 'Ruby' => 'FR2', 'Opal' => 'FR3'];
    return isset($c[$u]) ? "$u ($c[$u])" : $u;
}

/** "Amethyst (Room A) · Room 101" / "Event Hall" for a reservation row that has unit + room_no. */
function room_label(array $r): string
{
    $unit = (string)($r['unit'] ?? $r['room_name'] ?? '');
    $no = (string)($r['room_no'] ?? '');
    $name = unit_name($unit);
    return $unit === "Event Hall" || $no === "" ? $name : "$name · Room $no";
}

/* ---------- housekeeping ---------- */

const HK_STATUSES = ['Available', 'Occupied', 'Needs Cleaning', 'Under Maintenance', 'Ready for Check-in'];

/** Current housekeeping status of a room ('Available' when nobody has set one yet). */
function hk_status(?string $roomNo): string
{
    global $pdo;
    if ($roomNo === null || $roomNo === '') {
        return 'Available';
    }
    $s = $pdo->prepare('SELECT status FROM housekeeping WHERE room_no=?');
    $s->execute([$roomNo]);
    return (string)($s->fetchColumn() ?: 'Available');
}

/** Set the housekeeping status of one numbered room. */
function hk_set(?string $roomNo, string $status, ?string $by = null, ?string $note = null): void
{
    global $pdo;
    if ($roomNo === null || $roomNo === '' || !in_array($status, HK_STATUSES, true)) {
        return;
    }
    // The problem note only belongs to Under Maintenance; any other status clears it.
    $note = $status === 'Under Maintenance' && $note !== null && trim($note) !== '' ? mb_substr(trim($note), 0, 255) : null;
    $pdo->prepare('INSERT INTO housekeeping(room_no,status,updated_by,note) VALUES(?,?,?,?)
                   ON DUPLICATE KEY UPDATE status = VALUES(status), updated_by = VALUES(updated_by), note = VALUES(note)')
        ->execute([$roomNo, $status, $by, $note]);
}

/**
 * A room was put Under Maintenance: move its upcoming Pending / Approved bookings to another free room of the same
 * type. Anything that cannot be moved is reported to staff. Returns ['moved' => [ids], 'stuck' => [ids]].
 */
function reassign_upcoming(string $roomNo, ?string $by = null): array
{
    global $pdo;
    $moved = [];
    $stuck = [];
    $s = $pdo->prepare("SELECT * FROM reservations WHERE room_no=? AND status IN ('Pending','Approved') AND check_out > CURDATE() ORDER BY check_in");
    $s->execute([$roomNo]);
    foreach ($s->fetchAll() as $r) {
        $new = $r['unit'] === 'Event Hall' ? null : free_room($r['unit'], $r['check_in'], $r['check_out'], [], $r['id']);
        if ($new) {
            $pdo->prepare('UPDATE reservations SET room_no=? WHERE id=?')->execute([$new, $r['id']]);
            logit("{$r['id']} moved from room $roomNo to $new (maintenance)", $by);
            notify('booking', 'Room changed (maintenance)', "{$r['guest_name']} · {$r['id']} moved from Room $roomNo to Room $new", $r['id']);
            $moved[] = $r['id'];
        } else {
            notify('booking', 'Needs attention: room under maintenance', "{$r['guest_name']} · {$r['id']} is booked in " . ($roomNo === 'Hall' ? 'the Event Hall' : "Room $roomNo") . ' but no other room of that type is free', $r['id']);
            $stuck[] = $r['id'];
        }
    }
    return ['moved' => $moved, 'stuck' => $stuck];
}

/** The three QR codes the hotel can show guests. */
const PAY_METHODS = ['qrph', 'maya', 'gcash'];

/** Settings key that holds a method's QR file name. QR Ph keeps the original 'pay_qr' key so an already uploaded QR still works. */
function pay_qr_key(string $m): string
{
    return $m === 'qrph' ? 'pay_qr' : 'pay_qr_' . $m;
}

/** Where the QR image for one method ('qrph', 'maya' or 'gcash') comes from, relative to the website folder ('' = no QR). */
function pay_qr_src(string $m = 'qrph'): string
{
    $v = (string)setting(pay_qr_key($m), '');
    if ($v === 'none') {
        return '';                                              // the owner deleted the QR
    }
    if ($v !== '' && is_file(dirname(__DIR__) . '/uploads/' . $v)) {
        return 'uploads/' . $v;                                 // the QR the owner uploaded
    }
    return $m === 'qrph' ? 'images/payment-qr.jpg' : '';        // QR Ph: the QR that ships with the site. Maya / GCash: none until uploaded
}

/** All three QR images at once: ['qrph' => ..., 'maya' => ..., 'gcash' => ...]. */
function pay_qrs(): array
{
    $o = [];
    foreach (PAY_METHODS as $m) {
        $o[$m] = pay_qr_src($m);
    }
    return $o;
}

/* ---------- settings and rates ---------- */

function setting(string $k, $default = null)
{
    global $pdo;
    $s = $pdo->prepare('SELECT v FROM settings WHERE k=?');
    $s->execute([$k]);
    $v = $s->fetchColumn();
    return $v === false ? $default : $v;
}
function dp(): int { return (int)setting('downpayment_pct', 50); }
/** Refundable security deposit asked for one booked room / the hall (0 = switched off). Collected at check-in, NOT part of the room total. */
function deposit_for(string $unit): float
{
    return max(0.0, round((float)setting($unit === 'Event Hall' ? 'deposit_hall' : 'deposit_room', $unit === 'Event Hall' ? DEPOSIT_HALL_DEFAULT : DEPOSIT_ROOM_DEFAULT), 2));
}
function hall_rate(): int { return 0; }   // no extra-hour charge: the Event Hall has no hourly charge

/** All room types / facilities keyed by code ('Amethyst', 'Diamond', 'Event Hall' ...). */
function units_all(): array
{
    global $pdo;
    static $cache = null;
    if ($cache === null) {
        $cache = [];
        foreach ($pdo->query("SELECT * FROM units ORDER BY FIELD(type,'std','fam','hall'), code")->fetchAll() as $u) {
            $cache[$u['code']] = $u;
        }
    }
    return $cache;
}

/** Room details saved by staff, as a list per room type (tagline, description, features, photos that still exist on disk). */
function unit_info_rows(): array
{
    global $pdo;
    $by = [];
    try {
        foreach ($pdo->query('SELECT unit, tagline, description, amenities, photos FROM unit_info')->fetchAll() as $r) {
            $by[$r['unit']] = $r;
        }
    } catch (Throwable $e) {
        // the table is created by sql/upgrade.sql; until then the website uses its built-in texts and photos
    }
    $root = dirname(__DIR__) . '/';
    $out = [];
    foreach (units_all() as $u) {
        $r = $by[$u['code']] ?? null;
        $am = $r ? json_decode((string)$r['amenities'], true) : null;
        $ph = $r ? json_decode((string)$r['photos'], true) : null;
        $out[] = [
            'code' => $u['code'], 'type' => $u['type'],
            'tagline' => $r ? (string)$r['tagline'] : '',
            'description' => $r ? (string)$r['description'] : '',
            'amenities' => is_array($am) ? array_values(array_map('strval', $am)) : [],
            'photos' => is_array($ph) ? array_values(array_filter(array_map('strval', $ph), fn($p) => preg_match('#^(images|uploads/rooms)/[A-Za-z0-9_.-]+$#', $p) && is_file($root . $p))) : [],
        ];
    }
    return $out;
}

/** The same, trimmed for the public website: only the parts that are filled in, keyed by room type. */
function unit_info_public(): array
{
    $out = [];
    foreach (unit_info_rows() as $u) {
        $e = [];
        if (trim($u['tagline']) !== '') $e['tagline'] = $u['tagline'];
        if (trim($u['description']) !== '') $e['desc'] = $u['description'];
        if ($u['amenities']) $e['amenities'] = $u['amenities'];
        if ($u['photos']) $e['photos'] = $u['photos'];
        if ($e) $out[$u['code']] = $e;
    }
    return $out;
}

/* ---------- pricing ---------- */

/**
 * Estimated Reservation Cost = (Base Rate x Nights) + Additional Person Fees
 *  - Standard Rooms: P3,500/night, +P1,000 for the 3rd guest, max 3
 *  - Family Rooms:   P6,000/night, covers up to 5 guests
 *  - Event Hall:     P15,000 per night, +P500 per guest over 30, max 40
 * All numbers come from the `units` table. Throws ApiError if the guest count does not fit.
 */
function breakdown(string $unit, int $nights, int $px, int $ext = 0): array
{
    $u = units_all()[$unit] ?? null;
    if (!$u) {
        throw new ApiError('Unknown room or facility.');
    }
    $max = (int)$u['max_capacity'];
    if ($px < 1 || $px > $max) {
        $what = ['std' => 'Standard rooms allow', 'fam' => 'Family rooms allow', 'hall' => 'The Event Hall allows'][$u['type']];
        throw new ApiError($u['type'] === 'hall' ? "$what up to $max guests." : "$what 1 to $max guests.");
    }
    $extraGuests = max(0, $px - (int)$u['base_capacity']);
    // Rooms AND the Event Hall: rate per night x nights, plus the additional-guest fee (once per booking unless EXTRA_FEE_PER_NIGHT).
    $base = (float)$u['rate'] * $nights;
    $extra = $extraGuests * (float)$u['extra_fee'] * (EXTRA_FEE_PER_NIGHT ? $nights : 1);
    return [
        'nights' => $nights, 'base' => round($base, 2), 'extra' => round($extra, 2), 'total' => round($base + $extra, 2),
        'rate' => (float)$u['rate'], 'extra_guests' => $extraGuests, 'extra_guest_fee' => (float)$u['extra_fee'],
    ];
}

/* ---------- rooms and availability ---------- */

/**
 * SQL that is true for a room m that can take a booking for the dates: no overlapping booking that is still alive
 * (Cancelled and No-show bookings free the room) and the room is not Under Maintenance.
 * Placeholders, in order: check-out of the new stay, check-in of the new stay, id of a reservation to ignore.
 */
const ROOM_FREE_SQL = "NOT EXISTS (SELECT 1 FROM reservations x WHERE x.room_no=m.room_no AND x.status NOT IN ('Cancelled','No-show')
                                    AND x.check_in<? AND x.check_out>? AND x.id<>?)
                       AND NOT EXISTS (SELECT 1 FROM housekeeping h WHERE h.room_no=m.room_no AND h.status='Under Maintenance')";

/**
 * Finds a free numbered room of this type for the dates (lowest number first).
 * $skip = numbers already used in this booking. $except = a reservation that is being changed (its own dates do not block it).
 */
function free_room(string $unit, string $a, string $b, array $skip = [], ?string $except = null): ?string
{
    global $pdo;
    $sql = 'SELECT m.room_no FROM rooms m WHERE m.unit=? AND ' . ROOM_FREE_SQL;
    $args = [$unit, $b, $a, $except ?? ''];
    if ($skip) {
        $sql .= ' AND m.room_no NOT IN (' . implode(',', array_fill(0, count($skip), '?')) . ')';
        $args = array_merge($args, $skip);
    }
    $s = $pdo->prepare($sql . ' ORDER BY m.room_no LIMIT 1');
    $s->execute($args);
    return $s->fetchColumn() ?: null;
}

/** How many numbered rooms of this type are free for the dates. */
function free_count(string $unit, string $a, string $b): int
{
    global $pdo;
    $s = $pdo->prepare('SELECT COUNT(*) FROM rooms m WHERE m.unit=? AND ' . ROOM_FREE_SQL);
    $s->execute([$unit, $b, $a, '']);
    return (int)$s->fetchColumn();
}

/** Is this particular room free for the dates? (used to let a rescheduled booking keep its room) */
function room_is_free(string $roomNo, string $a, string $b, ?string $except = null): bool
{
    global $pdo;
    $s = $pdo->prepare('SELECT COUNT(*) FROM rooms m WHERE m.room_no=? AND ' . ROOM_FREE_SQL);
    $s->execute([$roomNo, $b, $a, $except ?? '']);
    return (int)$s->fetchColumn() > 0;
}

function date_ok($v): bool
{
    return is_string($v) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

/**
 * Checks dates, the check-in/out rule, capacity and availability for ONE room.
 * $d keys: unit, in, out, px, and for the Event Hall: event_type, event_start ("14:00"), ext.
 * Returns the price breakdown plus the room number that would be assigned. Throws ApiError.
 * $needRoom = false only prices the stay (used for live quotes) and does not require a free room.
 * $except = id of a reservation being changed, so its own dates do not count as taken.
 */
function validate(array $d, array $skip = [], bool $needRoom = true, ?string $except = null): array
{
    $u = (string)($d['unit'] ?? '');
    $a = (string)($d['in'] ?? '');
    $b = (string)($d['out'] ?? '');
    $px = (int)($d['px'] ?? 0);
    if (!date_ok($a) || !date_ok($b)) {
        throw new ApiError('Please choose valid dates.');
    }
    if ($a < date('Y-m-d')) {
        throw new ApiError('Check-in cannot be in the past.');
    }
    $ext = 0;
    if ($u === 'Event Hall') {                    // per night like a room; the event type is required, the start time defaults to 8:00 AM
        if (!in_array($d['event_type'] ?? '', EVENT_TYPES, true)) {
            throw new ApiError('Please choose what kind of event you are planning.');
        }
        $es = (string)($d['event_start'] ?? '');
        if ($es === '') {
            $es = sprintf('%02d:00', HALL_FIRST_START);
        }
        if (!preg_match('/^(\d{2}):00(:00)?$/', $es, $m)) {
            throw new ApiError('Please choose a start time.');
        }
        $ext = (int)($d['ext'] ?? 0);
        $h0 = (int)$m[1];
        if ($ext < 0 || $ext > HALL_MAX_EXT) {
            throw new ApiError('You can extend the Event Hall by up to ' . HALL_MAX_EXT . ' hours.');
        }
        if ($h0 < HALL_FIRST_START || $h0 + HALL_HOURS + $ext > HALL_LATEST_END) {
            throw new ApiError('Events run between 8:00 AM and 10:00 PM. The hall can be used from 8:00 AM to 10:00 PM.');
        }
    }
    if ($b <= $a) {
        throw new ApiError('Check-out (12:00 NN) must be after check-in (2:00 PM). Minimum stay is 1 night.');
    }
    $n = (int)(new DateTime($a))->diff(new DateTime($b))->days;
    $p = breakdown($u, $n, $px, $ext);
    $room = $needRoom ? free_room($u, $a, $b, $skip, $except) : null;
    if ($needRoom && !$room) {
        throw new ApiError("$u is fully booked for those dates. Same-day turnover is allowed (out 12 NN, in 2 PM).");
    }
    return $p + ['room' => $room, 'in' => $a, 'out' => $b, 'ext' => $ext];
}

/* ---------- reservations ---------- */

/** Easy-to-remember reservation number, e.g. PINE-482 */
function newid(): string
{
    global $pdo;
    $w = ['PINE', 'MAPLE', 'CEDAR', 'ORCHID', 'LOTUS', 'FERN', 'BAMBOO', 'MEADOW', 'BREEZE', 'SUNSET', 'CLOUD', 'RIVER'];
    do {
        $id = $w[array_rand($w)] . '-' . random_int(100, 999);
        $s = $pdo->prepare('SELECT 1 FROM reservations WHERE id=?');
        $s->execute([$id]);
    } while ($s->fetch());
    return $id;
}

/** One reservation row. `paid` is the net of payments minus refunds, always read from the payments table. */
function getres(string $id)
{
    global $pdo;
    $s = $pdo->prepare('SELECT r.*, ' . PAID_SQL . ' AS paid FROM reservations r WHERE r.id=?');
    $s->execute([$id]);
    return $s->fetch();
}

/** Room-service charges on the guest's bill (cancelled requests do not count). */
function rs_due_of(string $rid): float
{
    global $pdo;
    $s = $pdo->prepare("SELECT COALESCE(SUM(total),0) FROM service_requests WHERE reservation_id=? AND status <> 'Cancelled'");
    $s->execute([$rid]);
    return (float)$s->fetchColumn();
}

/** What the guest still owes: room total + room service - net payments. */
function balance_of(array $r): float
{
    return round((float)$r['total'] + rs_due_of($r['id']) - (float)$r['paid'], 2);
}

/**
 * Remaining ROOM balance (room total - payments), room service not counted. This is what the guest pays at check-in.
 * Room-service charges are collected separately, before check-out (see complete_res).
 */
function room_balance_of(array $r): float
{
    return max(0.0, round((float)$r['total'] - (float)$r['paid'], 2));
}

function newbid(): string
{
    return 'BK' . strtoupper(bin2hex(random_bytes(4)));
}

function logit(string $a, ?string $by = null): void
{
    global $pdo;
    $by = $by ?? ($_SESSION['u'] ?? ($_SESSION['cname'] ?? 'guest'));
    $pdo->prepare('INSERT INTO activity_log(username,action) VALUES(?,?)')->execute([$by, $a]);
}

/** Record a payment (negative amount = refund). The reservation's paid amount is the SUM of these rows. */
function pay_rec(string $rid, float $amt, string $method, ?string $ref, string $kind, ?string $by, ?string $note = null): int
{
    global $pdo;
    $pdo->prepare('INSERT INTO payments(reservation_id,amount,method,reference,kind,note,received_by) VALUES(?,?,?,?,?,?,?)')
        ->execute([$rid, $amt, $method, $ref, $kind, $note, $by]);
    return (int)$pdo->lastInsertId();
}

/**
 * Refunds always go back to where the guest paid. These two functions find that place, so nobody has to type a refund account.
 * refund_origin: the method (and reference no.) of the first payment received for the booking (the downpayment).
 * deposit_origin: the method (and reference no.) the security deposit was received with.
 * Returns ['method' => 'GCash', 'ref' => '123456789'] ; method is 'Cash at desk' when it was paid in cash or nothing is on record.
 */
function norm_method(?string $m): string
{
    $k = strtolower(trim((string)$m));
    $map = ['gcash' => 'GCash', 'maya' => 'Maya', 'card' => 'Card', 'bank' => 'Bank transfer', 'bank transfer' => 'Bank transfer',
            'qr' => 'QR Ph', 'qr ph' => 'QR Ph', 'qrph' => 'QR Ph', 'cash' => 'Cash at desk', 'cash at desk' => 'Cash at desk', 'refund' => 'Cash at desk', '' => 'Cash at desk'];
    return $map[$k] ?? mb_substr(trim((string)$m), 0, 30);
}
function refund_origin(string $rid): array
{
    global $pdo;
    $s = $pdo->prepare('SELECT method, reference FROM payments WHERE reservation_id=? AND amount>0 ORDER BY id LIMIT 1');
    $s->execute([$rid]);
    $p = $s->fetch();
    return ['method' => norm_method($p['method'] ?? ''), 'ref' => (string)($p['reference'] ?? '')];
}
function deposit_origin(string $rid): array
{
    global $pdo;
    $s = $pdo->prepare("SELECT method, note FROM deposit_log WHERE reservation_id=? AND kind='collected' ORDER BY id LIMIT 1");
    $s->execute([$rid]);
    $p = $s->fetch();
    $ref = $p && preg_match('/ref\s*([0-9]{6,13})/i', (string)$p['note'], $m) ? $m[1] : '';
    return ['method' => norm_method($p['method'] ?? ''), 'ref' => $ref];
}

/**
 * Cancellation policy: cancelling less than 3 days before check-in is strictly non-refundable.
 * $refundNow = staff also records the refund right now (only possible when eligible and money was paid).
 * If the guest had reported a payment that staff has not verified yet, staff are told, and confirming that report
 * later still records the money (see record_late_payment) instead of losing it.
 */
function cancel_res(array $r, bool $refundNow = false, string $reason = '', ?string $by = null): array
{
    global $pdo;
    $days = (int)(new DateTime(date('Y-m-d')))->diff(new DateTime($r['check_in']))->format('%r%a');
    $ref = $days >= 3;
    $paid = (float)$r['paid'];
    $rs = 'None';
    if ($paid > 0) {
        $rs = $ref ? 'Refund due' : 'Non-refundable';
    }
    if ($ref && $paid > 0 && $refundNow) {
        $via = refund_origin($r['id']);   // the refund goes back to the way the guest paid
        pay_rec($r['id'], -$paid, $via['method'], null, 'refund', $by, 'Refund - cancelled 3+ days before check-in · returned to ' . $via['method']);
        $rs = 'Refunded';
    }
    $pdo->prepare("UPDATE reservations SET status='Cancelled', refund_status=?, refundable=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?")
        ->execute([$rs, $ref ? 1 : 0, $reason !== '' ? mb_substr($reason, 0, 255) : null, $r['id']]);
    $c = $pdo->prepare("SELECT c.reference, c.amount FROM payment_claims c JOIN payment_claim_items i ON i.claim_id = c.id WHERE i.reservation_id=? AND c.status='pending' LIMIT 1");
    $c->execute([$r['id']]);
    if ($cl = $c->fetch()) {
        notify('payment', 'Cancelled booking has a payment to check', "{$r['id']} was cancelled but a payment is waiting for review (ref {$cl['reference']}, ₱" . number_format((float)$cl['amount'], 2) . '). If the money arrived, confirm it so it is recorded and refunded per policy.', $r['id']);
    }
    $dh = $pdo->prepare("SELECT deposit_amount FROM reservations WHERE id=? AND deposit_status='Held'");
    $dh->execute([$r['id']]);
    if ($dep = $dh->fetchColumn()) {
        notify('payment', 'Security deposit to return', "{$r['id']} was cancelled and still holds a security deposit of ₱" . number_format((float)$dep, 2) . '. Return it to the guest (open the reservation > Return deposit).', $r['id']);
    }
    return ['ok' => 1, 'refundable' => $ref, 'refund_status' => $rs, 'days_before' => $days];
}

/**
 * Money that arrives for a booking that is already Cancelled (the guest cancelled, or it was released, while their payment
 * was still being verified / the QR was being paid). It is recorded, so the books are right, and marked for refund
 * unless the guest cancelled late (non-refundable).
 */
function record_late_payment(array $r, float $amt, string $method, ?string $ref, ?string $by): void
{
    global $pdo;
    if ($amt <= 0) {
        return;
    }
    pay_rec($r['id'], $amt, $method, $ref, 'downpayment', $by, 'Received after the booking was cancelled');
    $rs = ($r['refundable'] !== null && (int)$r['refundable'] === 0) ? 'Non-refundable' : 'Refund due';
    $pdo->prepare('UPDATE reservations SET refund_status=? WHERE id=?')->execute([$rs, $r['id']]);
    logit("Payment of $amt recorded for cancelled booking {$r['id']} ($rs)", $by ?? 'system');
    notify('payment', 'Payment for a cancelled booking', "₱" . number_format($amt, 2) . " arrived for {$r['id']} ({$r['guest_name']}) after it was cancelled · " . ($rs === 'Refund due' ? 'refund due' : 'non-refundable under the 3-day policy'), $r['id']);
}

/* ---------- arrival, departure, no-show ---------- */

/** A guest can only be checked in on or after the arrival date, into a room that is ready. Throws ApiError when not. */
function guard_checkin(array $r): void
{
    global $pdo;
    $unit = (string)($r['unit'] ?? $r['room_name'] ?? '');
    $today = date('Y-m-d');
    if ($r['check_in'] > $today) {
        throw new ApiError('Check-in is on ' . date('M j, Y', strtotime($r['check_in'])) . '. Guests can only be checked in from their arrival date.');
    }
    if ($r['check_out'] <= $today) {
        throw new ApiError('The dates of this booking have passed. Mark it as a no-show instead.');
    }
    $no = (string)($r['room_no'] ?? '');
    $label = $unit === 'Event Hall' ? 'The Event Hall' : "Room $no";
    $hk = hk_status($no);
    if ($hk === 'Under Maintenance') {
        throw new ApiError("$label is under maintenance. Change its housekeeping status first, or move the guest to another room.");
    }
    if ($hk === 'Occupied') {
        throw new ApiError("$label is still marked Occupied. Complete the previous stay first.");
    }
    if ($hk === 'Needs Cleaning') {
        throw new ApiError("$label still needs cleaning. Mark it Ready for Check-in in Housekeeping, then check the guest in.");
    }
    $s = $pdo->prepare("SELECT id FROM reservations WHERE room_no=? AND status='Checked-in' AND id<>? LIMIT 1");
    $s->execute([$no, $r['id']]);
    if ($other = $s->fetchColumn()) {
        throw new ApiError("$label already has a checked-in guest ($other).");
    }
}

function checkin_res(string $rid, ?string $by): void
{
    global $pdo;
    $r = getres($rid);
    if (!$r) {
        throw new ApiError('Reservation not found.', 404);
    }
    if ($r['status'] !== 'Approved') {
        throw new ApiError("A {$r['status']} reservation cannot be checked in. Only approved reservations can.");
    }
    guard_checkin($r);
    // Payment rule: the remaining room balance is paid when the guest checks in.
    $due = room_balance_of($r);
    if ($due > 0.009) {
        throw new ApiError('The remaining room balance of ₱' . number_format($due, 2) . ' must be paid at check-in. Record the payment first, then check the guest in.');
    }
    if ((float)$r['deposit_amount'] > 0 && $r['deposit_status'] !== 'Held') {
        throw new ApiError('The refundable security deposit of ₱' . number_format((float)$r['deposit_amount'], 2) . ' must be collected at check-in. Collect it first, then check the guest in.');
    }
    $pdo->prepare("UPDATE reservations SET status='Checked-in' WHERE id=? AND status='Approved'")->execute([$rid]);
    hk_set($r['room_no'], 'Occupied', $by);
    logit("$rid -> Checked-in", $by);
    gnotify_res($rid, 'stay', 'Welcome to Bella Vista!', 'You are checked in' . ($r['room_no'] ? ' to Room ' . $r['room_no'] : '') . '. Check-out is on ' . date('M j', strtotime($r['check_out'])) . ' at 12:00 NN. We will remind you ' . CHECKOUT_REMIND_MIN . ' minutes before. Need something? Use Room Service.');
}

/**
 * Complete a stay (check-out): everything must be paid first. The room balance was already collected at check-in, so what is
 * normally left here is the room-service bill (room total + room service - payments). If the guest leaves before the
 * booked check-out date, the room is released from today (the bill stays as booked).
 */
function complete_res(string $rid, ?string $by): array
{
    global $pdo;
    $r = getres($rid);
    if (!$r) {
        throw new ApiError('Reservation not found.', 404);
    }
    if ($r['status'] !== 'Checked-in') {
        throw new ApiError("A {$r['status']} reservation cannot be completed. Only checked-in guests can.");
    }
    $bal = balance_of($r);
    if ($bal > 0.009) {
        $rs = rs_due_of($rid);
        throw new ApiError($rs > 0.009
            ? 'There is still ₱' . number_format($bal, 2) . ' to collect (room-service charges must be paid before check-out). Record the payment first.'
            : 'There is still ₱' . number_format($bal, 2) . ' to collect. Record the payment first.');
    }
    if ($r['deposit_status'] === 'Held') {
        throw new ApiError('Settle the security deposit of ₱' . number_format((float)$r['deposit_amount'], 2) . ' first: refund it in full, or deduct any damage or loss. Then complete the stay.');
    }
    $today = date('Y-m-d');
    $early = $r['unit'] !== 'Event Hall' && $today > $r['check_in'] && $today < $r['check_out'];
    if ($early) {
        $pdo->prepare('UPDATE reservations SET check_out=? WHERE id=?')->execute([$today, $rid]);
        logit("$rid left early: room released from $today (booked until {$r['check_out']})", $by);
    }
    $pdo->prepare("UPDATE reservations SET status='Completed' WHERE id=? AND status='Checked-in'")->execute([$rid]);
    hk_set($r['room_no'], 'Needs Cleaning', $by);
    logit("$rid -> Completed", $by);
    gnotify_res($rid, 'stay', 'Thank you for staying with us', 'You are checked out. We hope you enjoyed your stay. Please leave a review on the website; we would love to hear from you.');
    return ['early' => $early];
}

/** Staff received the refundable security deposit at check-in (cash at the desk). It is held until check-out. */
function deposit_collect(string $rid, ?string $by, string $method = 'Cash at desk', ?string $note = null, bool $closed = false): void
{
    global $pdo;
    $r = getres($rid);
    if (!$r) {
        throw new ApiError('Reservation not found.', 404);
    }
    // $closed: a deposit paid online for a booking that was cancelled meanwhile is still recorded, so it can be returned
    if (!in_array($r['status'], $closed ? ['Approved', 'Checked-in', 'Cancelled', 'No-show'] : ['Approved', 'Checked-in'], true)) {
        throw new ApiError('The security deposit can be collected once the booking is approved.');
    }
    if ((float)$r['deposit_amount'] <= 0) {
        throw new ApiError('This booking has no security deposit.');
    }
    if ($r['deposit_status'] !== 'None') {
        throw new ApiError('The security deposit was already collected' . ($r['deposit_status'] === 'Held' ? '.' : ' and settled.'));
    }
    $pdo->prepare("UPDATE reservations SET deposit_status='Held', deposit_deducted=0, deposit_note=NULL WHERE id=? AND deposit_status IN ('None')")->execute([$rid]);
    deposit_log_add($rid, 'collected', (float)$r['deposit_amount'], $method, $note, $by);
    logit("$rid security deposit of ₱" . number_format((float)$r['deposit_amount'], 2) . " collected ($method)", $by);
}

/**
 * At check-out: give the deposit back, minus $deduct for damage or loss (the Damage policy; smoking violations are a ₱2,000 fine).
 * $deduct = 0 refunds it all, $deduct = the whole deposit keeps it all. Damage above the deposit is billed to the guest outside the system.
 */
function deposit_settle(string $rid, float $deduct, string $note, ?string $by, string $method = 'Cash at desk', string $ref = ''): array
{
    global $pdo;
    $r = getres($rid);
    if (!$r) {
        throw new ApiError('Reservation not found.', 404);
    }
    if ($r['deposit_status'] !== 'Held') {
        throw new ApiError('There is no security deposit being held for this booking.');
    }
    $method = deposit_origin($rid)['method'];   // the deposit goes back the way it came in
    $amt = (float)$r['deposit_amount'];
    $deduct = round($deduct, 2);
    if ($deduct < 0 || $deduct > $amt + 0.009) {
        throw new ApiError('The amount kept must be between ₱0 and the deposit (₱' . number_format($amt, 2) . ').');
    }
    $note = mb_substr(trim($note), 0, 255);
    if ($deduct > 0.009 && $note === '') {
        throw new ApiError('Please write what the deducted amount is for (damage, loss or smoking fine).');
    }
    $st = $deduct <= 0.009 ? 'Refunded' : ($deduct >= $amt - 0.009 ? 'Forfeited' : 'Partly refunded');
    $pdo->prepare('UPDATE reservations SET deposit_status=?, deposit_deducted=?, deposit_note=? WHERE id=? AND deposit_status=\'Held\'')
        ->execute([$st, $deduct, $note !== '' ? $note : null, $rid]);
    $ref = trim($ref);
    if ($method !== 'Cash at desk' && !preg_match('/^[0-9]{6,13}$/', $ref)) {
        throw new ApiError('Enter the transfer reference number (digits only, 6 to 13 digits).');
    }
    if ($method === 'Cash at desk' && $ref !== '' && !preg_match('/^[0-9]{1,13}$/', $ref)) {
        throw new ApiError('The reference number must be digits only (up to 13).');
    }
    deposit_log_add($rid, 'returned', $amt - $deduct, $method, $ref !== '' ? 'Ref ' . $ref : null, $by);
    deposit_log_add($rid, 'kept', $deduct, null, $note, $by);
    logit("$rid security deposit $st: ₱" . number_format($amt - $deduct, 2) . ' returned, ₱' . number_format($deduct, 2) . ' kept' . ($note !== '' ? " ($note)" : ''), $by);
    return ['status' => $st, 'returned' => round($amt - $deduct, 2), 'kept' => $deduct];
}

/** Manual no-show: allowed from the arrival date on (the system also does it automatically after NOSHOW_AFTER_HOURS). */
function noshow_res(string $rid, ?string $by): void
{
    $r = getres($rid);
    if (!$r) {
        throw new ApiError('Reservation not found.', 404);
    }
    if ($r['status'] === 'Approved' && $r['check_in'] > date('Y-m-d')) {
        throw new ApiError('The guest is not due until ' . date('M j, Y', strtotime($r['check_in'])) . '. Use Cancel instead if they will not come.');
    }
    mark_no_show($rid, $by);
}

/**
 * Create a booking with one OR MORE rooms (same dates). Each room becomes its own reservation row and is given a
 * specific room number. The same room type can be added more than once.
 * $d['rooms'] = [['unit' => 'Amethyst', 'px' => 2], ...]  (the old single-room format still works)
 * $src 'online' | 'walk-in'. $status 'Pending' | 'Approved'.
 * For an Approved booking the downpayment is recorded as received: $downNow (amount) or, if null, the usual percentage.
 * Throws ApiError, and saves nothing if any room fails.
 */
function create(array $d, string $src, string $status, ?int $cid = null, ?string $by = null, ?float $downNow = null): array
{
    global $pdo;
    $name = trim((string)($d['name'] ?? ''));
    if ($name === '') {
        throw new ApiError('Guest name is required.');
    }
    $rooms = $d['rooms'] ?? [['unit' => $d['unit'] ?? '', 'px' => $d['px'] ?? 0]];
    if (!is_array($rooms) || count($rooms) < 1) {
        throw new ApiError('Please choose a room.');
    }
    if (count($rooms) > MAX_ROOMS_PER_BOOKING) {
        throw new ApiError('You can book up to ' . MAX_ROOMS_PER_BOOKING . ' rooms in one booking.');
    }
    $ids = [];
    $sumT = 0;
    $sumD = 0;
    $taken = [];
    $by = $by ?? ($src === 'online' ? 'customer' : ($_SESSION['u'] ?? null));
    $bid = newbid();                               // all rooms of this booking share it
    $pdo->beginTransaction();
    try {
        $pdo->query('SELECT room_no FROM rooms FOR UPDATE')->fetchAll();   // one booking at a time, so two guests never get the same room
        $plan = [];
        foreach ($rooms as $r) {                    // 1) check EVERY room first, so nothing is saved if one fails
            $x = $d;
            $x['unit'] = $r['unit'] ?? '';
            $x['px'] = (int)($r['px'] ?? 0);
            foreach (['in', 'out', 'event_type', 'event_start', 'ext'] as $k) {
                if (isset($r[$k])) $x[$k] = $r[$k];  // a room (or the hall) may have its own dates
            }
            $p = validate($x, $taken);
            $taken[] = $p['room'];
            $hall = $x['unit'] === 'Event Hall';
            $plan[] = $p + ['unit' => $x['unit'], 'px' => $x['px'],
                'et' => $hall ? $x['event_type'] : null,
                'es' => $hall ? substr((string)(($x['event_start'] ?? '') !== '' ? $x['event_start'] : sprintf('%02d:00', HALL_FIRST_START)), 0, 5) . ':00' : null,
                'eh' => $hall ? HALL_HOURS + $p['ext'] : null];
        }
        $planTotal = array_sum(array_column($plan, 'total'));
        $downLeft = $downNow !== null ? round($downNow, 2) : 0.0;
        foreach ($plan as $i => $p) {               // 2) save all rooms together
            $id = newid();
            $down = round($p['total'] * dp() / 100, 2);
            if ($status === 'Approved' && $downNow !== null) {
                // one amount for the whole booking: shared over the rooms by price (the last room takes the rounding)
                $down = $i === count($plan) - 1 ? $downLeft : round($downNow * $p['total'] / max(1, $planTotal), 2);
                $downLeft = round($downLeft - $down, 2);
            }
            $pdo->prepare('INSERT INTO reservations(id,booking_id,guest_name,email,phone,unit,room_no,check_in,check_out,pax,event_type,event_start,event_hours,
                              nights,base_amount,extra_fee,total,downpayment,status,source,created_by,customer_id,notes,deposit_amount,id_type)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
                ->execute([$id, $bid, $name, trim((string)($d['email'] ?? '')), trim((string)($d['phone'] ?? '')), $p['unit'], $p['room'], $p['in'], $p['out'], $p['px'],
                    $p['et'], $p['es'], $p['eh'], $p['nights'], $p['base'], $p['extra'], $p['total'], $down, $status, $src, $by, $cid,
                    ($n = trim((string)($d['notes'] ?? ''))) !== '' ? mb_substr($n, 0, 500) : null, deposit_for($p['unit']),
                    ($t = trim((string)($d['id_type'] ?? ''))) !== '' ? mb_substr($t, 0, 60) : null]);
            if ($status === 'Approved' && $down > 0) {
                pay_rec($id, $down, 'Cash at desk', null, 'downpayment', $by ?? 'desk');
            }
            $ids[] = $id;
            $sumT += $p['total'];
            $sumD += $down;
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    if ($src === 'online') {
        $labels = [];
        foreach ($plan as $i => $p) {
            $labels[] = room_label(['unit' => $p['unit'], 'room_no' => $p['room']]);
        }
        $first = $plan[0];
        $when = $first['unit'] === 'Event Hall' ? date('M j', strtotime($first['in'])) : date('M j', strtotime($first['in'])) . ' → ' . date('M j', strtotime($first['out']));
        notify('booking', 'New booking request', "$name booked " . implode(', ', $labels) . " · $when · ₱" . number_format($sumT) . ' · waiting for payment', $ids[0]);
    }
    return ['id' => $ids[0], 'ids' => $ids, 'booking_id' => $bid, 'total' => $sumT, 'down' => $sumD];
}

/* ---------- changing the dates of a booking ---------- */

/**
 * Move a Pending / Approved booking to new dates (and/or a different guest count, or a different start time / extra hours
 * for the Event Hall). The same rules as a new booking apply: capacity, availability, event hours. The room type stays the
 * same; the booking keeps its room number when that room is free for the new dates, otherwise it gets another free room of
 * the type. The price is recalculated at TODAY'S rates. Guests can do this until RESCHEDULE_MIN_DAYS before check-in; staff any time.
 * $d keys: in, out, px, and for the hall: event_start, ext (event_type is kept).
 * $dryRun = true only returns the quote (what the new total and room would be) and changes nothing.
 */
function reschedule_res(string $rid, array $d, bool $byStaff, bool $dryRun = false, ?string $by = null): array
{
    global $pdo;
    $r = getres($rid);
    if (!$r) {
        throw new ApiError('Reservation not found.', 404);
    }
    if (!in_array($r['status'], ['Pending', 'Approved'], true)) {
        throw new ApiError('Only pending or approved bookings can be changed.');
    }
    if (!$byStaff) {
        $left = (int)(new DateTime(date('Y-m-d')))->diff(new DateTime($r['check_in']))->format('%r%a');
        if ($left < RESCHEDULE_MIN_DAYS) {
            throw new ApiError('Dates can be changed up to ' . RESCHEDULE_MIN_DAYS . ' days before check-in. Please call the front desk.');
        }
        $c = $pdo->prepare("SELECT 1 FROM payment_claim_items i JOIN payment_claims c ON c.id = i.claim_id WHERE i.reservation_id=? AND c.status='pending' LIMIT 1");
        $c->execute([$rid]);
        if ($c->fetchColumn()) {
            throw new ApiError('Your payment is being verified. Please wait until it is confirmed before changing the dates.');
        }
    }
    $hall = $r['unit'] === 'Event Hall';
    $x = [
        'unit' => $r['unit'],
        'in' => (string)($d['in'] ?? ''),
        'out' => (string)($d['out'] ?? ''),
        'px' => (int)($d['px'] ?? $r['pax']),
        'event_type' => $hall ? (string)($r['event_type'] ?? '') : '',
        'event_start' => $hall ? (string)(($d['event_start'] ?? '') !== '' ? $d['event_start'] : ($r['event_start'] ?? '')) : '',
        'ext' => $hall ? (int)($d['ext'] ?? max(0, (int)$r['event_hours'] - HALL_HOURS)) : 0,
    ];
    $p = validate($x, [], false, $rid);                       // dates, capacity, event hours, price
    $paid = (float)$r['paid'];
    if ($paid > $p['total'] + 0.009) {
        throw new ApiError('The new total (₱' . number_format($p['total'], 2) . ') is lower than the ₱' . number_format($paid, 2) . ' already paid. Please cancel and rebook, or ask the front desk.');
    }
    $same = $p['in'] === $r['check_in'] && $p['out'] === $r['check_out'] && (int)$x['px'] === (int)$r['pax']
        && (!$hall || (substr($x['event_start'], 0, 2) === substr((string)$r['event_start'], 0, 2) && HALL_HOURS + $p['ext'] === (int)$r['event_hours']));
    if ($same) {
        throw new ApiError('Nothing was changed. Choose different dates or guest count.');
    }
    $quote = ['id' => $rid, 'in' => $p['in'], 'out' => $p['out'], 'nights' => $p['nights'], 'old_total' => (float)$r['total'],
        'new_total' => $p['total'], 'diff' => round($p['total'] - (float)$r['total'], 2), 'paid' => $paid, 'balance' => round($p['total'] - $paid, 2)];
    $pick = function () use ($r, $p, $rid): string {
        if ($r['room_no'] && room_is_free($r['room_no'], $p['in'], $p['out'], $rid)) {
            return $r['room_no'];
        }
        $room = $r['unit'] === 'Event Hall' ? null : free_room($r['unit'], $p['in'], $p['out'], [], $rid);
        if (!$room) {
            throw new ApiError("{$r['unit']} is not available for those dates. Try other dates.");
        }
        return $room;
    };
    if ($dryRun) {
        $quote['room_no'] = $pick();
        $quote['dry_run'] = true;
        return $quote;
    }
    $pdo->beginTransaction();
    try {
        $pdo->query('SELECT room_no FROM rooms FOR UPDATE')->fetchAll();   // same lock as a new booking: nobody can take the room meanwhile
        $room = $pick();
        $down = round($p['total'] * dp() / 100, 2);
        $pdo->prepare('UPDATE reservations SET room_no=?, check_in=?, check_out=?, nights=?, pax=?, base_amount=?, extra_fee=?, total=?, downpayment=?,
                              event_start=?, event_hours=? WHERE id=?')
            ->execute([$room, $p['in'], $p['out'], $p['nights'], $x['px'], $p['base'], $p['extra'], $p['total'], $down,
                $hall ? substr($x['event_start'], 0, 2) . ':00:00' : null, $hall ? HALL_HOURS + $p['ext'] : null, $rid]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    $quote['room_no'] = $room;
    logit("$rid rescheduled: {$r['check_in']} → {$r['check_out']} became {$p['in']} → {$p['out']}, total ₱" . number_format((float)$r['total'], 2) . ' → ₱' . number_format($p['total'], 2), $by);
    notify('booking', 'Booking rescheduled', "{$r['guest_name']} · " . room_label(['unit' => $r['unit'], 'room_no' => $room]) . ' · ' . date('M j', strtotime($p['in'])) . ' → ' . date('M j', strtotime($p['out'])) . ' · ₱' . number_format($p['total']), $rid);
    return $quote;
}
