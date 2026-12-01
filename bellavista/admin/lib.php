<?php
/**
 * lib.php - helper functions used by api.php.
 * Nothing in this file prints output or touches the database on its own.
 * (Pricing, room numbers, payments and the cancellation policy are in ../includes/core.php.)
 */

/* ---------- tiny database helpers ---------- */

function qa(PDO $pdo, string $sql, array $params = []): array
{
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    return $stmt->fetchAll();
}

function q1(PDO $pdo, string $sql, array $params = [])
{
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    return $stmt->fetchColumn();
}

/** Run $fn inside a transaction; roll back if it throws. */
function tx(PDO $pdo, callable $fn)
{
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function money($v): float
{
    return round((float)$v, 2);
}

/* ---------- statuses ---------- */

// The database stores 'Checked-in'; the portal screens use 'checked_in'.
const STATUS_SLUGS = [
    'Pending' => 'pending', 'Approved' => 'approved', 'Checked-in' => 'checked_in',
    'Completed' => 'completed', 'Cancelled' => 'cancelled', 'No-show' => 'no_show',
];
const STATUS_SQL = "LOWER(REPLACE(r.status, '-', '_'))";   // same conversion, done inside a query
const CONFIRMED = "'Approved','Checked-in','Completed'";    // statuses that count as real bookings

function status_from_slug(string $slug): ?string
{
    $db = array_search($slug, STATUS_SLUGS, true);
    return $db === false ? null : $db;
}

/* ---------- dates ---------- */

function valid_date(string $v): string
{
    if (!date_ok($v)) {
        throw new ApiError('Please enter a valid date.');
    }
    return $v;
}

/** Whole days from $a to $b (negative if $b is earlier). */
function days_between(string $a, string $b): int
{
    $da = new DateTimeImmutable($a);
    $db = new DateTimeImmutable($b);
    return (int)$da->diff($db)->format('%r%a');
}

/* ---------- reservations ---------- */

/** Display name of a room type in the portal. */
const TYPE_LABEL_SQL = "CASE u.type WHEN 'std' THEN 'Standard' WHEN 'fam' THEN 'Family' ELSE 'Event Hall' END";

/** Base query: reservation + room type + room number/floor + net amount paid + unpaid room-service charges. */
function res_select(): string
{
    return "SELECT r.id, r.booking_id, r.customer_id, r.guest_name, r.email, r.phone,
                   r.unit AS room_name, " . TYPE_LABEL_SQL . " AS room_type, r.room_no, m.floor,
                   u.base_capacity, u.max_capacity, u.extra_fee AS extra_person_fee,
                   r.id_type, r.check_in, r.check_out, r.pax AS guests, r.nights, r.base_amount, r.extra_fee, r.total, r.downpayment,
                   " . STATUS_SQL . " AS status, r.source, r.notes, r.cancelled_at, r.cancel_reason, r.refundable, r.refund_status,
                   r.event_type, r.event_start, r.event_hours, r.created_at,
                   r.deposit_amount, r.deposit_status, r.deposit_deducted, r.deposit_note,
                   (SELECT p.method FROM payments p WHERE p.reservation_id=r.id AND p.amount>0 ORDER BY p.id LIMIT 1) AS refund_via,
                   (SELECT p.reference FROM payments p WHERE p.reservation_id=r.id AND p.amount>0 ORDER BY p.id LIMIT 1) AS refund_via_ref,
                   (SELECT d.method FROM deposit_log d WHERE d.reservation_id=r.id AND d.kind='collected' ORDER BY d.id LIMIT 1) AS dep_via,
                   (SELECT d.note FROM deposit_log d WHERE d.reservation_id=r.id AND d.kind='collected' ORDER BY d.id LIMIT 1) AS dep_via_note,
                   COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.reservation_id = r.id), 0) AS paid,
                   COALESCE((SELECT SUM(q.total) FROM service_requests q
                              WHERE q.reservation_id = r.id AND q.status <> 'Cancelled'), 0) AS rs_due
              FROM reservations r
              JOIN units u ON u.code = r.unit
              LEFT JOIN rooms m ON m.room_no = r.room_no";
}

function get_reservation(PDO $pdo, string $id): array
{
    $rows = qa($pdo, res_select() . ' WHERE r.id = ?', [strtoupper(trim($id))]);
    if (!$rows) {
        throw new ApiError('Reservation not found.', 404);
    }
    $r = $rows[0];
    $r['extra_persons'] = max(0, (int)$r['guests'] - (int)$r['base_capacity']);
    $r['ext_hours'] = $r['event_hours'] !== null ? max(0, (int)$r['event_hours'] - HALL_HOURS) : 0;
    return $r;
}
