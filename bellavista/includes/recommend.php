<?php
/**
 * recommend.php - Smart Booking Assistant (rule-based, no external AI, no extra tables).
 *
 * It does NOT contain its own prices, capacities or availability rules. Everything comes from the same places the booking
 * uses, so the assistant and the booking form can never disagree:
 *   - units_all()   room types, rates, capacities (table `units`, editable by the Super Admin)
 *   - breakdown()   the price formula: (rate x nights) + additional-guest fee
 *   - free_count()  / validate()   numbered rooms free for the dates (ignores Cancelled / No-show, skips Under Maintenance)
 *
 * Public entry point:  smart_recommend(array $input): array     (throws ApiError for bad input)
 * Input keys: purpose ('stay'|'event'), in, out, px, budget (optional), type ('any'|'std'|'fam'), priority
 *             ('balanced'|'budget'|'space'), event_type (optional), flex (bool), rooms_px + room_out (event only: guests who also need rooms).
 * The Event Hall is only ever considered when purpose = 'event'; ordinary stays never get it.
 *
 * Read-only: it never writes to the database. The real booking is still made (and fully re-validated) by api.php?a=book.
 */
require_once __DIR__ . '/core.php';

const REC_MAX_NIGHTS = 30;          // longest stay the assistant will plan
const REC_MAX_GUESTS = 500;         // sanity limit for the input
const REC_DATE_SEARCH_DAYS = 21;    // how far (days earlier / later) to look for alternative dates
const REC_MAX_ALT_DATES = 3;
const REC_PRIORITIES = ['balanced', 'budget', 'space'];
const REC_TYPE_LABEL = ['std' => 'Standard Room', 'fam' => 'Family Room', 'hall' => 'Event Hall'];

/* ---------- small helpers ---------- */

function rec_peso(float $n): string
{
    return '₱' . number_format($n, fmod($n, 1.0) == 0.0 ? 0 : 2);
}
function rec_day(string $ymd): string
{
    return date('M j', strtotime($ymd));
}
function rec_s(int $n, string $one, string $many): string
{
    return $n . ' ' . ($n === 1 ? $one : $many);
}

/* ---------- 1. validate the input (server side; never trust the browser) ---------- */

function rec_clean(array $d): array
{
    $purpose = $d['purpose'] ?? 'stay';
    if (!in_array($purpose, ['stay', 'event'], true)) {
        throw new ApiError('Please choose an overnight stay or an event.');
    }
    $a = (string)($d['in'] ?? '');
    if (!date_ok($a)) {
        throw new ApiError($purpose === 'event' ? 'Please choose your event date.' : 'Please choose your check-in date.');
    }
    if ($a < date('Y-m-d')) {
        throw new ApiError($purpose === 'event' ? 'The event date cannot be in the past.' : 'Check-in cannot be in the past.');
    }
    if ($purpose === 'event') {
        $b = (new DateTime($a))->modify('+1 day')->format('Y-m-d');
    } else {
        $b = (string)($d['out'] ?? '');
        if (!date_ok($b)) {
            throw new ApiError('Please choose your check-out date.');
        }
        if ($b <= $a) {
            throw new ApiError('Check-out (12:00 NN) must be after check-in (2:00 PM). Minimum stay is 1 night.');
        }
    }
    $n = (int)(new DateTime($a))->diff(new DateTime($b))->days;
    if ($n > REC_MAX_NIGHTS) {
        throw new ApiError('The assistant plans stays of up to ' . REC_MAX_NIGHTS . ' nights. For a longer stay please contact the front desk.');
    }
    $px = filter_var($d['px'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => REC_MAX_GUESTS]]);
    if ($px === false) {
        throw new ApiError('Please enter the number of guests (1 or more).');
    }
    $budget = null;
    if (isset($d['budget']) && $d['budget'] !== '' && $d['budget'] !== null) {
        $budget = filter_var($d['budget'], FILTER_VALIDATE_FLOAT);
        if ($budget === false || $budget <= 0 || $budget > 10000000) {
            throw new ApiError('Enter your budget as a number greater than 0, or leave it empty.');
        }
        $budget = (float)$budget;
    }
    $type = $d['type'] ?? 'any';
    if (!in_array($type, ['any', 'std', 'fam'], true)) {
        throw new ApiError('Unknown accommodation type.');
    }
    $prio = $d['priority'] ?? 'balanced';
    if (!in_array($prio, REC_PRIORITIES, true)) {
        throw new ApiError('Unknown preference.');
    }
    $et = (string)($d['event_type'] ?? '');
    if ($et !== '' && !in_array($et, EVENT_TYPES, true)) {
        throw new ApiError('Unknown event type.');
    }
    // Event only: will some guests stay overnight? rooms_px = how many persons need a room (0 = no rooms), room_out = their check-out date
    $rpx = 0;
    $rout = $b;
    if ($purpose === 'event' && !empty($d['rooms_px'])) {
        $rpx = filter_var($d['rooms_px'], FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => REC_MAX_GUESTS]]);
        if ($rpx === false) {
            throw new ApiError('Please enter how many guests need a room (1 or more).');
        }
        $rout = (string)($d['room_out'] ?? '');
        if (!date_ok($rout) || $rout <= $a) {
            throw new ApiError('Room check-out (12:00 NN) must be after the event date.');
        }
        if ((int)(new DateTime($a))->diff(new DateTime($rout))->days > REC_MAX_NIGHTS) {
            throw new ApiError('The assistant plans stays of up to ' . REC_MAX_NIGHTS . ' nights. For a longer stay please contact the front desk.');
        }
    }
    return ['purpose' => $purpose, 'in' => $a, 'out' => $b, 'nights' => $n, 'px' => (int)$px, 'budget' => $budget,
            'type' => $purpose === 'event' ? 'any' : $type, 'priority' => $prio, 'event_type' => $et, 'flex' => !empty($d['flex']),
            'rooms_px' => (int)$rpx, 'room_out' => $rout];
}

/* ---------- 2. evaluate ONE room type / facility for the dates ---------- */

/**
 * Hard rules first (capacity, availability), then the price from the existing breakdown().
 * 'cost' is what the guest's budget is compared with: the effective price per night for a stay
 * (total / nights, so an additional-guest fee counts), or the whole price for an Event Hall day.
 */
function rec_state(array $u, string $a, string $b, int $px, ?float $budget): array
{
    $hall = $u['type'] === 'hall';
    $s = [
        'u' => $u, 'code' => $u['code'], 'type' => $u['type'], 'hall' => $hall, 'rate' => (float)$u['rate'],
        'max' => (int)$u['max_capacity'], 'fits' => $px >= 1 && $px <= (int)$u['max_capacity'],
        'free' => 0, 'available' => false, 'nights' => $hall ? 1 : (int)(new DateTime($a))->diff(new DateTime($b))->days,
        'total' => null, 'base' => null, 'extra' => 0.0, 'cost' => null, 'within' => null, 'diff' => null, 'room' => null,
    ];
    if (!$s['fits']) {
        return $s;                                           // never price or offer a room the group does not fit in
    }
    $p = breakdown($u['code'], $s['nights'], $px);           // existing price formula (throws only if capacity is wrong)
    $s['total'] = $p['total'];
    $s['base'] = $p['base'];
    $s['extra'] = $p['extra'];
    $s['cost'] = $hall ? $p['total'] : round($p['total'] / $s['nights'], 2);
    if ($budget !== null) {
        $s['within'] = $s['cost'] <= $budget + 0.005;
        $s['diff'] = round($s['cost'] - $budget, 2);
    }
    $s['free'] = free_count($u['code'], $a, $b);             // numbered rooms free (existing availability SQL)
    if ($s['free'] > 0) {
        // Same gate the booking itself uses. If it says no (or someone just took the last room), the room is not offered.
        try {
            $v = validate(['unit' => $u['code'], 'in' => $a, 'out' => $b, 'px' => $px,
                           'event_type' => 'Other', 'event_start' => sprintf('%02d:00', HALL_FIRST_START), 'ext' => 0]);
            $s['available'] = true;
            $s['total'] = $v['total'];                       // identical to what create() will store
            $s['base'] = $v['base'];
            $s['extra'] = $v['extra'];
            $s['cost'] = $hall ? $v['total'] : round($v['total'] / $s['nights'], 2);
        } catch (ApiError $e) {
            $s['available'] = false;
        }
    }
    return $s;
}

/** Can a smaller stay room (by maximum capacity) already hold this group? Then this bigger room is "more than needed". */
function rec_oversized(array $s, array $stayUnits, int $px): bool
{
    foreach ($stayUnits as $v) {
        if ((int)$v['max_capacity'] < $s['max'] && (int)$v['max_capacity'] >= $px) {
            return true;
        }
    }
    return false;
}

/* ---------- 3. score (only for rooms that already satisfy capacity + availability + budget) ---------- */

/**
 * 100 points: size fit 35 + budget closeness 35 + accommodation preference 20 + "what matters most" 10.
 *  - size: a right-sized room scores 25-35 (fuller is better); a room a smaller type could already hold scores 5-15.
 *  - budget: 15-35 the closer the cost is to the budget WITHOUT going over it (so it never just picks the cheapest). No budget = neutral 25.
 *  - preference: 20 if it is the type the guest asked for, 10 for everybody when no type was chosen, 0 otherwise.
 *  - priority: 'budget' rewards cost closest to budget, 'space' rewards spare capacity, 'balanced' gives 5 to all.
 */
function rec_score(array $s, array $q, bool $oversized): int
{
    $fill = $s['max'] > 0 ? $q['px'] / $s['max'] : 0;
    $size = ($oversized ? 5 : 25) + 10 * $fill;
    $ratio = ($q['budget'] !== null && $q['budget'] > 0) ? min(1, $s['cost'] / $q['budget']) : null;
    $bud = $ratio === null ? 25 : 15 + 20 * $ratio;
    $pref = $q['type'] === 'any' ? 10 : ($s['type'] === $q['type'] ? 20 : 0);
    $extra = 5;
    if ($q['priority'] === 'budget') {
        $extra = $ratio === null ? 5 : 10 * $ratio;
    } elseif ($q['priority'] === 'space') {
        $extra = 10 * (1 - $fill);
    }
    return (int)round($size + $bud + $pref + $extra);
}

/* ---------- 4. build one result card (everything the page shows comes from here) ---------- */

function rec_card(array $s, array $q, array $extra = []): array
{
    $hall = $s['hall'];
    $reasons = [];
    $tags = [];
    $label = REC_TYPE_LABEL[$s['type']] ?? $s['type'];
    $when = $hall ? rec_day($q['in']) : rec_day($q['in']) . ' – ' . rec_day($q['out']) . ' (' . rec_s($s['nights'], 'night', 'nights') . ')';
    if ($s['available']) {
        $reasons[] = 'Available ' . ($hall ? 'on ' : 'for ') . $when . ($hall ? '.' : '; ' . rec_s($s['free'], 'room', 'rooms') . ' of this type left.');
    }
    if ($s['fits']) {
        $reasons[] = 'Fits your ' . rec_s($q['px'], 'guest', 'guests') . ' (maximum ' . $s['max'] . ').';
    }
    if ($q['budget'] !== null && $s['cost'] !== null) {
        $per = $hall ? 'for the event' : 'per night';
        if ($s['within']) {
            $gap = $q['budget'] - $s['cost'];
            $reasons[] = rec_peso($s['cost']) . ' ' . $per . ' is within your ' . rec_peso($q['budget']) . ' budget' . ($gap > 0.005 ? ' (' . rec_peso($gap) . ' to spare).' : ' (right on your budget).');
            $tags[] = 'Within budget';
        } else {
            $reasons[] = rec_peso($s['cost']) . ' ' . $per . ' is ' . rec_peso($s['diff']) . ' over your ' . rec_peso($q['budget']) . ' budget.';
            $tags[] = 'Over budget';
        }
    }
    if ($s['extra'] > 0) {
        $reasons[] = 'Includes ' . rec_peso($s['extra']) . ' ' . ($hall ? 'for guests beyond ' . (int)$s['u']['base_capacity'] : 'additional-guest fee') . ($hall || !EXTRA_FEE_PER_NIGHT ? '' : ' per night') . ($hall ? '.' : (EXTRA_FEE_PER_NIGHT ? '.' : ' (charged once per reservation).'));
    }
    if (!$hall && $q['type'] !== 'any') {
        if ($s['type'] === $q['type']) {
            $reasons[] = 'Matches your preferred ' . $label . '.';
            $tags[] = 'Your preferred type';
        } else {
            $tags[] = 'Different type';
        }
    }
    if ($hall) {
        $reasons[] = 'The hall is charged per night (shown here for one night) with up to 40 guests.';
    }
    $book = ['unit' => $s['code'], 'in' => $q['in'], 'out' => $q['out'], 'px' => $q['px']];
    if ($hall && $q['event_type'] !== '') {
        $book['event_type'] = $q['event_type'];
    }
    return $extra + [
        'unit' => $s['code'], 'type' => $s['type'], 'type_label' => $label, 'rate' => $s['rate'],
        'rate_note' => 'per night',
        'max_capacity' => $s['max'], 'guests' => $q['px'], 'nights' => $s['nights'],
        'total' => $s['total'], 'per_night' => $hall ? null : $s['cost'], 'extra_fee_total' => $s['extra'],
        'rooms_left' => $s['free'], 'available' => $s['available'],
        'availability' => $s['available'] ? 'Available' : 'Not available',
        'tags' => $tags, 'reasons' => $reasons, 'book' => $book,
    ];
}

/* ---------- 5. explain why something does not work ---------- */

/** One plain sentence for a room type: capacity first, then availability, then budget. Null when nothing is wrong. */
function rec_why_not(array $states, array $q): ?string
{
    if (!$states) {
        return null;
    }
    $first = reset($states);
    $label = REC_TYPE_LABEL[$first['type']] ?? $first['code'];
    $plural = $first['hall'] ? 'The ' . $label : preg_replace('/Room$/', 'rooms', $label);
    $fits = array_filter($states, fn($s) => $s['fits']);
    if (!$fits) {
        $max = max(array_column($states, 'max'));
        return $plural . ($first['hall'] ? ' holds' : ' hold') . ' up to ' . $max . ' guests, and your group has ' . $q['px'] . '.';
    }
    $avail = array_filter($fits, fn($s) => $s['available']);
    if (!$avail) {
        return ($first['hall'] ? 'The Event Hall is' : 'All ' . preg_replace('/Room$/', 'rooms', $label) . ' are') . ' booked for ' . ($first['hall'] ? rec_day($q['in']) : rec_day($q['in']) . ' – ' . rec_day($q['out'])) . '.';
    }
    if ($q['budget'] !== null) {
        $ok = array_filter($avail, fn($s) => $s['within']);
        if (!$ok) {
            $low = min(array_column($avail, 'cost'));
            return $label . ' ' . ($first['hall'] ? 'costs' : 'costs about') . ' ' . rec_peso($low) . ($first['hall'] ? ' for the event' : ' per night') . ', which is ' . rec_peso($low - $q['budget']) . ' above your ' . rec_peso($q['budget']) . ' budget.';
        }
    }
    return null;
}

/* ---------- 6. alternative dates ---------- */

/**
 * Looks for the nearest dates (same length of stay) when one of the eligible rooms is free. Nearest first, earlier and later
 * alternately, never in the past. Uses the same availability + price code as everything else.
 * $eligible = room-type states (already known to fit the group and the budget).
 */
function rec_alt_dates(array $eligible, array $q): array
{
    $found = [];
    if (!$eligible) {
        return $found;
    }
    $len = $q['purpose'] === 'event' ? 1 : $q['nights'];
    $today = date('Y-m-d');
    for ($k = 1; $k <= REC_DATE_SEARCH_DAYS && count($found) < REC_MAX_ALT_DATES; $k++) {
        foreach ([$k, -$k] as $off) {
            $a2 = (new DateTime($q['in']))->modify(($off > 0 ? '+' : '') . $off . ' day')->format('Y-m-d');
            if ($a2 < $today) {
                continue;
            }
            $b2 = (new DateTime($a2))->modify('+' . $len . ' day')->format('Y-m-d');
            foreach ($eligible as $s) {
                $t = rec_state($s['u'], $a2, $b2, $q['px'], $q['budget']);
                if ($t['available'] && $t['within'] !== false) {
                    $found[] = ['unit' => $t['code'], 'type_label' => REC_TYPE_LABEL[$t['type']] ?? $t['code'], 'in' => $a2,
                                'out' => $q['purpose'] === 'event' ? $a2 : $b2, 'nights' => $t['nights'], 'total' => $t['total'], 'shift_days' => $off,
                                'label' => $q['purpose'] === 'event' ? rec_day($a2) : rec_day($a2) . ' – ' . rec_day($b2)];
                    break;
                }
            }
            if (count($found) >= REC_MAX_ALT_DATES) {
                break;
            }
        }
    }
    return $found;
}

/* ---------- 6b. several rooms for a group that no single room can hold ---------- */

const REC_MAX_ROOMS = MAX_ROOMS_PER_BOOKING;   // same limit as the booking form ("+ Add another room")

/** Splits the guests over the chosen rooms (as evenly as possible, never above a room's maximum). Null if impossible. */
function rec_split(array $slots, int $px): ?array
{
    $k = count($slots);
    $g = array_fill(0, $k, intdiv($px, $k));
    for ($i = 0; $i < $px % $k; $i++) {
        $g[$i]++;
    }
    foreach ($slots as $i => $u) {
        if ($g[$i] > (int)$u['max_capacity']) {                 // uneven rooms: fill the big ones first instead
            $left = $px;
            foreach ($slots as $j => $v) {
                $g[$j] = min((int)$v['max_capacity'], $left - ($k - $j - 1));
                $left -= $g[$j];
            }
            return $left === 0 && min($g) >= 1 ? $g : null;
        }
    }
    return min($g) >= 1 ? $g : null;
}

/**
 * Groups bigger than the largest room: suggest 2+ rooms booked together for the same dates (the booking form already supports this).
 * Prices every room with breakdown() and confirms each one with validate(), so the total equals what the booking will store.
 */
function rec_multi(array $q, array $stay, bool $useBase = false): array
{
    if ($useBase) {   // 'more rooms' option: fill each room only up to the guests its base rate covers, so nobody pays an extra-guest fee
        $stay = array_map(fn($u) => ['max_capacity' => (int)$u['base_capacity']] + $u, $stay);
    }
    $px = $q['px'];
    $maxCap = max(array_column($stay, 'max_capacity'));
    $minRooms = (int)ceil($px / $maxCap);
    $notes = [];
    if ($minRooms > REC_MAX_ROOMS) {
        $notes[] = 'A group of ' . $px . ' needs more than ' . REC_MAX_ROOMS . ' rooms, which is the most one online booking can hold. Please contact the front desk, or choose "Event or gathering" for the Event Hall.';
        return rec_result($q, 'This group is too large for one online room booking.', [], [], [], $notes);
    }
    $pools = ['mixed' => [], 'std' => [], 'fam' => []];      // numbered rooms still free, largest rooms first
    $units = $stay;
    uasort($units, fn($x, $y) => [(int)$y['max_capacity'], (float)$x['rate'], $x['code']] <=> [(int)$x['max_capacity'], (float)$y['rate'], $y['code']]);
    foreach ($units as $code => $u) {
        for ($i = free_count($code, $q['in'], $q['out']); $i > 0; $i--) {
            $pools['mixed'][] = $u;
            if (isset($pools[$u['type']])) {
                $pools[$u['type']][] = $u;
            }
        }
    }
    $plans = [];
    foreach ($pools as $pool) {
        $cum = 0;
        $kMin = count($pool) + 1;                             // fewest rooms of THIS pool that can hold the group (largest first)
        foreach ($pool as $n => $v) {
            $cum += (int)$v['max_capacity'];
            if ($cum >= $px) {
                $kMin = $n + 1;
                break;
            }
        }
        $kMin = max(2, $kMin);                                // this function is only for rooms booked together
        for ($k = $kMin; $k <= min(REC_MAX_ROOMS, $kMin + 1); $k++) {
            $pick = array_slice($pool, 0, $k);
            if (count($pick) < $k || array_sum(array_column($pick, 'max_capacity')) < $px) {
                continue;
            }
            if ($k > 1 && array_sum(array_column(array_slice($pick, 0, $k - 1), 'max_capacity')) >= $px) {
                continue;   // the other rooms already hold everybody: never add a room just to put one or two guests in it
            }
            $g = rec_split($pick, $px);
            if (!$g) {
                continue;
            }
            $sig = implode('+', array_map(fn($u, $n) => $u['code'] . ':' . $n, $pick, $g));
            if (isset($plans[$sig])) {
                continue;
            }
            try {                                                 // price + availability through the booking's own functions
                $total = 0.0;
                $taken = [];
                $rooms = [];
                foreach ($pick as $i => $u) {
                    $v = validate(['unit' => $u['code'], 'in' => $q['in'], 'out' => $q['out'], 'px' => $g[$i]], $taken);
                    $taken[] = $v['room'];
                    $total += $v['total'];
                    $rooms[] = ['unit' => $u['code'], 'px' => $g[$i], 'type_label' => REC_TYPE_LABEL[$u['type']] ?? $u['code'], 'rate' => (float)$u['rate'], 'total' => $v['total']];
                }
            } catch (ApiError $e) {
                continue;
            }
            $per = round($total / $q['nights'], 2);
            $pref = $q['type'] !== 'any' && count(array_filter($pick, fn($u) => $u['type'] !== $q['type'])) === 0;   // every room is the preferred type
            $plans[$sig] = ['rooms' => $rooms, 'total' => round($total, 2), 'per' => $per, 'k' => $k, 'pref' => $pref,
                            'within' => $q['budget'] === null ? null : $per <= $q['budget'] + 0.005, 'sig' => $sig];
        }
    }
    $ok = array_filter($plans, fn($p) => $p['within'] !== false);
    $over = array_filter($plans, fn($p) => $p['within'] === false);
    if ($q['type'] !== 'any' && array_filter($ok, fn($p) => $p['pref'])) {   // e.g. 7 guests who want Family Rooms: offer Family Rooms only
        $ok = array_filter($ok, fn($p) => $p['pref']);
    }
    $rank = fn($x, $y) => [$x['k'], $q['budget'] !== null ? -$x['per'] : $x['per'], $x['sig']] <=> [$y['k'], $q['budget'] !== null ? -$y['per'] : $y['per'], $y['sig']];
    usort($ok, $rank);
    usort($over, fn($x, $y) => [$x['per'], $x['k'], $x['sig']] <=> [$y['per'], $y['k'], $y['sig']]);

    $card = function (array $p, array $extra) use ($q, $useBase, $maxCap) {
        $cnt = array_count_values(array_map(fn($r) => $r['unit'], $p['rooms']));
        $names = implode(' + ', array_map(fn($u, $n) => $n > 1 ? unit_name($u) . ' × ' . $n : unit_name($u), array_keys($cnt), $cnt));
        $reasons = ['Book ' . $p['k'] . ' rooms together for the same dates: ' . implode(', ', array_map(fn($r) => unit_name($r['unit']) . ' (' . rec_s($r['px'], 'guest', 'guests') . ')', $p['rooms'])) . '.',
                    $useBase ? 'Every guest is covered by the room rates, so there is no additional-guest fee.' : ($q['px'] > $maxCap ? 'No single room holds ' . rec_s($q['px'], 'guest', 'guests') . '; together these fit all of them.' : 'No single room is available for ' . rec_s($q['px'], 'guest', 'guests') . ' that fits your requirements; together these rooms fit all of them.'),
                    'All rooms are free for ' . rec_day($q['in']) . ' – ' . rec_day($q['out']) . ' (' . rec_s($q['nights'], 'night', 'nights') . ').'];
        $tags = [$p['k'] . ' rooms'];
        if ($q['budget'] !== null) {
            if ($p['within']) {
                $reasons[] = rec_peso($p['per']) . ' per night for all rooms is within your ' . rec_peso($q['budget']) . ' budget.';
                $tags[] = 'Within budget';
            } else {
                $reasons[] = rec_peso($p['per']) . ' per night for all rooms is ' . rec_peso($p['per'] - $q['budget']) . ' over your ' . rec_peso($q['budget']) . ' budget.';
                $tags[] = 'Over budget';
            }
        }
        $reasons[] = 'Each room is its own reservation, paid together in one go.';
        $first = $p['rooms'][0];
        return $extra + ['unit' => $names, 'type' => 'multi', 'type_label' => $p['k'] . ' rooms booked together', 'rate' => null, 'rate_note' => '',
            'max_capacity' => array_sum(array_map(fn($r) => (int)(units_all()[$r['unit']]['max_capacity']), $p['rooms'])), 'guests' => $q['px'],
            'nights' => $q['nights'], 'total' => $p['total'], 'per_night' => $p['per'], 'rooms' => $p['rooms'], 'rooms_left' => null,
            'available' => true, 'availability' => 'Available', 'rank' => $extra['rank'] ?? null, 'score' => null, 'tags' => $tags, 'reasons' => $reasons,
            'book' => ['unit' => $first['unit'], 'in' => $q['in'], 'out' => $q['out'], 'px' => $first['px'],
                       'rooms' => array_map(fn($r) => ['unit' => $r['unit'], 'px' => $r['px']], $p['rooms'])]];
    };
    $matches = [];
    foreach (array_slice($ok, 0, 3) as $i => $p) {
        $matches[] = $card($p, ['rank' => $i + 1, 'badge' => $i === 0 ? 'Best combination' : 'Also a good fit']);
    }
    $alts = [];
    if (!$matches) {
        foreach (array_slice($over, 0, 2) as $p) {
            $alts[] = $card($p, ['rank' => null, 'badge' => 'Over budget']);
        }
        $notes[] = $plans ? 'The cheapest way to fit ' . rec_s($px, 'guest', 'guests') . ' costs ' . rec_peso(min(array_column($plans, 'per'))) . ' per night, above your ' . rec_peso((float)$q['budget']) . ' budget.'
                          : 'There are not enough free rooms for ' . rec_s($px, 'guest', 'guests') . ' on those dates.';
    }
    $head = $matches ? ($useBase ? 'Or book more rooms (no extra-guest fee): ' : ($px > $maxCap ? 'No single room holds ' . rec_s($px, 'guest', 'guests') . ', so we put together ' : 'No single room works for ' . rec_s($px, 'guest', 'guests') . ', so we put together ')) . rec_s(count($matches), 'combination', 'combinations') . ' of rooms for ' . rec_day($q['in']) . ' – ' . rec_day($q['out']) . '.'
                     : 'No combination of rooms matches all of your requirements.';
    return rec_result($q, $head, $matches, $alts, [], $notes);
}

/* ---------- 7. overnight stays ---------- */

function rec_stay(array $q, array $units): array
{
    $stay = array_filter($units, fn($u) => $u['type'] !== 'hall');   // the Event Hall is never offered for an ordinary stay
    if (!$stay) {
        throw new ApiError('No rooms are set up yet.');
    }
    $states = [];
    foreach ($stay as $code => $u) {
        $states[$code] = rec_state($u, $q['in'], $q['out'], $q['px'], $q['budget']);
    }
    if (!array_filter($states, fn($s) => $s['fits'])) {      // more guests than any single room holds: suggest rooms booked together
        return rec_multi($q, $stay);
    }
    $ok = fn($s) => $s['fits'] && $s['available'] && $s['within'] !== false;

    // rank the rooms that satisfy everything: score, then the type with more free rooms, then name
    $good = [];
    foreach ($states as $s) {
        if ($ok($s)) {
            $s['score'] = rec_score($s, $q, rec_oversized($s, $stay, $q['px']));
            $s['over'] = rec_oversized($s, $stay, $q['px']);
            $good[] = $s;
        }
    }
    // A guest who chose a type (e.g. Family Room) is recommended THAT type. A smaller type can fit the group better on size alone,
    // so without this a 2-guest family-room request would be answered with Standard rooms. Other types only appear when the
    // preferred type cannot be offered (capacity / booked / over budget); the notes and headline then say so.
    if ($q['type'] !== 'any' && array_filter($good, fn($s) => $s['type'] === $q['type'])) {
        $good = array_values(array_filter($good, fn($s) => $s['type'] === $q['type']));
        foreach ($good as $i => $s) {
            $good[$i]['over'] = false;                           // they asked for this type on purpose: not an "upgrade", no "more space than needed"
        }
    }
    usort($good, fn($x, $y) => [$y['score'], $y['free'], $x['code']] <=> [$x['score'], $x['free'], $y['code']]);

    $matches = [];
    $mostRoom = $good ? max(array_map(fn($s) => $s['max'] - $q['px'], $good)) : 0;
    foreach ($good as $i => $s) {
        $c = rec_card($s, $q, ['rank' => $i + 1, 'score' => $s['score'],
                               'badge' => $i === 0 ? 'Best match' : ($s['over'] ? 'Upgrade option' : 'Also a good fit')]);
        if ($s['over']) {
            $c['reasons'][] = 'More space than a group of ' . $q['px'] . ' needs.';
        }
        if ($q['priority'] === 'space' && $s['max'] - $q['px'] === $mostRoom && count($good) > 1) {
            $c['tags'][] = 'Most space';
        }
        $matches[] = $c;
    }

    // why the guest's preferred type could not be used
    $notes = [];
    $prefMissed = false;
    if ($q['type'] !== 'any') {
        $ofType = array_filter($states, fn($s) => $s['type'] === $q['type']);
        $prefMissed = !array_filter($ofType, $ok);
        if ($prefMissed && ($w = rec_why_not($ofType, $q))) {
            $notes[] = $w;
        }
    }

    // nothing satisfies everything: explain, and offer the rooms that only fail the budget (never rooms that fail capacity or availability)
    $alts = [];
    if (!$matches) {
        $over = array_filter($states, fn($s) => $s['fits'] && $s['available'] && $s['within'] === false);
        usort($over, fn($x, $y) => [$x['cost'], $x['code']] <=> [$y['cost'], $y['code']]);
        $seen = [];
        foreach ($over as $s) {
            if (count($alts) >= 3 || isset($seen[$s['type']])) {
                continue;                                    // one card per type is enough (Amethyst/Emerald/Sapphire are the same price)
            }
            $seen[$s['type']] = 1;
            $alts[] = rec_card($s, $q, ['badge' => 'Over budget', 'rank' => null, 'score' => null]);
        }
        if (!$notes) {
            $maxStay = max(array_column($stay, 'max_capacity'));
            if ($q['px'] > $maxStay) {
                $notes[] = 'No single room holds ' . $q['px'] . ' guests (our largest rooms hold ' . $maxStay . '). You can book several rooms in one reservation, or choose "Event or gathering" for the Event Hall.';
            } elseif (!array_filter($states, fn($s) => $s['fits'] && $s['available'])) {
                $notes[] = 'Every room that fits ' . rec_s($q['px'], 'guest', 'guests') . ' is booked for ' . rec_day($q['in']) . ' – ' . rec_day($q['out']) . '.';
            } elseif ($q['budget'] !== null) {
                $low = min(array_map(fn($s) => $s['cost'], array_filter($states, fn($s) => $s['fits'] && $s['available'])));
                $notes[] = 'The lowest available price for ' . rec_s($q['px'], 'guest', 'guests') . ' is ' . rec_peso($low) . ' per night, ' . rec_peso($low - $q['budget']) . ' above your ' . rec_peso($q['budget']) . ' budget.';
            }
        }
    }

    // alternative dates: when nothing fits, when the preferred type is unavailable, or when the guest said they are flexible
    $dates = [];
    if (!$matches || $prefMissed || $q['flex']) {
        $elig = array_filter($states, fn($s) => $s['fits'] && $s['within'] !== false && ($q['type'] === 'any' || $s['type'] === $q['type']));
        if (!$elig) {
            $elig = array_filter($states, fn($s) => $s['fits'] && $s['within'] !== false);
        }
        $order = [];
        foreach ($elig as $s) {
            $order[] = $s + ['sc' => rec_score($s, $q, rec_oversized($s, $stay, $q['px']))];
        }
        usort($order, fn($x, $y) => [$y['sc'], $x['code']] <=> [$x['sc'], $y['code']]);
        $dates = rec_alt_dates($order, $q);
        if (!$dates && $elig && (!$matches || $prefMissed)) {   // dates cannot fix a group that does not fit or a budget that is too low
            $notes[] = 'We could not find free dates within ' . REC_DATE_SEARCH_DAYS . ' days of your stay for these requirements.';
        }
    }

    $n = $q['nights'];
    if ($matches) {
        $head = 'We found ' . rec_s(count($matches), 'room', 'rooms') . ' for ' . rec_s($q['px'], 'guest', 'guests') . ', ' . rec_day($q['in']) . ' – ' . rec_day($q['out']) . ' (' . rec_s($n, 'night', 'nights') . ').';
        if (!$prefMissed && $q['type'] !== 'any') {
            $head = 'Your preferred ' . (REC_TYPE_LABEL[$q['type']] ?? '') . ' is available. ' . $head;
        }
        if ($prefMissed) {
            $head = 'Your preferred ' . (REC_TYPE_LABEL[$q['type']] ?? '') . ' does not work for these requirements, so here are the best alternatives. ' . $head;
        }
    } else {
        $head = 'No room matches all of your requirements.' . ($alts ? ' Here are the closest alternatives.' : '') . ($dates ? ' You can also try nearby dates.' : '');
    }
    $res = rec_result($q, $head, $matches, $alts, $dates, $notes);
    if (!$matches && $q['px'] >= 2) {                         // no single room works (booked / over budget): try several rooms together
        $multi = rec_multi($q, $stay);
        if ($multi['matches']) {
            $multi['notes'] = array_values(array_unique(array_merge($notes, $multi['notes'])));
            $multi['alt_dates'] = $dates;
            $multi['alternatives'] = [];
            return $multi;
        }
    }
    $baseMax = max(array_map(fn($u) => (int)$u['base_capacity'], $stay));
    if ($q['px'] > $baseMax && array_filter($states, fn($s) => $s['fits'])) {   // bigger than any base rate: let the guest choose
        $res = rec_merge_options($res, rec_multi($q, $stay, true), $q);
    }
    return $res;
}

/**
 * Group bigger than a room's base capacity (e.g. 6+ guests): show BOTH ways to do it, each card tagged with 'option':
 *   'extra' = keep one room and pay the additional-guest fee   |   'rooms' = book more rooms so every guest is in the base rate.
 * $single = the normal one-room result, $multi = rec_multi(..., true). The front end groups the cards by 'option'.
 */
function rec_merge_options(array $single, array $multi, array $q): array
{
    foreach (['matches', 'alternatives'] as $k) {
        foreach ($single[$k] as $i => $c) {
            $single[$k][$i]['option'] = 'extra';
        }
        foreach ($multi[$k] as $i => $c) {
            $multi[$k][$i]['option'] = 'rooms';
        }
    }
    if (!$single['matches'] && !$multi['matches']) {
        return $single;                                       // neither works: keep the explanation of the normal result
    }
    $single['matches'] = array_merge($single['matches'], $multi['matches']);
    $single['alternatives'] = array_merge($single['alternatives'], $multi['alternatives']);
    $single['notes'] = array_values(array_unique(array_merge($single['notes'], $multi['notes'])));
    $single['options'] = true;
    $single['headline'] = 'Your group of ' . rec_s($q['px'], 'guest', 'guests') . ' is more than one room\'s regular rate covers. Choose: stay together in one room and pay for the extra guests, or book more rooms.';
    return $single;
}

/* ---------- 8. events and gatherings (Event Hall only) ---------- */

function rec_event(array $q, array $units): array
{
    $hall = null;
    foreach ($units as $u) {
        if ($u['type'] === 'hall') {
            $hall = $u;
            break;
        }
    }
    if (!$hall) {
        throw new ApiError('The Event Hall is not set up yet.');
    }
    $s = rec_state($hall, $q['in'], $q['out'], $q['px'], $q['budget']);
    $matches = [];
    $alts = [];
    $notes = [];
    $dates = [];
    if ($s['fits'] && $s['available'] && $s['within'] !== false) {
        $s['score'] = null;
        $matches[] = rec_card($s, $q, ['rank' => 1, 'score' => null, 'badge' => 'Best match']);
    } else {
        if ($w = rec_why_not([$s['code'] => $s], $q)) {
            $notes[] = $w;
        }
        if ($s['fits'] && $s['available'] && $s['within'] === false) {
            $alts[] = rec_card($s, $q, ['badge' => 'Over budget', 'rank' => null, 'score' => null]);
        }
        if ($s['fits'] && $s['within'] !== false) {                         // dates can only help when the hall fits the group and the budget
            $dates = rec_alt_dates([$s], $q);
            if (!$dates) {
                $notes[] = 'We could not find a free date within ' . REC_DATE_SEARCH_DAYS . ' days of ' . rec_day($q['in']) . '.';
            }
        }
        if (!$s['fits']) {
            $notes[] = 'For bigger groups, please contact the front desk about arrangements for more than ' . $s['max'] . ' guests.';
        }
    }
    if ($matches && $q['flex']) {
        $dates = rec_alt_dates([$s], $q);
    }
    $head = $matches ? 'The Event Hall is available on ' . rec_day($q['in']) . ' for ' . rec_s($q['px'], 'guest', 'guests') . '.'
                     : 'The Event Hall cannot be booked as requested.' . ($alts ? ' Here is what it would cost.' : '') . ($dates ? ' You can also try nearby dates.' : '');
    $res = rec_result($q, $head, $matches, $alts, $dates, $notes);
    if ($q['rooms_px'] > 0 && $matches) {
        $res['rooms_result'] = rec_event_rooms($q, $units, $matches[0]);
    }
    return $res;
}

/**
 * Event guests who want to stay overnight: the same room logic as an ordinary stay (one room, or several), for the event date until
 * room_out. Every card's 'book' payload carries the hall AND the chosen room(s), so one tap fills the whole booking form.
 */
function rec_event_rooms(array $q, array $units, array $hallCard): array
{
    $nights = (int)(new DateTime($q['in']))->diff(new DateTime($q['room_out']))->days;
    $rq = ['purpose' => 'stay', 'in' => $q['in'], 'out' => $q['room_out'], 'nights' => $nights, 'px' => $q['rooms_px'], 'budget' => null,
           'type' => 'any', 'priority' => 'balanced', 'event_type' => '', 'flex' => false];
    $r = rec_stay($rq, $units);
    foreach (['matches', 'alternatives'] as $k) {
        foreach ($r[$k] as $i => $c) {
            $rooms = isset($c['rooms']) ? array_map(fn($x) => ['unit' => $x['unit'], 'px' => $x['px']], $c['rooms'])
                                        : [['unit' => $c['unit'], 'px' => $q['rooms_px']]];
            $book = $hallCard['book'] + ['stay_rooms' => $rooms, 'room_out' => $q['room_out']];
            $r[$k][$i]['book'] = $book;
            $r[$k][$i]['with_hall'] = true;
            $r[$k][$i]['reasons'][] = 'Together with the Event Hall (' . rec_peso((float)$hallCard['total']) . ') the total is ' . rec_peso((float)$hallCard['total'] + (float)$c['total']) . '.';
            $r[$k][$i]['combined_total'] = round((float)$hallCard['total'] + (float)$c['total'], 2);
        }
    }
    $r['room_nights'] = $nights;
    $r['room_px'] = $q['rooms_px'];
    return $r;
}

/* ---------- 9. the answer sent to the page ---------- */

function rec_result(array $q, string $headline, array $matches, array $alts, array $dates, array $notes): array
{
    return [
        'ok' => true,
        'query' => ['purpose' => $q['purpose'], 'in' => $q['in'], 'out' => $q['out'], 'nights' => $q['nights'], 'px' => $q['px'],
                    'budget' => $q['budget'], 'type' => $q['type'], 'priority' => $q['priority'], 'event_type' => $q['event_type']],
        'headline' => $headline,
        'matches' => $matches,
        'alternatives' => $alts,
        'alt_dates' => $dates,
        'notes' => array_values(array_unique($notes)),
    ];
}

/** Entry point. Needs the global $pdo (api/config.php creates it with bv_pdo()). */
function smart_recommend(array $input): array
{
    $q = rec_clean($input);
    $units = units_all();
    return $q['purpose'] === 'event' ? rec_event($q, $units) : rec_stay($q, $units);
}
