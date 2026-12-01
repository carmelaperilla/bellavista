<?php
require __DIR__ . '/config.php';
require_login();

if (($_SESSION['role'] ?? '') === 'housekeeping') {   // housekeeping staff have their own portal
    header('Location: housekeeping.php');
    exit;
}
$name = $_SESSION['staff_name'] ?? 'Staff';
$role = $_SESSION['role'] ?? 'receptionist';
$isSuper = $role === 'super_admin';
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf" content="<?= e(csrf_token()) ?>">
  <title>Dashboard | Bella Vista Admin</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link
    href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap"
    rel="stylesheet">
  <link rel="stylesheet" href="assets/css/admin.css?v=20261204">
</head>
<body data-role="<?= e($role) ?>">

<header class="topbar">
  <a class="brand" href="#overview">
    <img src="assets/img/logo.png" alt="" onerror="this.remove()">
    <span><b>Bella Vista</b><small>Admin Portal</small></span>
  </a>
  <nav id="tabs" aria-label="Sections">
    <a href="#overview" data-tab="overview">Overview</a>
    <a href="#reservations" data-tab="reservations">Reservations</a>
    <a href="#availability" data-tab="availability">Availability</a>
    <a href="#housekeeping" data-tab="housekeeping">Housekeeping<span class="dot" id="hkDot" hidden></span></a>
    <a href="#guests" data-tab="guests">Guests</a>
    <a href="#service" data-tab="service">Room service<span class="dot" id="rsDot" hidden></span></a>
    <a href="#chat" data-tab="chat">Chat<span class="dot" id="chatDot" hidden></span></a>
    <?php if ($isSuper): ?><a href="#reports" data-tab="reports">Reports</a><a href="#manage" data-tab="manage">Manage</a><?php endif; ?>
  </nav>
  <div class="userbox">
    <div class="notif" id="notif">
      <button type="button" class="bell" id="bellBtn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>
        <span class="bell-n" id="bellN" hidden>0</span>
      </button>
      <div class="notif-panel" id="notifPanel" role="dialog" aria-label="Notifications">
        <div class="notif-head">
          <b>Notifications</b>
          <span>
            <button type="button" class="linkbtn" id="notifSound" title="Turn the alert sound on or off">Sound: on</button>
            <button type="button" class="linkbtn" id="notifRead">Mark all read</button>
          </span>
        </div>
        <div class="notif-list" id="notifList"></div>
      </div>
    </div>
    <span>Hi, <?= e($name) ?></span>
    <div class="dd" id="menuDd">
      <button type="button" class="dd-btn" aria-label="Menu" aria-haspopup="true" aria-expanded="false"><span class="burger" aria-hidden="true"></span></button>
      <div class="dd-panel" role="menu">
        <div class="mcol"><h4>Account</h4>
          <button type="button" role="menuitem" id="btnPwd">Change password</button>
          <a role="menuitem" href="guest.php" target="_blank" rel="noopener">Guest website</a>
          <a role="menuitem" href="logout.php">Log out</a>
        </div>
      </div>
    </div>
  </div>
</header>

<main class="page">

  <!-- ============ OVERVIEW ============ -->
  <section class="tab" id="tab-overview">
    <div class="hero">
      <div class="hero-copy">
        <p class="eyebrow">Bella Vista Hotel &amp; Events Place</p>
        <h1>Good day, <?= e($name) ?>.</h1>
        <p class="hero-sub">Where Every Stay Blooms Into a Memory.</p>
      </div>
      <form class="pillbar" id="quickForm" aria-label="Start a reservation">
        <label class="pf"><span>Room / Facility</span><select id="qRoom"></select></label>
        <label class="pf"><span>Check In</span><input type="date" id="qIn" required></label>
        <label class="pf"><span>Check Out</span><input type="date" id="qOut" required></label>
        <label class="pf">
          <span>Guests</span>
          <input type="number" id="qGuests" min="1" value="2" required>
        </label>
        <button
          class="round-btn"
          type="submit"
          aria-label="Check availability and start a reservation">&rarr;</button>
      </form>
    </div>

    <div class="stats" id="stats"></div>

    <!-- Smart booking: same assistant as the guest website's "Find My Room" -->
    <section id="smartBox" class="sm-wrap">
      <h2 class="sm-title">Find My Room</h2>
      <p class="sm-intro">Not sure which room suits the guest? Enter their trip and the Smart Booking Assistant will check what is available, match it to the group and budget, and work out the total.</p>
      <div class="sm-panel">
        <form id="smForm" novalidate>
          <fieldset class="sm-seg">
            <legend>What are you planning?</legend>
            <div class="sm-segrow">
              <label><input type="radio" name="sm-purpose" value="stay" checked> Overnight stay</label>
              <label><input type="radio" name="sm-purpose" value="event"> Event or gathering</label>
            </div>
          </fieldset>
          <div class="sm-grid">
            <label><span id="smInL">Check-in (2:00 PM)</span><input type="date" id="smIn"></label>
            <label id="smOutWrap"><span>Check-out (12:00 NN)</span><input type="date" id="smOut"></label>
            <label><span>Guests</span><input type="number" id="smPx" min="1" max="500" value="2" inputmode="numeric"></label>
            <label><span id="smBudL">Budget per night (₱)</span><input type="number" id="smBudget" min="1" step="100" inputmode="numeric"></label>
            <label id="smTypeWrap"><span>Preferred accommodation</span>
              <select id="smType"><option value="any">No preference</option><option value="std">Standard Room</option><option value="fam">Family Room</option></select>
            </label>
            <label id="smEvWrap" hidden><span>Type of event</span><select id="smEvt"></select></label>
            <label><span>What matters most?</span>
              <select id="smPrio"><option value="balanced">A balanced choice</option><option value="budget">Closest to the budget</option><option value="space">More space for the group</option></select>
            </label>
          </div>
          <label class="sm-flex"><input type="checkbox" id="smFlex"> The guest is flexible with dates (also show nearby dates)</label>
          <div class="sm-go"><button type="submit" class="sm-btn" id="smGo">Find the best match</button></div>
        </form>
      </div>
      <div id="smRes" class="sm-res" aria-live="polite"></div>
    </section>



    <div class="panel claims" id="claimsPanel" hidden>
      <h2>Payments to verify <span class="count" id="claimsN"></span></h2>
      <p class="sub">A guest says they paid. Check the reference number in your GCash / Maya / bank record, then confirm. The booking is approved and the payment recorded for you.</p>
      <div class="list" id="listClaims"></div>
    </div>

    <div class="panel claims" id="depClaimsPanel" hidden>
      <h2>Security deposits to verify <span class="count" id="depClaimsN"></span></h2>
      <p class="sub">A guest says they paid the refundable security deposit online. Check the reference number in your GCash / Maya / bank record, then confirm. It is recorded as a held deposit (not revenue) and returned at check-out.</p>
      <div class="list" id="listDepClaims"></div>
    </div>

    <div class="panel claims" id="depHeldPanel" hidden>
      <h2>Security deposits held <span class="count" id="depHeldN"></span></h2>
      <p class="sub">Deposits the hotel is holding. Send the money back the way the guest paid it (shown on each row), then press <b>Return deposit</b> to record it (deduct damage or loss there if needed).</p>
      <div class="list" id="listDepHeld"></div>
    </div>

    <div class="panel claims" id="refundDuePanel" hidden>
      <h2>Refunds still due <span class="count" id="refundDueN"></span></h2>
      <p class="sub">Bookings cancelled 3 or more days before check-in. Send the money back the way the guest paid (shown on each row), then press <b>Record refund</b> to record it.</p>
      <div class="list" id="listRefundDue"></div>
    </div>

    <div class="panel claims" id="dcPanel" hidden>
      <h2>Date change requests <span class="count" id="dcN"></span></h2>
      <p class="sub">A guest asked to move their booking. Approve to apply the new dates (the price is recalculated at today's rates), or reject and the guest sees your note.</p>
      <div class="list" id="listDc"></div>
    </div>

    <div class="two">
      <div class="panel">
        <h2>Awaiting approval</h2>
        <p class="sub">Confirm the downpayment to secure these bookings. Unpaid online bookings are released after 24 hours (desk bookings after 72 hours).</p>
        <div class="list" id="listPending"></div>
      </div>
      <div class="panel">
        <h2>Today at the hotel</h2>
        <p class="sub">
          Check-in <?= e(CHECK_IN_TIME) ?> &middot; Check-out <?= e(CHECK_OUT_TIME) ?>
        </p>
        <h3>Arriving</h3>
        <div class="list" id="listIn"></div>
        <h3>Checked in</h3>
        <div class="list" id="listChecked"></div>
        <h3>Departing</h3>
        <div class="list" id="listOut"></div>
      </div>
    </div>
  </section>

  <!-- ============ RESERVATIONS ============ -->
  <section class="tab" id="tab-reservations" hidden>
    <div class="head">
      <div>
        <h1>Reservations</h1>
        <p class="sub">Review requests, record payments, and track every stay.</p>
      </div>
      <button type="button" class="btn primary" id="btnNew">+ New reservation</button>
    </div>
    <div class="toolbar">
      <div class="chips" id="resChips" role="group" aria-label="Filter by status">
        <button type="button" class="chip on" data-status="">All</button>
        <button type="button" class="chip" data-status="pending">Pending</button>
        <button type="button" class="chip" data-status="approved">Approved</button>
        <button type="button" class="chip" data-status="checked_in">Checked in</button>
        <button type="button" class="chip" data-status="completed">Completed</button>
        <button type="button" class="chip" data-status="cancelled">Cancelled</button>
        <button type="button" class="chip" data-status="no_show">No-show</button>
        <button type="button" class="chip on" id="resWhen" hidden title="Click to clear"></button>
      </div>
      <input
        type="search"
        id="resSearch"
        aria-label="Search reservations">
    </div>
    <div class="table-wrap">
      <table class="wide">
        <thead>
          <tr>
            <th>Ref</th><th>Guest</th><th>Room</th><th>Stay</th><th>Pax</th>
            <th class="r">Total</th>
            <th class="r">Paid</th>
            <th class="r">Balance</th>
            <th>Deposit</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="resBody"></tbody>
      </table>
    </div>
  </section>

  <!-- ============ AVAILABILITY ============ -->
  <section class="tab" id="tab-availability" hidden>
    <div class="head">
      <div>
        <h1>Availability</h1>
        <p class="sub">
          Live status of every room and the Event Hall.
          <span id="avUpdated" class="muted"></span>
        </p>
      </div>
      <div class="row">
        <label class="inline">From <input type="date" id="avFrom"></label>
        <label class="inline">To <input type="date" id="avTo"></label>
        <button type="button" class="btn" id="avToday">Tonight</button>
      </div>
    </div>
    <div class="legend" aria-label="Legend">
      <span class="tag st-available"><i></i>Available</span>
      <span class="tag st-pending"><i></i>Pending request</span>
      <span class="tag st-booked"><i></i>Booked</span>
      <span class="tag st-occupied"><i></i>Occupied</span>
      <span class="tag st-done"><i></i>Past stay</span>
    </div>
    <div id="avGroups"></div>

    <div class="panel">
      <div class="head tight">
        <div><h2>Two-week calendar</h2><p class="sub" id="calRange"></p></div>
        <div class="row">
          <button type="button" class="btn sm" id="calPrev">&larr; Prev</button>
          <button type="button" class="btn sm" id="calNow">Today</button>
          <button type="button" class="btn sm" id="calNext">Next &rarr;</button>
        </div>
      </div>
      <div class="legend cal-legend" aria-label="Calendar legend">
        <span class="tag st-free"><i></i>Free</span>
        <span class="tag st-pending"><i></i>Pending request</span>
        <span class="tag st-booked"><i></i>Booked</span>
        <span class="tag st-occupied"><i></i>Occupied</span>
        <span class="tag st-done"><i></i>Past stay</span>
      </div>
      <div class="cal-wrap"><div class="cal" id="cal"></div></div>
      <p class="sub">Tap a coloured day to open the reservation, or an empty day to start one.</p>
    </div>
  </section>

  <!-- ============ HOUSEKEEPING ============ -->
  <section class="tab" id="tab-housekeeping" hidden>
    <div class="head">
      <div>
        <h1>Housekeeping</h1>
        <p class="sub">Update the status of each room so everyone knows which rooms are ready for incoming guests. Checking a guest in marks the room <b>Occupied</b>; completing the stay marks it <b>Needs Cleaning</b>.</p>
      </div>
    </div>
    <div class="hk-counts" id="hkCounts"></div>
    <div id="hkGroups"></div>
  </section>

  <!-- ============ GUESTS ============ -->
  <section class="tab" id="tab-guests" hidden>
    <div class="head">
      <div>
        <h1>Guests</h1>
        <p class="sub">Guest records are created automatically with each reservation.</p>
      </div>
      <input
        type="search"
        id="guestSearch"
        aria-label="Search guests">
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Guest</th>
            <th>Contact</th>
            <th class="r">Bookings</th>
            <?php if ($isSuper): ?>
              <th class="r">Booked value</th>
            <?php endif; ?>
            <th>Last stay</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="guestBody"></tbody>
      </table>
    </div>
  </section>


  <!-- ============ ROOM SERVICE ============ -->
  <section class="tab" id="tab-service" hidden>
    <div class="head">
      <div>
        <h1>Room service</h1>
        <p class="sub">Requests from checked-in guests. This list refreshes by itself. Food charges are added to the guest&rsquo;s bill: collect them at check-out.</p>
      </div>
    </div>
    <div class="table-wrap">
      <table class="wide">
        <thead>
          <tr><th>Time</th><th>Room</th><th>Guest</th><th>Request</th><th>Details</th><th class="r">Total</th><th>Status</th><th></th></tr>
        </thead>
        <tbody id="rsBody"></tbody>
      </table>
    </div>
  </section>

  <!-- ============ CUSTOMER SERVICE CHAT ============ -->
  <section class="tab" id="tab-chat" hidden>
    <div class="head">
      <div>
        <h1>Customer chat</h1>
        <p class="sub">Messages from the website chat. The automatic assistant answers first; when you reply, it stays quiet until you hand the chat back. This list refreshes by itself.</p>
      </div>
    </div>
    <div class="chat-admin">
      <div class="chat-list" id="chatList" role="list"></div>
      <div class="chat-pane" id="chatPane">
        <p class="empty" id="chatEmpty">Select a conversation to read and reply.</p>
        <div class="chat-view" id="chatView" hidden>
          <div class="chat-top">
            <div><b id="chatWho"></b><small id="chatSub"></small></div>
            <div class="chat-tools">
              <button type="button" class="btn sm" id="chatBot">Hand back to assistant</button>
              <button type="button" class="btn sm" id="chatClose">Close chat</button>
            </div>
          </div>
          <pre class="chat-bk" id="chatBk" hidden></pre>
          <div class="chat-msgs" id="chatMsgs" aria-live="polite"></div>
          <form class="chat-form" id="chatForm">
            <textarea id="chatText" rows="2" maxlength="1000"></textarea>
            <button type="submit" class="btn primary">Send</button>
          </form>
        </div>
      </div>
    </div>
  </section>

  <!-- ============ REPORTS (Super Admin) ============ -->
  <?php if ($isSuper): ?>
  <section class="tab" id="tab-reports" hidden>
    <div class="head">
      <div>
        <h1>Booking &amp; revenue reports</h1>
        <p class="sub">Based on the reservations and payments recorded in the system.</p>
      </div>
      <div class="row">
        <label class="inline">From <input type="date" id="rpFrom"></label>
        <label class="inline">To <input type="date" id="rpTo"></label>
        <button type="button" class="btn primary" id="rpGo">Generate</button>
        <button type="button" class="btn" id="rpCsv">Export CSV</button>
        <button type="button" class="btn" onclick="window.print()">Print</button>
      </div>
    </div>
    <div class="stats" id="rpStats"></div>
    <div class="panel" id="rpDetail" hidden></div>
    <div class="panel" id="rpBooked">
      <div class="row" style="justify-content:space-between">
        <h2>Booked revenue graph</h2>
        <div class="row">
          <button type="button" class="btn sm" data-booked="day">Per day</button>
          <button type="button" class="btn sm" data-booked="week">Per week</button>
          <button type="button" class="btn sm primary" data-booked="month">Per month</button>
        </div>
      </div>
      <p class="sub">Rooms + room service of confirmed bookings, by check-in date. Click a bar to see the bookings.</p>
      <div id="rpBookedChart" style="overflow-x:auto"></div>
    </div>
    <div class="panel" id="rpCash">
      <div class="row" style="justify-content:space-between">
        <h2>Revenue collected</h2>
        <div class="row">
          <button type="button" class="btn sm primary" data-cash="day">Per day</button>
          <button type="button" class="btn sm" data-cash="week">Per week</button>
          <button type="button" class="btn sm" data-cash="month">Per month</button>
        </div>
      </div>
      <p class="sub">Money received in the chosen dates, refunds deducted. Click a row to see the payments.</p>
      <div class="tablewrap" style="max-height:360px;overflow:auto">
        <table class="plain">
          <thead><tr><th id="rpCashHead">Day</th><th class="r">Payments</th><th class="r">Revenue</th></tr></thead>
          <tbody id="rpCashBody"></tbody>
        </table>
      </div>
    </div>
    <div>
      <div class="panel">
        <h2>By room &amp; facility</h2>
        <table class="plain">
          <thead>
            <tr>
              <th>Room</th>
              <th class="r">Bookings</th>
              <th class="r">Nights</th>
              <th class="r">Revenue</th>
            </tr>
          </thead>
          <tbody id="rpRooms"></tbody>
        </table>
      </div>
    </div>
    <div class="panel" id="rpDeposits">
      <h2>Security deposits</h2>
      <p class="sub">Refundable deposits collected at check-in. They are not revenue; only the part kept for damage or loss counts as income.</p>
      <div class="stats" id="rpDepStats"></div>
      <div style="overflow-x:auto">
        <table class="plain">
          <thead><tr><th>When</th><th>Reservation</th><th>Guest</th><th>Entry</th><th>Method / note</th><th>By</th><th class="r">Amount</th></tr></thead>
          <tbody id="rpDepBody"></tbody>
        </table>
      </div>
    </div>
    <div class="panel">
      <h2>Bookings by status</h2>
      <table class="plain">
        <thead>
          <tr>
            <th>Status</th>
            <th class="r">Bookings</th>
            <th class="r">Amount</th>
          </tr>
        </thead>
        <tbody id="rpStatus"></tbody>
      </table>
    </div>
    <p class="sub">
      Click any card, month bar or row to see the bookings behind it.
      Booked revenue counts approved, checked-in and completed reservations by check-in date, including room service.
      Outstanding balance is what is still unpaid (room and room service) on those reservations.
      Collected is the net cash recorded in the period (refunds deducted).
      Forfeited downpayments are kept under the 3-day non-refundable policy.
      Cancelled and no-show bookings are listed when the stay was due OR the cancellation happened in the chosen dates.
      Refunded is the money handed back in the dates. Refunds still waiting to be returned are on the Overview.
      Deposits refunded is the refundable security deposit handed back to guests in the dates (shown separately from Refunded, which is for cancelled bookings); the table lists any amount kept for damage or loss.
    </p>
  </section>
  <?php endif; ?>

  <?php if ($isSuper): ?>
  <!-- ============ MANAGE (Super Admin) ============ -->
  <section class="tab" id="tab-manage" hidden>
    <div class="head">
      <div>
        <h1>Manage</h1>
        <p class="sub">Change how the hotel runs. Pick a topic below.</p>
      </div>
    </div>
    <div id="manageBody"></div>
  </section>
  <?php endif; ?>

</main>

<dialog id="dlg"><div id="dlgBody"></div></dialog>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
<div id="popups" class="popups" aria-live="polite"></div>

<script src="../js/required-marks.js?v=20261128"></script>
<script src="../js/uiextras.js?v=20261128"></script>
<script src="assets/js/admin.js?v=20261204"></script>
</body>
</html>
