<?php
/**
 * Receipts. One receipt is generated automatically for every row in the `payments` table
 * (downpayment, balance payment, room-service payment or refund), so there is nothing to
 * create or store: the receipt number is simply the payment id (RCPT-00042) and the page is
 * built from the payment + reservation records every time it is opened.
 *
 * Used by receipt.php (guest, own payments only) and admin/receipt.php (staff, any payment).
 */

function receipt_no(int $paymentId): string
{
    return sprintf('RCPT-%05d', $paymentId);
}

/**
 * Everything printed on one receipt, or null when the payment does not exist
 * (or does not belong to $customerId, when given: guests can only see their own).
 */
function receipt_load(int $paymentId, ?int $customerId = null): ?array
{
    global $pdo;
    $s = $pdo->prepare(
        'SELECT p.id pid, p.amount, p.method, p.reference, p.kind, p.note, p.received_by, p.created_at paid_at,
                r.id rid, r.guest_name, r.email, r.phone, r.unit, r.room_no, r.check_in, r.check_out, r.pax,
                r.event_type, r.total, r.status, r.customer_id
           FROM payments p JOIN reservations r ON r.id = p.reservation_id
          WHERE p.id = ?'
    );
    $s->execute([$paymentId]);
    $d = $s->fetch();
    if (!$d) {
        return null;
    }
    if ($customerId !== null && (int)$d['customer_id'] !== $customerId) {
        return null;
    }
    // Paid up to and including this payment, so an old receipt keeps showing what was true on that day
    $s = $pdo->prepare('SELECT COALESCE(SUM(amount),0) FROM payments WHERE reservation_id = ? AND id <= ?');
    $s->execute([$d['rid'], $paymentId]);
    $d['paid_through'] = (float)$s->fetchColumn();
    $d['rs_due'] = rs_due_of($d['rid']);
    $d['balance_after'] = round((float)$d['total'] + $d['rs_due'] - $d['paid_through'], 2);
    $d['no'] = receipt_no($paymentId);
    $d['is_refund'] = $d['kind'] === 'refund' || (float)$d['amount'] < 0;
    return $d;
}

/** Short list of receipts for these reservations (what the guest sees as links), oldest first. */
function receipts_of(array $reservationIds): array
{
    global $pdo;
    if (!$reservationIds) {
        return [];
    }
    $in = implode(',', array_fill(0, count($reservationIds), '?'));
    $s = $pdo->prepare(
        "SELECT p.id, p.reservation_id rid, p.amount, p.kind, p.method, p.created_at at
           FROM payments p WHERE p.reservation_id IN ($in) ORDER BY p.id"
    );
    $s->execute(array_values($reservationIds));
    $rows = $s->fetchAll();
    foreach ($rows as &$r) {
        $r['no'] = receipt_no((int)$r['id']);
        $r['amount'] = (float)$r['amount'];
    }
    return $rows;
}

function receipt_peso($v): string
{
    return '₱' . number_format((float)$v, 2);
}

function receipt_h($v): string
{
    return htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
}

/** A complete, self-contained HTML page. $logo and $back are paths relative to the page that serves it. */
function receipt_html(array $d, string $logo, string $back, string $backText): string
{
    $h = 'receipt_h';
    $refund = $d['is_refund'];
    $hall = $d['unit'] === 'Event Hall';
    $kind = ['downpayment' => 'Downpayment', 'balance' => 'Balance payment', 'refund' => 'Refund'][$d['kind']] ?? ucfirst((string)$d['kind']);
    $room = unit_name((string)$d['unit']) . (!$hall && $d['room_no'] ? ' · Room ' . $d['room_no'] : '');
    $stay = $hall
        ? date('M j, Y', strtotime($d['check_in'])) . ($d['event_type'] ? ' · ' . $d['event_type'] : '')
        : date('M j', strtotime($d['check_in'])) . ' → ' . date('M j, Y', strtotime($d['check_out']));
    $amount = receipt_peso(abs((float)$d['amount']));
    $hotel = defined('HOTEL_NAME') ? HOTEL_NAME : 'Bella Vista Hotel & Events Place';
    $addr = trim((string)setting('hotel_address', ''));
    $tel = trim((string)setting('hotel_phone', ''));
    $title = $refund ? 'Refund Receipt' : 'Official Receipt';

    $row = fn(string $k, string $v) => '<tr><td>' . $h($k) . '</td><td>' . $v . '</td></tr>';
    $rows = '';
    $rows .= $row('Guest', $h($d['guest_name']));
    $rows .= $row('Reservation', $h($d['rid']));
    $rows .= $row($hall ? 'Facility' : 'Room', $h($room));
    $rows .= $row($hall ? 'Event date' : 'Stay', $h($stay));
    $rows .= $row('Payment type', $h($kind));
    $rows .= $row('Method', $h($d['method']));
    if (!empty($d['reference'])) {
        $rows .= $row('Reference no.', $h($d['reference']));
    }
    if (!empty($d['note'])) {
        $rows .= $row('Note', $h($d['note']));
    }
    if (!empty($d['received_by'])) {
        $rows .= $row('Received by', $h($d['received_by']));
    }

    $sum = $row('Room charges', receipt_peso($d['total']));
    if ($d['rs_due'] > 0) {
        $sum .= $row('Room service', receipt_peso($d['rs_due']));
    }
    $sum .= $row('Total paid to date', receipt_peso($d['paid_through']));
    $sum .= '<tr class="bal"><td>Balance after this ' . ($refund ? 'refund' : 'payment') . '</td><td>'
        . receipt_peso(max(0, $d['balance_after'])) . '</td></tr>';

    $when = date('F j, Y · g:i A', strtotime($d['paid_at']));
    $contact = ($addr !== '' ? '<div>' . $h($addr) . '</div>' : '') . ($tel !== '' ? '<div>' . $h($tel) . '</div>' : '');

    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>' . $h($d['no']) . ' · ' . $h($hotel) . '</title><style>'
        . ':root{--ink:#2f2b1d;--muted:#6b644d;--line:#e4dac2;--paper:#fffdf8;--olive:#5c5436;--bg:#f2ecdc}'
        . '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 "Poppins",system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px 14px}'
        . '.bar{max-width:460px;margin:0 auto 14px;display:flex;gap:10px;justify-content:space-between;align-items:center}'
        . '.bar a,.bar button{font:inherit;font-size:14px;padding:9px 16px;border-radius:99px;border:1px solid var(--olive);background:#fff;color:var(--olive);cursor:pointer;text-decoration:none}'
        . '.bar button{background:var(--olive);color:#fff}'
        . '.rc{max-width:460px;margin:0 auto;background:var(--paper);border:1px solid var(--line);border-radius:22px;padding:28px 28px 22px;box-shadow:0 18px 40px -22px rgba(0,0,0,.35)}'
        . '.hd{text-align:center;padding-bottom:14px;border-bottom:2px dashed var(--line)}'
        . '.hd img{height:56px;width:auto;margin-bottom:6px}.hd h1{margin:0;font-size:17px;letter-spacing:.02em}.hd div{font-size:12.5px;color:var(--muted)}'
        . '.ttl{text-align:center;margin:16px 0 2px;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}'
        . '.no{text-align:center;font-size:20px;font-weight:600;letter-spacing:.04em}.when{text-align:center;font-size:13px;color:var(--muted);margin-bottom:14px}'
        . '.amt{text-align:center;margin:10px 0 14px;padding:14px;border-radius:16px;background:' . ($refund ? '#f6dfd6' : '#e6efdc') . ';color:' . ($refund ? '#8a4a36' : '#3f5a2a') . '}'
        . '.amt small{display:block;font-size:11.5px;letter-spacing:.14em;text-transform:uppercase}.amt b{font-size:30px;font-weight:700}'
        . 'table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 0;vertical-align:top}td:last-child{text-align:right;padding-left:14px;overflow-wrap:anywhere}td:first-child{color:var(--muted);white-space:nowrap}'
        . '.sum{margin-top:12px;padding-top:10px;border-top:1px dashed var(--line)}.bal td{font-weight:700;color:var(--ink);padding-top:10px}'
        . '.ft{margin-top:16px;padding-top:12px;border-top:2px dashed var(--line);text-align:center;font-size:12px;color:var(--muted)}'
        . '@media print{body{background:#fff;padding:0}.bar{display:none}.rc{box-shadow:none;border:0;max-width:none}}'
        . '</style></head><body>'
        . '<div class="bar"><a href="' . $h($back) . '">← ' . $h($backText) . '</a><button type="button" onclick="window.print()">Print / Save as PDF</button></div>'
        . '<div class="rc"><div class="hd"><img src="' . $h($logo) . '" alt="" onerror="this.remove()"><h1>' . $h($hotel) . '</h1>' . $contact . '</div>'
        . '<div class="ttl">' . $h($title) . '</div><div class="no">' . $h($d['no']) . '</div><div class="when">' . $h($when) . '</div>'
        . '<div class="amt"><small>' . ($refund ? 'Amount refunded' : 'Amount received') . '</small><b>' . $amount . '</b></div>'
        . '<table>' . $rows . '</table><table class="sum">' . $sum . '</table>'
        . '<div class="ft">This receipt was generated automatically and is valid without a signature.<br>Thank you for staying with us.</div></div>'
        . '</body></html>';
}
