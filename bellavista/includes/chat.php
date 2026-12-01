<?php
/**
 * chat.php - customer service chat shared by the guest website (api/) and the admin portal (admin/).
 *
 * How it works
 *   1. A visitor opens the chat bubble on the website. Each visitor has ONE conversation (thread), found by a secret
 *      token kept in their browser (or by their account when they are logged in).
 *   2. The automatic assistant answers first, using live rates and rules from the database (no external service needed).
 *      OPTIONAL: put an Anthropic API key in CHAT_AI_KEY (api/config.php) and replies are written by AI instead,
 *      still limited to the hotel's facts. If the AI is off or fails, the rule-based answers are used.
 *   3. "Talk to a staff member" (or typing "staff") hands the thread to the front desk: the bot goes quiet, staff are
 *      notified, and they reply from Admin portal > Chat. Staff can hand it back to the assistant at any time.
 * Needs the tables chat_threads and chat_messages (sql/bellavista.sql, or sql/upgrade.sql on an older database).
 */

const CHAT_MAX_LEN = 500;          // characters per message
const CHAT_FLOOD_PER_MIN = 20;     // messages per minute from one connection

// Chat expiration: keeps chat_threads / chat_messages small. Change the numbers to keep chats longer or shorter.
const CHAT_EMPTY_KEEP_DAYS = 1;    // a chat where the visitor never wrote anything (only opened the bubble) is deleted after this many days
const CHAT_BOT_KEEP_DAYS   = 3;    // a chat answered only by the automatic assistant is deleted after this many days without a new message
const CHAT_STAFF_KEEP_DAYS = 30;   // a chat that staff took part in is deleted after this many days without a new message
const CHAT_MAX_MESSAGES    = 150;  // most messages kept in one chat (the oldest are deleted first)

/** Find a thread by its secret token (or, for a logged-in guest without a token, their latest thread). */
function chat_find(string $token, ?int $customerId): ?array
{
    global $pdo;
    if (preg_match('/^[a-f0-9]{32}$/', $token)) {
        $s = $pdo->prepare('SELECT * FROM chat_threads WHERE token=?');
        $s->execute([$token]);
        if ($t = $s->fetch()) {
            return $t;
        }
    }
    if ($customerId) {
        $s = $pdo->prepare('SELECT * FROM chat_threads WHERE customer_id=? ORDER BY last_at DESC LIMIT 1');
        $s->execute([$customerId]);
        return $s->fetch() ?: null;
    }
    return null;
}

/** Create a new thread, welcome message included. */
function chat_create(?array $cust): array
{
    global $pdo;
    $token = bin2hex(random_bytes(16));
    $pdo->prepare('INSERT INTO chat_threads(token,customer_id,guest_name,guest_email) VALUES(?,?,?,?)')
        ->execute([$token, $cust['id'] ?? null, $cust['name'] ?? 'Website visitor', $cust['email'] ?? null]);
    $t = chat_find($token, null);
    chat_welcome($t, $cust);
    return $t;
}

/** The first message of a chat (also added again when an old chat's messages have expired). */
function chat_welcome(array $t, ?array $cust): void
{
    $hi = $cust ? 'Hi ' . explode(' ', trim($cust['name']))[0] . '! ' : 'Hi there! ';
    chat_add((int)$t['id'], 'bot', $hi . "I'm the Bella Vista assistant. Ask me about rooms and rates, booking, payments, check-in and check-out, room service or events. If you'd rather talk to a person, tap “Talk to a staff member”.");
}

/**
 * Delete old chats so the database does not grow with every conversation. Called by the once-a-minute housekeeping job.
 * Messages go with their chat (ON DELETE CASCADE). Chats still waiting for a staff reply are never deleted early.
 */
function chat_purge(PDO $pdo): void
{
    try {
        // 1) the visitor only opened the bubble and never wrote anything
        $pdo->exec("DELETE t FROM chat_threads t WHERE t.last_at < (NOW() - INTERVAL " . CHAT_EMPTY_KEEP_DAYS . " DAY)
                     AND NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = t.id AND m.sender = 'guest')");
        // 2) only the automatic assistant took part
        $pdo->exec("DELETE t FROM chat_threads t WHERE t.last_at < (NOW() - INTERVAL " . CHAT_BOT_KEEP_DAYS . " DAY)
                     AND t.mode = 'bot'
                     AND NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = t.id AND m.sender = 'staff')");
        // 3) everything else, once it has been quiet long enough
        $pdo->exec("DELETE FROM chat_threads WHERE last_at < (NOW() - INTERVAL " . CHAT_STAFF_KEEP_DAYS . " DAY)");
    } catch (Throwable $e) {
        error_log('[bellavista] chat purge failed: ' . $e->getMessage());
    }
}

/** Keep only the newest CHAT_MAX_MESSAGES messages of one chat. */
function chat_trim(int $threadId): void
{
    global $pdo;
    try {
        $s = $pdo->prepare('SELECT id FROM chat_messages WHERE thread_id=? ORDER BY id DESC LIMIT 1 OFFSET ' . (int)CHAT_MAX_MESSAGES);
        $s->execute([$threadId]);
        if ($cut = $s->fetchColumn()) {
            $pdo->prepare('DELETE FROM chat_messages WHERE thread_id=? AND id<=?')->execute([$threadId, $cut]);
        }
    } catch (Throwable $e) {
        error_log('[bellavista] chat trim failed: ' . $e->getMessage());
    }
}

function chat_add(int $threadId, string $sender, string $body, ?string $staffName = null): int
{
    global $pdo;
    $pdo->prepare('INSERT INTO chat_messages(thread_id,sender,staff_name,body) VALUES(?,?,?,?)')
        ->execute([$threadId, $sender, $staffName, mb_substr($body, 0, 1500)]);
    $id = (int)$pdo->lastInsertId();
    $pdo->prepare('UPDATE chat_threads SET last_at=NOW() WHERE id=?')->execute([$threadId]);
    if ($id % 20 === 0) {
        chat_trim($threadId);   // now and then, so no single chat grows without limit
    }
    return $id;
}

/** Messages after id $after (what the guest or the staff screen has not seen yet). */
function chat_messages(int $threadId, int $after = 0): array
{
    global $pdo;
    $s = $pdo->prepare('SELECT id,sender,staff_name,body,created_at FROM chat_messages WHERE thread_id=? AND id>? ORDER BY id LIMIT 200');
    $s->execute([$threadId, $after]);
    return $s->fetchAll();
}

/** Hand the conversation to the front desk and tell the staff. */
function chat_handoff(array $t, string $why = ''): void
{
    global $pdo;
    if ($t['mode'] === 'staff') {
        return;
    }
    $pdo->prepare("UPDATE chat_threads SET mode='staff', status='open' WHERE id=?")->execute([$t['id']]);
    chat_add((int)$t['id'], 'bot', "I've asked our front desk to join this chat. A staff member will reply here as soon as possible. You can keep typing; they'll see everything." . ($t['customer_id'] ? '' : ' (Tip: log in so we can see your booking.)'));
    notify('chat', 'Guest wants to chat with staff', ($t['guest_name'] ?: 'A visitor') . ($why !== '' ? ': ' . mb_substr($why, 0, 150) : ''));
}

/** True when the visitor is asking for a person. */
function chat_wants_human(string $text): bool
{
    return (bool)preg_match('/\b(human|real person|staff|agent|receptionist|front ?desk|representative|operator|customer service|talk to (a |an )?(person|someone)|speak to (a |an )?(person|someone))\b/i', $text);
}

function chat_peso($n): string
{
    return '₱' . number_format((float)$n, 0);
}

/** Hotel facts used by both the rule-based answers and the AI prompt (live from the database). */
function chat_facts(): string
{
    $u = units_all();
    $std = $u['Amethyst'] ?? null;
    $fam = $u['Diamond'] ?? null;
    $hall = $u['Event Hall'] ?? null;
    $l = [];
    $l[] = 'Bella Vista Hotel & Events Place: eco-chic boutique hotel and events venue at the scenic foothills. Open Monday to Sunday.';
    $l[] = 'Check-in 2:00 PM, check-out 12:00 NN.';
    if ($std) {
        $l[] = "Standard Rooms (Amethyst = Room A, Emerald = Room B, Sapphire = Room C): {$std['base_capacity']}-{$std['max_capacity']} guests, " . chat_peso($std['rate']) . ' per night, +' . chat_peso($std['extra_fee']) . ' for the 3rd guest (charged once per stay).';
    }
    if ($fam) {
        $l[] = "Family Rooms (Diamond = FR1, Ruby = FR2, Opal = FR3): up to {$fam['base_capacity']} guests included, " . chat_peso($fam['rate']) . ' per night' . ((float)$fam['extra_fee'] > 0 ? ', +' . chat_peso($fam['extra_fee']) . " per extra guest up to {$fam['max_capacity']}" : '') . '.';
    }
    if ($hall) {
        $l[] = 'Event Hall: ' . chat_peso($hall['rate']) . ' per night with 30 guests included, +' . chat_peso($hall['extra_fee']) . ' per extra guest (maximum ' . $hall['max_capacity'] . ' guests). Check-in 2:00 PM, check-out 12:00 NN.';
    }
    $l[] = 'Booking: log in or sign up on the website, choose room, dates and guests, then pay a downpayment of ' . dp() . '% by QR / bank transfer and send the reference number; staff verify it and the booking is confirmed. The room number is shown once confirmed.';
    $l[] = 'Unpaid online bookings are released after ' . HOLD_HOURS . ' hours.';
    $l[] = 'PAYMENT RULES: the remaining ROOM balance is paid in full AT CHECK-IN at the front desk (guests cannot be checked in until it is paid). ROOM-SERVICE charges must be paid BEFORE CHECK-OUT: guests can pay them online (My bookings > Pay balance online, or Room Service page) or at the front desk. The front desk cannot complete check-out until room service is paid.';
    $l[] = 'Cancellation: cancelling less than 3 days before check-in is non-refundable. Guests can change dates up to 3 days before check-in (My bookings > Change dates).';
    $l[] = 'Room service (food, cleaning, towels, toiletries, pillows, maintenance) is for checked-in guests; food is charged to the room bill.';
    $l[] = 'Facilities: Lobby Lounge 6AM-10PM, Restaurant 6AM-9PM, Infinity Pool 7AM-9PM (free for guests), fitness gym, tennis court, billiards lounge, firepit lounge.';
    $l[] = 'Rules: no smoking in rooms (P2,000 fine), quiet hours after 10:00 PM, guests are billed for damage to property.';
    return implode("\n", $l);
}

/** A guest's own bookings with what is still owed, as plain text (empty string when none or not logged in). */
function chat_my_bookings(?array $cust): string
{
    global $pdo;
    if (!$cust) {
        return '';
    }
    $s = $pdo->prepare("SELECT r.*, " . PAID_SQL . " AS paid FROM reservations r WHERE r.customer_id=? AND r.status IN ('Pending','Approved','Checked-in') ORDER BY r.check_in LIMIT 6");
    $s->execute([$cust['id']]);
    $out = [];
    foreach ($s->fetchAll() as $r) {
        $bal = max(0, balance_of($r));
        $st = $r['status'] === 'Approved' ? 'Confirmed' : $r['status'];
        $out[] = "• {$r['id']} · " . unit_name((string)$r['unit']) . " · {$r['check_in']} to {$r['check_out']} · $st" . ($bal > 0 ? ' · balance ' . chat_peso($bal) : ' · fully paid');
    }
    return implode("\n", $out);
}

/** Rule-based answer. Returns the text, or null when it does not understand. */
function chat_rules(string $text, ?array $cust): ?string
{
    $q = mb_strtolower(trim($text));
    $has = fn(string $re) => (bool)preg_match($re, $q);
    $u = units_all();
    $mine = chat_my_bookings($cust);

    if ($has('/\b(thanks|thank you|salamat|ok(ay)? thanks)\b/')) {
        return "You're welcome! Is there anything else I can help you with?";
    }
    if ($has('/\b(bye|goodbye)\b/')) {
        return 'Thank you for chatting with Bella Vista. Have a lovely day!';
    }
    // Balance / check-out comes before generic payment so the payment rules (room balance at check-in, room service before check-out) are always explained
    if ($has('/(balance|remaining|check.?out|checkout|how much (do i|i) (owe|still)|settle|bill)/')) {
        $t = "The remaining room balance is paid in full at check-in (from 2:00 PM) at the front desk, and you can only be checked in once it is settled. Room-service charges are paid before check-out at 12:00 NN: pay online from My bookings (“Pay balance online”) or on the Room Service page, or at the front desk. The front desk can only complete your check-out once your room service is paid.";
        if ($mine !== '') {
            $t .= "\n\nYour current bookings:\n" . $mine;
        } elseif (!$cust) {
            $t .= "\n\nLog in and I can show what you still owe.";
        }
        return $t;
    }
    if ($has('/(my (booking|reservation|stay)|booking status|reservation status|did my payment|payment (received|confirmed))/')) {
        if (!$cust) {
            return 'Please log in (Menu > Login) and ask me again, and I can show your bookings and what you still owe.';
        }
        return $mine !== '' ? "Here are your active bookings:\n" . $mine . "\n\nOpen My bookings for details and to pay." : 'I could not find an active booking on your account. You can book anytime in the “Book Your Stay” section.';
    }
    if ($has('/\b(refund|cancel|cancellation)\b/')) {
        return "Cancelling less than 3 days before check-in is non-refundable. If you cancel earlier, your downpayment is refundable and goes back to the same account or payment method you paid with. You can cancel from My bookings. To move your dates instead, use “Change dates” in My bookings (allowed until 3 days before check-in).";
    }
    if ($has('/(change|move|reschedule).*(date|booking|stay)|\breschedule\b/')) {
        return 'In My bookings, tap “Change dates” on your booking (available until 3 days before check-in). It is repriced at today\'s rates and your payments stay on the booking.';
    }
    if ($has('/(downpayment|down payment|deposit|gcash|maya|qr|bank|how (do i|to) pay|payment)/')) {
        return 'To confirm a booking you pay a downpayment of ' . dp() . '% of the total. On the payment page choose Scan QR or Bank transfer, pay the exact amount, then type the reference number from your receipt. Our staff verify it and your booking is confirmed. Online bookings not paid within ' . HOLD_HOURS . ' hours are released. The remaining balance is paid before check-out.';
    }
    if ($has('/(room service|food|order|towel|linen|toiletr|pillow|housekeeping|clean)/')) {
        return 'Room service is for checked-in guests: open Menu > Room service. You can order food and drinks (charged to your room bill) or request cleaning, towels, toiletries, pillows or maintenance. Room-service charges must be paid before check-out.';
    }
    if ($has('/(event|wedding|birthday|debut|reunion|seminar|meeting|party|hall|christening|baptism)/')) {
        $h = $u['Event Hall'] ?? null;
        return $h ? 'The Event Hall is ' . chat_peso($h['rate']) . ' per night with 30 guests included (+' . chat_peso($h['extra_fee']) . ' per extra guest, maximum ' . $h['max_capacity'] . ' guests). Check-in is 2:00 PM and check-out 12:00 NN. Choose “Event Hall” in Book Your Stay, or use Find My Room > Event or gathering.' : 'Please choose “Event Hall” in Book Your Stay for event details.';
    }
    if ($has('/(rate|price|cost|how much|magkano|per night|rates)/')) {
        $std = $u['Amethyst'] ?? null;
        $fam = $u['Diamond'] ?? null;
        $t = "Our current rates:\n";
        if ($std) {
            $t .= '• Standard Room (Amethyst/Emerald/Sapphire = Room A/B/C): ' . chat_peso($std['rate']) . ' per night, up to ' . $std['max_capacity'] . " guests (+" . chat_peso($std['extra_fee']) . " for the 3rd guest)\n";
        }
        if ($fam) {
            $t .= '• Family Room (Diamond/Ruby/Opal = FR1/FR2/FR3): ' . chat_peso($fam['rate']) . ' per night, up to ' . $fam['base_capacity'] . " guests\n";
        }
        $h = $u['Event Hall'] ?? null;
        if ($h) {
            $t .= '• Event Hall: ' . chat_peso($h['rate']) . ' per night (30 guests included, max ' . $h['max_capacity'] . " guests)\n";
        }
        return $t . "\nTry Find My Room near the top of the page and I'll match a room to your dates and budget.";
    }
    if ($has('/(available|availability|vacan|free room|which room|recommend|suggest|best room|find)/')) {
        return 'Use the “Find My Room” section near the top of the page: enter your dates, guests and budget and the Smart Booking Assistant checks what is free and works out the total. Then tap “Book this room”.';
    }
    if ($has('/(check.?in|arrive|arrival|early|late|what time)/')) {
        return 'Check-in is from 2:00 PM and check-out is by 12:00 NN, open Monday to Sunday. You can check in from your arrival date once your room is ready.';
    }
    if ($has('/(how (do i|to|can i) (book|reserve)|book(ing)?\b|reserve|reservation)/')) {
        return "Booking takes three steps: 1) log in or sign up, 2) choose your room, dates and guests in “Book Your Stay” (or let Find My Room pick), 3) review, accept the terms and pay the " . dp() . "% downpayment. Your room number appears once the payment is confirmed.";
    }
    if ($has('/(pool|gym|fitness|tennis|billiard|firepit|fire pit|restaurant|lounge|facilit|amenit|breakfast|dining)/')) {
        return 'We have an infinity pool (7 AM to 9 PM, free for guests), restaurant (6 AM to 9 PM), lobby lounge (6 AM to 10 PM), fitness gym, tennis court, billiards lounge and a firepit lounge. See “Dining & Leisure” and the Gallery for photos.';
    }
    if ($has('/(smok|pet|quiet|noise|damage|polic|rule|terms)/')) {
        return 'Key rules: no smoking in rooms (₱2,000 fine), quiet hours after 10:00 PM, and guests are billed for damage to property. The full list is under “Policies & Terms” near the bottom of the page.';
    }
    if ($has('/(where|location|address|direction|how to get|contact|phone|call|email)/')) {
        return "We're at the scenic foothills of the mountains. For directions or a phone number, tap “Talk to a staff member” and the front desk will send them to you here.";
    }
    if ($has('/^(hi|hello|hey|good (morning|afternoon|evening)|kumusta|hola)\b/')) {
        return 'Hello! How can I help you today? You can ask about rates, availability, booking, payment, check-in/out or room service.';
    }
    return null;
}

/** Optional AI answer (Anthropic API). Returns null when it is not set up or fails, so the rule-based answer is used. */
function chat_ai(array $thread, ?array $cust): ?string
{
    global $pdo;
    if (!defined('CHAT_AI_KEY') || CHAT_AI_KEY === '' || !function_exists('curl_init')) {
        return null;
    }
    $s = $pdo->prepare('SELECT sender,body FROM chat_messages WHERE thread_id=? ORDER BY id DESC LIMIT 10');
    $s->execute([$thread['id']]);
    $msgs = [];
    foreach (array_reverse($s->fetchAll()) as $m) {
        $role = $m['sender'] === 'guest' ? 'user' : 'assistant';
        if ($msgs && $msgs[count($msgs) - 1]['role'] === $role) {
            $msgs[count($msgs) - 1]['content'] .= "\n" . $m['body'];
        } else {
            $msgs[] = ['role' => $role, 'content' => $m['body']];
        }
    }
    while ($msgs && $msgs[0]['role'] !== 'user') {
        array_shift($msgs);
    }
    if (!$msgs || $msgs[count($msgs) - 1]['role'] !== 'user') {
        return null;
    }
    $mine = chat_my_bookings($cust);
    $system = "You are the customer service assistant of Bella Vista Hotel & Events Place. Answer in 1 to 4 short, friendly sentences, in the guest's language (English or Filipino). "
        . "Use ONLY the facts below. Never invent prices, availability, addresses or phone numbers. You cannot make or change bookings or take payments; point to the website sections instead (Find My Room, Book Your Stay, My bookings, Room Service). "
        . "If you do not know, or the guest wants a person, or it is about a complaint, refund decision or emergency, reply briefly and end with the exact token [[STAFF]].\n\nFACTS:\n" . chat_facts()
        . ($mine !== '' ? "\n\nThis guest's bookings:\n" . $mine : "\n\nThe guest is " . ($cust ? 'logged in but has no active booking.' : 'not logged in.'));
    $c = curl_init('https://api.anthropic.com/v1/messages');
    curl_setopt_array($c, [
        CURLOPT_RETURNTRANSFER => 1, CURLOPT_TIMEOUT => 12, CURLOPT_POST => 1,
        CURLOPT_HTTPHEADER => ['content-type: application/json', 'x-api-key: ' . CHAT_AI_KEY, 'anthropic-version: 2023-06-01'],
        CURLOPT_POSTFIELDS => json_encode(['model' => defined('CHAT_AI_MODEL') ? CHAT_AI_MODEL : 'claude-haiku-5-5', 'max_tokens' => 300, 'system' => $system, 'messages' => $msgs]),
    ]);
    $raw = curl_exec($c);
    $code = (int)curl_getinfo($c, CURLINFO_HTTP_CODE);
    curl_close($c);
    $j = $raw ? json_decode($raw, true) : null;
    $txt = $code === 200 ? trim((string)($j['content'][0]['text'] ?? '')) : '';
    return $txt !== '' ? $txt : null;
}

/** Answer a guest message while the bot is in charge. Writes the reply (or hands over to staff). */
function chat_bot_answer(array $t, string $text, ?array $cust): void
{
    if (chat_wants_human($text)) {
        chat_handoff($t, $text);
        return;
    }
    $reply = chat_ai($t, $cust) ?? chat_rules($text, $cust);
    if ($reply !== null && str_contains($reply, '[[STAFF]]')) {
        $clean = trim(str_replace('[[STAFF]]', '', $reply));
        if ($clean !== '') {
            chat_add((int)$t['id'], 'bot', $clean);
        }
        chat_handoff($t, $text);
        return;
    }
    if ($reply === null) {
        $reply = "I'm not sure I understood that. Try asking about rates, availability, booking, payment, check-in/check-out or room service, or tap “Talk to a staff member” and a person will help you.";
    }
    chat_add((int)$t['id'], 'bot', $reply);
}
