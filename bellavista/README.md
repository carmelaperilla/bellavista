# Bella Vista Hotel & Events Place: guest website + admin portal (XAMPP)

One project, one database (`bellavista`). The guest website is in the main folder; staff use the admin portal at `/admin/`.

## Setup
1. Open the XAMPP Control Panel and **Start Apache and MySQL**.
2. Copy this folder to `C:\xampp\htdocs\bellavista`.
3. Open http://localhost/phpmyadmin > **Import** > choose `sql/bellavista.sql` > Go.
   (This recreates the database, so importing again erases everything.)
   **Already have the old database?** Do not re-import. Import `sql/upgrade.sql` instead: it keeps all your data and can be run more than once (needed for the review "Anonymous" option, the walk-in valid ID, and editable room details).
4. *Optional, for demos:* import `sql/sample_data.sql` once for sample reservations, payments and a room-service request.
5. Open **http://localhost/bellavista/** (guests) and **http://localhost/bellavista/admin/** (staff).

If MySQL has a root password, edit `includes/db_config.php` (the only place database settings live).

## Staff logins (the first login asks you to choose your own password; the starter passwords stop working after that)
| Role | Username | Password |
|---|---|---|
| Super Admin | `superadmin` | `Admin@123` |
| Receptionist | `receptionist` | `Reception@123` |

## Demo guest accounts (only if you import `sql/sample_data.sql`)
Log in on the guest website with the email. Password = first name in lowercase, followed by `123`.
| Guest | Email | Password |
|---|---|---|
| Carmela Zhayne Perilla | `carmela.perilla@example.com` | `carmela123` |
| Lance Andrey Silva | `lance.silva@example.com` | `lance123` |
| Lara Janelle Lucero | `lara.lucero@example.com` | `lara123` |
| Erica Gail Reano | `erica.reano@example.com` | `erica123` |
| Jhed Yvan Perilla | `jhed.perilla@example.com` | `jhed123` |
| Krista Mourine Barza | `krista.barza@example.com` | `krista123` |
| Franchesca Margaux Cabungcal | `franchesca.cabungcal@example.com` | `franchesca123` |
| Ronan Adigue | `ronan.adigue@example.com` | `ronan123` |
| Kyla Maloles | `kyla.maloles@example.com` | `kyla123` |
| Shaquira Luna | `shaquira.luna@example.com` | `shaquira123` |

## What is where
```
bellavista/
├── index.html, account.html, payment.html, roomservice.html, profile.html   guest website
├── css/ js/ images/                guest website design (css/theme.css = the portal look) and scripts
├── api/                            guest website API (accounts, booking, payment, reviews, room service)
├── admin/                          STAFF PORTAL (login.php, dashboard.php, api.php, assets/)
├── includes/
│   ├── db_config.php               database settings (one place)
│   └── core.php                    prices, capacity, room numbers, payments, cancellation policy (shared)
└── sql/  bellavista.sql (the ONE database file)   sample_data.sql (optional demo data)
```
Because prices and rules live in `includes/core.php` and the `units` table, the website and the portal can never disagree.

## Admin portal
* **Overview**: pending requests, today's arrivals/departures, occupancy, open room-service requests, quick booking bar.
* **Reservations**: filter and search, approve (downpayment prefilled from the % setting), record payments (cash, GCash, Maya, card, bank), check-in, complete, cancel with the 3-day refund rule, record refunds, walk-in/phone booking (rooms and the Event Hall). Super Admin can delete.
* **Availability**: live status of every numbered room plus a two-week calendar.
* **Guests**, **Room service** (live queue), and for the Super Admin: **Reports** (revenue, CSV export, print) and **Manage** (downpayment %, room inventory, receptionist accounts, room-service menu, guest reviews, activity log).

## Housekeeping, notifications and room rates
* **Security deposit (v23):** the refundable deposit is now visible and recorded on the admin side. The Reservations list has a **Deposit** column (To collect / Held / Returned). Open a reservation to see the deposit, its status and history, and use **Collect deposit** (any time after approval; choose cash, GCash, Maya, card or bank transfer; it is also asked at **Check in**) and **Return deposit** (or settle it at **Complete stay**, deducting damage or loss with a reason). Every collect / return / kept amount is saved in the new `deposit_log` table and shown in Reports > Security deposits, separate from revenue. **(v24)** Reports also has a **Deposits refunded** card (total returned in the chosen dates); click it for the list of each refund with guest, method, reference, staff and any amount kept for damage. The website creates the table by itself on the first request (and `sql/upgrade.sql` also does).
* **Housekeeping portal (v23):** the Super Admin adds a **Housekeeping** account in Manage > Staff. That person logs in at the same login page and lands on `admin/housekeeping.php`: a phone-friendly list of every room with big buttons (Cleaned: ready for check-in, Needs cleaning, Report a problem, Back in service). It refreshes every 10 seconds, the front desk sees changes right away, guest names are hidden, and a room with a guest in it cannot be changed. Housekeeping accounts cannot open the rest of the admin portal. How the two sides connect: a **problem report** (typed by housekeeping) pops up on the admin side, rings the bell, puts a red dot on the Housekeeping tab and moves upcoming bookings of that room to another free room; **Cleaned / Fixed** sends a "Room X is ready" notice to the front desk; a **check-out** turns the room to Needs Cleaning and the housekeeper gets an alert (rooms with a guest arriving today are listed first). Occupied is controlled only by check-in / check-out, so nobody can mark a room with a guest in it as clean, or an empty room as occupied. Existing databases: import `sql/upgrade.sql` once so the new role and note column exist.
* **Housekeeping** (both roles): every room shows its status: Available, Occupied, Needs Cleaning, Under Maintenance, Ready for Check-in. Change it from the dropdown on the room card. Checking a guest in sets the room to Occupied; completing the stay sets it to Needs Cleaning. The coloured counts at the top filter the rooms.
* **Notifications** (both roles): a pop-up appears in the portal (with a short sound, switch it off in the bell panel) when a guest books online, sends a payment, cancels, or when a booking is confirmed. The bell in the top bar keeps the list and an unread count. Click a notification to open the reservation.
* **Room rates** (Super Admin): **Manage > Room rates**. Edit the nightly rate of each room (and the extra-guest fee) and press Save. The guest website, price summary and new bookings use the new rate at once; existing bookings keep the price they were booked at.
* Rooms set to **Under Maintenance** are not given to new bookings, and their upcoming Pending/Approved bookings are moved to another free room of the same type automatically (anything that cannot be moved shows up in Notifications). A guest cannot be checked in to a room that is Occupied, Under Maintenance or still Needs Cleaning: mark it Ready for Check-in first.
* Tables are created only by the SQL files (never at run time).

## Payments (QR / bank transfer)
1. **Super Admin > Manage > Payment (QR & account)**: upload your GCash / Maya / bank **QR image** and type the account name and number. Use **Delete QR** (under the image) to remove it; guests then see only the account details until you upload a new one. Saved QR images go in the `uploads/` folder (must be writable).
2. The guest opens the payment page, picks **Scan QR** or **Bank transfer**, pays the exact amount, types the **reference no.** from the receipt and sends it.
3. Staff see it on **Overview > Payments to verify**. Check the reference in your GCash/Maya/bank record, then press **Confirm payment** (the payment is recorded and the booking approved) or **Not received** (the guest sees your note and can resend).
* A booking waiting for verification is not auto-cancelled while the payment is being checked. A payment report nobody verifies expires after 48 hours (the booking is then released like any unpaid one).
* A reference number can only be used once (a receipt cannot pay for two bookings). The system flags it to the guest right away.
* If the guest cancels, or the booking is released, while their payment is waiting, staff still see the payment (marked as cancelled booking). Confirming it records the money and marks the booking **Refund due** (or Non-refundable if cancelled less than 3 days ahead), so nothing is lost.
* Existing installs: import `sql/upgrade.sql` once (see Setup).

## Receipts (v20)
* Every transaction in the payments ledger (downpayment, balance payment, room-service payment, refund) gets its own **receipt**, generated automatically. The receipt number is the payment id, for example `RCPT-00042`, and nothing extra is stored.
* **Guests:** My bookings shows a *Receipts* row on every booking, and the payment page lists them under *Fare summary*. They open `receipt.php?id=...`, which only works for the guest's own bookings.
* **Staff:** the reservation dialog lists a *Receipt* link next to every payment (`admin/receipt.php?id=...`).
* Press **Print / Save as PDF** on the receipt page. Refunds print as a *Refund Receipt*.
* Optional: add `hotel_address` and `hotel_phone` rows to the `settings` table to print them under the hotel name.
* **Change dates:** the date boxes now open the calendar when you click anywhere on them (guest *Change dates* and the staff dialog).

## Rules (project document)
* Standard rooms P3,500/night, +P1,000 for the 3rd guest (max 3). Family rooms P6,000/night (covers up to 5 guests, which is also the maximum, no extra-person fee). Event Hall P15,000 per night (check-in 2:00 PM, check-out 12:00 NN), 30 guests included, +P500 per guest over 30, maximum 40 guests.
* **The additional-guest fee is charged once per reservation**, following the document's formula *(Base Rate x Nights) + Additional Person Fees*. The two original projects disagreed (one charged it every night). To charge it per night, set `EXTRA_FEE_PER_NIGHT` to `true` in `includes/core.php`.
* Check-in 2:00 PM, check-out 12:00 NN. Cancelling less than 3 days before check-in is non-refundable. Unpaid online bookings are released after 24 hours (desk bookings saved without a downpayment: 72 hours).
* Rates and capacities are in the `units` table. Change rates in **Manage > Room rates**; the guest website's room cards and details pop-ups read them automatically.

## Editing room / event details
Open `js/details.js`. Section 1 holds the text shared by each room type,
Section 2 holds each unit (photos, tagline). Photos are in `/images`.
Every room has its own photos (no photo is shared between rooms). The card photos are set in `index.html` and `js/common.js`.

## Room types and room numbers
Amethyst, Emerald, Sapphire (standard) and Diamond, Ruby, Opal (family) are room TYPES. Each type has several numbered
rooms on different floors (table `rooms`). Several guests can book the same type
on the same dates; each gets a different room number. When a type has no free
number left for the dates, it shows as fully booked. The guest sees the room
number and floor once the booking is confirmed (payment received).

* Import `sql/bellavista.sql` (sample rooms 101-103, 201-203, ... included).
* Change room numbers/floors: Admin portal > **Manage > Room inventory**.

## Booking several rooms at once
On the booking form, click **+ Add another room** (up to 10 rooms, same dates).
Each room is saved as its own reservation, all created together (if one room is
unavailable, none are saved). The payment page pays the downpayment of all the
rooms in one go, and each room can still be cancelled separately.
The same room type can be added more than once (for example 2 x Amethyst).

Client pages: index.html (sign up / login, book), payment.html (downpayment), account.html (my bookings, cancel).
Demo payments (no real money): GCash 09171234567, card 4242 4242 4242 4242 + any future expiry.


## Paying the room-service balance online (checked-in guests)
* A checked-in guest sees **Pay online** on the Room Service page and **Pay balance online** in My bookings. The amount is everything still owed: room-service charges plus any unpaid room balance.
* It uses the same payment page as the downpayment (`payment.html?id=...`): QR Ph, GCash, Maya, card or bank transfer.
  * The guest sends the reference no. and staff press **Confirm payment** in *Overview > Payments to verify* (marked "Room service / balance"). Confirming records a `balance` payment, so check-out is allowed once nothing is owed.
* The old text "Balance at check-in" is now shown only before check-in. After check-in the page says what is still owed (room service included).
* No database change is needed (the `payments.kind` value `balance` already existed).
* **Reports:** every card is clickable (Confirmed bookings, Booked revenue, Collected, Outstanding balance, Cancelled, Forfeited downpayments), and so are the monthly bars and the room / status rows. A list of the bookings (or payments) behind the number opens below the cards; click a row to open the reservation. **Outstanding balance** now counts room-service charges and never lets one overpaid booking hide another's balance. **Booked revenue** includes room service. The CSV export has a Room service column and the same balance.
* The reservation receipt (staff) says *Remaining balance (due at check-out)* once the guest is checked in, and *due at check-in* only before that.

## Smart Booking Assistant: Learn more
Each recommendation has a **Learn more** button (for a multi-room option, one **View Room X** button per room). It opens the same photo-and-details popup as the room cards. **Book this room** inside the popup fills the booking form with exactly what the assistant recommended (dates, guests, extra rooms).

## Event Hall capacity
The Event Hall fits up to **40 guests** (30 included, +P500 per extra guest, as in the project specification). The limit lives in the `units` table (`max_capacity`). New installs get 40 from `sql/bellavista.sql`; existing databases are updated automatically on the first page load (`migrate_v19()` in `includes/core.php`, recorded in `settings.schema_v19`), or import `sql/upgrade.sql` once. Family Rooms are limited to 5 guests with no extra-person fee, also per the specification.

## Booking rules the system enforces (v10)
* **Check-in** only from the arrival date, into a ready room. **Check-out / Complete** only when everything is paid: room balance **plus room-service charges**. If the guest leaves before the booked check-out date, the room is released from that day (the bill stays as booked).
* **No-show:** an Approved booking whose guest never arrives becomes *No-show* automatically 36 hours after midnight of the check-in date (staff can also mark it from the arrival date on). The room is freed and any downpayment is kept (non-refundable).
* **Change dates (v21.8):** a guest (My bookings > *Request date change*) can send a request until 3 days before check-in. It is NOT applied right away: staff see it in **Overview > Date change requests** and press **Approve** (new dates applied, repriced at today's rates, payments stay on the booking) or **Reject** (the guest sees the note). Staff can still change dates directly any time. Existing installs: import `sql/upgrade.sql` once (adds the `date_change_requests` table).
* **Housekeeping job:** releasing unpaid bookings, expiring old payment reports and no-shows run at most once a minute (not on every page load), and each change is written to the activity log and Notifications.
* **Money:** a reservation's paid amount is always the sum of its payment records (one source of truth). A reservation that has payment records cannot be deleted; cancel it instead.
* **Booking groups:** rooms booked together share a `booking_id`; payment reports link to their rooms through `payment_claim_items` (no comma-separated lists).

## Security (v10)
* Staff: failed logins are counted in the database per account and per IP address (5 failures per 15 minutes locks the account for that window; clearing cookies does not help). New staff accounts and the starter accounts must choose their own password at the first login. Password rule everywhere: at least 8 characters, not the username/email, not a starter password.
* Guests: same lock-out on the guest login; sign-ups and "forgot password" are rate limited. There are no emailed confirmation or reset links.
* Cookies: `HttpOnly`, `SameSite=Lax`, and `Secure` on https. Every action that changes data must be a POST with a JSON body (blocks cross-site request forgery); the admin portal also uses its CSRF token.

## New in this version

**Payment method.** On the payment page the guest taps GCash, Maya, Card or Bank transfer; the fields for that method appear and the Pay button unlocks.

**Event Hall.** Choosing the Event Hall asks for the event type (dropdown), the check-in and check-out dates, and whether to add a room.
The hall is **P15,000 per night** like a room (pick check-in and check-out dates; the extra-guest fee follows the same once-per-booking rule). 30 guests are included; each extra guest is P500, up to a maximum of 40. Rules live in `includes/core.php` (HALL_* constants, EVENT_TYPES).

A room added to an event is booked from the event date to the chosen check-out date.

**Room service.** Checked-in guests open *Room Service* (menu or account dropdown). Food: pick items from the menu. Cleaning,
towels, toiletries, pillows, maintenance: one click. Reception and Super Admin see (portal tab **Room service**) a live queue (Start / Done / Cancel);
food charges are added to the guest's bill and reception is reminded to collect them at check-out.
Only **checked-in** guests can order (change `RS_STATUSES` in `api/config.php` to allow confirmed bookings too).
Edit the menu in Admin portal > Manage > Room service menu. Add or rename services in `RS_KINDS` in `api/config.php`.

**Reviews.** Any logged-in guest can post one review (stars + comment) and edit or delete it later. A "Verified stay" tag shows if
they have checked in. Super Admin can remove reviews (Manage > Guest reviews).

**Dining & Leisure details.** Each card has a *Learn more* popup. Edit the text and opening hours in `js/details.js` (look for
"DINING & LEISURE"). The hours there are placeholders, please set your real ones.

**Profile.** `profile.html`: view details, edit name/phone, change password.

## Forgot password
"Forgot password?" asks for the guest's email and a new password and saves it right away (no emailed link). This is controlled by `RESET_WITHOUT_EMAIL` in `api/config.php`. It is a prototype shortcut: anyone who knows an email can reset that account, so set it to `false` on a real website (then the front desk resets passwords). Staff (admin portal) passwords are changed by a Super Admin in the portal.

## Login / sign up
Guests log in or sign up with email + password. The Login and Sign up buttons sit in the top bar, outside the Menu. Once logged in
they turn into the guest's account dropdown. (Google / Apple sign-in has been removed. If you imported an older database, run
`sql/upgrade.sql` once to drop the unused `google_id` / `apple_id` columns.)

## Smart Booking Assistant ("Find My Room")
Section `#assistant` on index.html (also in the Menu > Discover). No SQL changes, no new tables, no external services.
* Files: `includes/recommend.php` (the rules), `api/api.php` (action `recommend`), `js/assistant.js`, `css/assistant.css`.
* It reads rates, capacities and room numbers from the `units` / `rooms` tables and uses `breakdown()` / `validate()` / `free_count()` from `includes/core.php`, so Super Admin changes (Manage > Room rates / Room inventory, Under Maintenance) apply immediately.
* Rules: a room is only recommended if it fits the guests AND is free for the dates AND is within the budget (if one was entered). Ranking (100 pts): size fit 35, closeness to budget 35, preferred type 20, "what matters most" 10; ties go to the type with more free rooms. The Event Hall is only offered under "Event or gathering".
* **Preferred type is respected:** if the guest picks Family Room (or Standard Room) and it fits, is free and is within budget, only that type is recommended (best match first, never labelled an "upgrade"). Other types appear only when the preferred type cannot be offered, with a note saying why. Groups needing several rooms get the preferred type's rooms first.
* Nothing fits? It explains why, shows over-budget rooms that otherwise fit, and searches +/-21 days for free dates.
* "Book This Room" fills the existing booking form (room, dates, guests, event type); the booking itself is still made, priced and re-validated by the normal `book` action.
* Groups bigger than the largest room (more than 5 guests): the assistant suggests 2+ rooms booked together (fewest rooms first, up to 10), priced with the same functions, and "Book These Rooms" fills the form's "+ Add another room" list.
* **More than 5 guests:** a Family Room covers up to 5 guests (the maximum), so larger groups are recommended *more rooms*, split so every guest is inside the base rate. Standard rooms allow a 3rd guest for the extra-person fee. Everything is priced with `breakdown()` / `validate()`.


## Customer service chat (v11)
A chat bubble sits at the bottom-right of every guest page (`js/chat.js`, `css/chat.css`). **Existing database: import `sql/upgrade.sql` once** (adds `chat_threads` and `chat_messages`, nothing else changes).
* **Automatic assistant first.** It answers from live data (rates, downpayment %, hours, policies) and, for a logged-in guest, shows their bookings and what they still owe. Rules are in `includes/chat.php` (`chat_rules`). It needs no outside service.
* **Optional AI.** Put an Anthropic API key in `CHAT_AI_KEY` in `api/config.php` and the assistant writes its answers with AI instead (needs PHP cURL; it is given only the hotel facts from `chat_facts()` and the guest's own bookings, and falls back to the rules if the call fails). Leave it empty to stay rule-based.
* **Staff take over.** The guest taps *Talk to a staff member* (or types "staff", "human", "receptionist"...). Staff get a notification and a dot on the **Chat** tab, read the conversation and reply there (both roles). Once staff reply, the assistant stays quiet; **Hand back to assistant** turns it back on, **Close chat** archives it (a new message from the guest reopens it).
* Visitors do not need an account; the conversation is found by a secret token in their browser. A chat that belongs to an account is only shown to that account. Limits: 500 characters per message, 20 messages a minute per connection.

## Paying the balance before check-out (v11)
* The rule: the remaining balance **plus room-service charges** must be paid in full before check-out. The server already refused to complete a stay with money owing (`complete_res()` in `includes/core.php`); this version makes it visible to guests.
* **My bookings:** a checked-in guest with a balance sees a red notice at the top ("Please pay your remaining balance before check-out") with the amount, the check-out date and a **Pay now** button. Wording on the booking summary, payment page, Room Service page and the Terms & Conditions now says "before check-out" instead of "at check-in".
* The chat assistant explains the same rule and shows the guest's balance.

## Home page order (v11)
Under the "Escape to the Foothills" hero the page now shows **About Us**, **Our History**, **Rooms & Suites**, **Find My Room**, then Gallery, Events, Dining, Book Your Stay, Reviews and Policies.

## Rooms & Suites carousel (v11)
The room cards on the home page are a carousel (centred photo with a white card over its lower edge, neighbours faded at the sides) you scroll from left to right: swipe on a phone, drag or use the trackpad on a computer, press the round arrow buttons (the counter shows e.g. 2 / 6), or use the keyboard arrows. Files: `js/carousel.js`, `css/carousel.css`. Dining & Leisure keeps its grid.

## Gemstone room names (v11)
Standard rooms: **Amethyst (Room A), Emerald (Room B), Sapphire (Room C)**. Family rooms: **Diamond (FR1), Ruby (FR2), Opal (FR3)**. The gemstone name is the room type's code in the database; the website, booking form and chat show the specification's room code beside it. Numbered rooms (101, 201 ...) are unchanged.
* **Existing database:** the first page load after you copy the new files renames the room types and adds the chat tables by itself (`migrate_v11()` in `includes/core.php`, recorded in `settings.schema_v11`). Importing `sql/upgrade.sql` does the same by hand. It renames the types in `units`, `rooms` and `reservations` and keeps every booking.
* To rename again, change the names in `js/common.js` (`STD`, `FAM`, `UNITS`, `IMG`), `js/details.js`, `index.html` and the `units` table.


## Smart booking for staff + payment timing (v12)
**Smart booking (Receptionist and Super Admin).** New **Smart booking** tab in the portal. Enter overnight stay or event, dates, guests, optional budget, preferred type and what matters most. It uses the same engine as the guest website's *Find My Room* (`includes/recommend.php`, admin action `recommend`), so availability, capacity, maintenance rooms, rates and the extra-guest fee always match. Each card has **Book this for the guest**, which opens the normal walk-in form already filled in; nothing is booked until staff press *Create reservation*. For groups the assistant proposes several rooms: the form lists them under *Also booked together* (each can be removed), prices them together and saves them as one booking group. A downpayment entered for several rooms is shared across them by price. No SQL change.

**Payment timing.**
* **Remaining room balance: paid at check-in.** A guest cannot be checked in while any room balance is unpaid (`checkin_res()` in `includes/core.php`). Pressing *Check in* with a balance opens *Payment at check-in*; saving the payment checks the guest in straight away.
* **Room service: paid before check-out.** The stay cannot be completed while room-service charges are unpaid (`complete_res()`). Pressing *Complete* with a balance opens *Payment before check-out*; saving the payment completes the stay.
* Wording on the booking form, payment page, My bookings, Room Service page, Terms and the chat assistant now says the same. This replaces the v11 rule "whole balance before check-out".
* Guests can still pay room service online (My bookings / Room Service page). The room balance at check-in is paid at the front desk.




## v22 additions
* **Name boxes:** guests enter First name, Middle name (optional) and Last name at sign-up, in My Profile and in the staff walk-in form. They are stored in `customers.first_name / middle_name / last_name`; `name` is still the full name. Older accounts are split automatically on screen.
* **Required fields:** every required field shows a red `*` (`js/uiextras.js`, also used by the staff portal).
* **Show password:** every password box has a Show / Hide button (`js/uiextras.js`).
* **Event Hall:** booked per night (check-in 2:00 PM, check-out 12:00 NN). A "How to book the Event Hall" box is in the Meetings & Events section and inside the booking form.
* **Security deposit (refundable):** P1,000 per guest room and P5,000 for the Event Hall (change in **Manage > Downpayment and security deposit**). It is NOT part of the room total or the revenue reports.
  1. The booking page, the Terms and My bookings tell the guest about it.
  2. At **Check in**, the receptionist presses *Deposit received* (cash). Check-in is blocked until it is collected.
  3. At **Complete stay**, a window asks how much to keep for damage, loss or the P2,000 smoking fine (0 = return everything). The stay cannot be completed until the deposit is settled.
  4. Every step is written to the activity log. Bookings made before this version have no deposit.
* **Dashboard / Reports:** Overview has Total reservations, Security deposits held and (Super Admin) Collected today. Reports has a Total reservations card.
* Existing databases are upgraded automatically on the first page load (`migrate_v22()` in `includes/core.php`), or import `sql/upgrade.sql` once.

## v24 additions: pay the security deposit online + refund account
* **Guest pays the deposit online.** After a booking is confirmed (Approved), **My bookings** shows a **Pay deposit** button (also a link under the booking's deposit note). It opens `deposit.html?id=...`: the guest picks QR Ph / Maya / GCash, pays the exact amount and types the **reference no.** The deposit can still be paid in cash at check-in.
* **Staff verify it.** Overview has a new **Security deposits to verify** panel next to *Payments to verify*. Check the reference in your GCash / Maya / bank record, then **Confirm deposit** (it is recorded exactly like *Collect deposit*, as a **held** deposit that is not revenue, with the reference saved in the deposit history) or **Not received** (the guest sees your note and can resend). If staff collect the deposit another way first, the online report settles itself. In `Collect deposit`, a warning appears if the guest already reported an online payment.
* **Refund account (guest).** On the same page (and **My bookings > Add refund account**) the guest enters where refunds should go: **GCash**, **Maya** or **Bank transfer** (bank name, account name, number). The number is checked (PH mobile `09xxxxxxxxx` for GCash/Maya, digits only for banks). Rooms booked together share one refund account. It is stored on the reservation (`refund_method`, `refund_acct_name`, `refund_acct_no`, `refund_acct_at`).
* **Refunds (staff).** The system still does **not move money**: staff send it themselves, then record it.
  * *Cancelled booking, refund due:* **Record refund** now opens a window that shows the guest's refund account, asks **how it was sent** and the **transfer reference**, then records the refund (the method and reference appear on the refund receipt / payment list).
  * *Security deposit:* **Return deposit** / **Complete stay** now show the guest's refund account and ask **how it was returned** (cash, GCash, Maya, bank...) and the **transfer reference**. Before this, every return was logged as "Cash at desk".
  * The reservation window shows the guest's refund account whenever a refund is due or a deposit is held. If the guest left none, it says so and shows their phone number.
* **Cancelled or no-show with a deposit already paid.** Because the deposit can now arrive before check-in, a cancelled / no-show booking that still **holds** a deposit stays visible in the Deposit column, notifies staff ("Security deposit to return") and offers **Return deposit**. The deposit is returned in full regardless of the 3-day downpayment rule.
* **Bug fixed:** the payment method chosen in *Collect deposit* was ignored (always saved as Cash at desk). It is now saved correctly.
* **Database:** new table `deposit_claims` and four `reservations.refund_*` columns. Created automatically on the first request (`migrate_v24()` in `includes/core.php`); `sql/upgrade.sql` does the same by hand.
* **Files:** new `deposit.html`, `js/deposit.js`; changed `api/api.php` (`dep_claim`, `refund_dest`, `reservation`), `admin/api.php` (`dep_claim_confirm`, `dep_claim_reject`, `refund`, `deposit_settle`), `includes/core.php`, `admin/dashboard.php`, `admin/assets/js/admin.js`, `js/common.js`, `js/account.js`, `css/payment.css`.
* **Deposits held list:** the Overview card *Security deposits held* now jumps to a **Security deposits held** panel on the Overview (not the reservations list). It lists every held deposit with the guest, the amount, whether the booking is cancelled / staying / not arrived yet, the guest's refund account, and a **Return deposit** button. Cancelled and no-show bookings are listed first.

## v24.6: refund account at the front desk
* **Collect deposit** (and the Collect step at **Check in**) now has a **Refund the deposit to** field: Cash at desk, GCash, Maya or Bank transfer. For GCash / Maya the receptionist enters the account name and mobile number; for a bank, the bank name, account name and account number. It is prefilled if the guest already gave one online, and uses the same validation as the guest's *Refund account* form.
* New **Add refund account / Refund account** button on an approved or checked-in reservation that has a security deposit, to add or correct the account at any time before the deposit is returned.
* The saved account shows in **Return deposit** (already preselecting the matching method), and rooms booked together share it.
* API: `deposit_collect` accepts `rkind`, `rname`, `rno`, `rbank`; new `refund_dest` action. No database changes.

## v24.7: tidier reservation buttons, demo data
* The reservation dialog's buttons are organised in two tidy rows: the everyday actions (Record payment, Refund account, Change dates, then the main action such as Check in) are one row of equal-width buttons, and underneath, the risky actions (Cancel reservation, Mark no-show, Delete) are small red links on the left with Close on the right.
* `sql/sample_data.sql`: removed the second demo booking for Carmela Zhayne Perilla (DEMO-111, the completed Diamond stay) and its two payments. She keeps DEMO-101. Re-import the sample data (or delete DEMO-111 by hand) to see this on an existing database.
* The **Delete** button was removed from the reservation dialog. Use Cancel reservation instead.

## v27: refunds go back the way the guest paid + ingredients on the menu
* **Refunds / deposit returns: no refund account any more.** The guest does not type a GCash / Maya / bank account. The hotel sends
  the money back to **the method the guest paid with** (the first payment on the booking; for the security deposit, the way the
  deposit was received). GCash goes back to GCash, bank transfer to bank, QR Ph to QR Ph, cash is handed back as cash.
  * The portal shows "Refund goes back to: GCash · ref 123456789" in the Refunds due list, the Deposits held list and the reservation window.
  * **Record refund** and **Return deposit** use that method automatically (it is shown, not chosen). Only the transfer reference no. of the refund is typed, and only when it is not cash.
  * The *Refund account* card on My Profile, the "Where should we send your refund" form and the front-desk refund fields are removed. `sql/upgrade.sql` drops the unused `refund_*` columns.
  * Note: the system records the refund and tells staff where to send it. Moving the money itself still happens in the GCash / Maya / bank app unless you connect a gateway.
* **Ingredients and allergens on the room service menu.** Each dish has a small **?** (hover on a computer, tap on a phone) that shows its
  ingredients and allergens. The Super Admin edits them in **Manage > Food menu** (two new fields per item). The sample dishes come
  with ingredients; please check them against your real recipes. Existing databases are upgraded automatically (or run `sql/upgrade.sql`).


## v30: guest notifications, check-out reminder, chat expiration
**Guest notifications (bell).** Logged-in guests see a bell in the top bar of every guest page (`js/notifs.js`, styles at the end of `css/chat.css`). It shows an unread count, a list of recent notifications (click one to mark it read; "Mark all as read"), and a pop-up when a new one arrives while the page is open. The page asks the server every 30 seconds (only while the tab is visible).
* Notifications are stored in the new table `guest_notifications` (created automatically on the first request, or import `sql/upgrade.sql`). Old ones are deleted after `GNOTIF_KEEP_DAYS` (30) days.
* Sent for: **booking confirmed** (staff approve, or a payment is confirmed), **payment not received** (with the staff note), **date change approved / rejected**, **welcome at check-in** (with the check-out time), **thank-you at check-out**, and the **check-out reminder** below. Add more with `gnotify($customerId, $kind, $title, $body, $reservationId)` or `gnotify_res($reservationId, ...)` in `includes/core.php`.
* Walk-in guests without a website account have no bell (nobody to show it to).

**Check-out reminder (30 minutes before).** For every guest who is **Checked-in**, a notification "Check-out in N minutes" is created once the time is within 30 minutes of check-out (12:00 NN on the check-out date, rooms and Event Hall). It also shows as a red banner at the top of the page until the guest taps **Got it**, and it mentions any unpaid room-service balance. It is created only once per booking. Change the time with `CHECKOUT_HOUR` and `CHECKOUT_REMIND_MIN` in `includes/core.php`.
* Limit: the reminder appears when the guest has the website open (the page checks every 30 seconds). A guest who closed the website sees it the next time they open it, if check-out has not passed yet. It is not a phone push notification.
* Testing: check a guest in, then set that booking's `check_out` to today and set `CHECKOUT_HOUR` to the next full hour if it is now xx:30 to xx:59 (for example 15 at 14:40). Log in as that guest and the reminder appears within 30 seconds.

**Chat expiration (keeps the database small).** The once-a-minute housekeeping job now calls `chat_purge()` (`includes/chat.php`). Change the numbers at the top of that file:
* `CHAT_EMPTY_KEEP_DAYS` (1): a chat where the visitor only opened the bubble and never wrote anything.
* `CHAT_BOT_KEEP_DAYS` (3): a chat answered only by the automatic assistant, after this many days without a new message.
* `CHAT_STAFF_KEEP_DAYS` (30): a chat that staff took part in, after this many days without a new message.
* `CHAT_MAX_MESSAGES` (150): most messages kept per chat; the oldest are deleted first.
A guest whose old chat was deleted just gets a fresh chat with the welcome message. Messages are deleted together with their chat (`ON DELETE CASCADE`).

## v30b: top bar buttons, pop-ups, gallery
* **Top bar:** Book now is the one solid button, Sign up is an outline, Login is plain text (styles at the end of `css/theme.css`).
* **Event Hall "How to book"** is now a pop-up card (button next to *Book the Event Hall*) instead of a box that stays open on the page.
* **Gallery:** the three groups are tabs (one group shown at a time), and a photo opens in a viewer with previous / next (buttons, arrow keys or swipe). Add photos by copying a `<figure>` inside the right `.gal` block in `index.html`. Code: `js/popups.js`.
