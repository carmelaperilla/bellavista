<?php
require __DIR__ . '/config.php';
require_login();

// Housekeeping and the Super Admin / receptionists may open this page; everyone else is not logged in.
$name = $_SESSION['staff_name'] ?? 'Staff';
$role = $_SESSION['role'] ?? 'housekeeping';
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf" content="<?= e(csrf_token()) ?>">
  <title>Housekeeping | Bella Vista</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="assets/css/admin.css">
  <link rel="stylesheet" href="assets/css/housekeeping.css">
</head>
<body data-role="<?= e($role) ?>">

<header class="topbar hkp-top">
  <a class="brand" href="housekeeping.php">
    <img src="assets/img/logo.png" alt="" onerror="this.remove()">
    <span><b>Bella Vista</b><small>Housekeeping</small></span>
  </a>
  <div class="hkp-user">
    <span>Hi, <?= e($name) ?></span>
    <?php if ($role !== 'housekeeping'): ?><a class="btn sm" href="dashboard.php">Admin portal</a><?php endif; ?>
    <a class="btn sm" href="logout.php">Log out</a>
  </div>
</header>

<main class="page hkp-page">
  <div class="hkp-head">
    <div>
      <h1>Room status</h1>
      <p class="sub">Tap a button to update a room. The front desk sees the change right away, and this page refreshes by itself.</p>
    </div>
    <div class="hkp-live"><span id="hkpDot" class="hkp-dot"></span><span id="hkpStamp">Loading…</span>
      <button type="button" class="btn sm" id="hkpRefresh">Refresh</button></div>
  </div>

  <div class="hk-counts" id="hkpCounts"></div>
  <div id="hkpList" class="hkp-list" aria-live="polite"></div>
</main>

<dialog id="hkpDlg" class="hkp-dlg" aria-labelledby="hkpDlgTitle">
  <form method="dialog" id="hkpDlgForm">
    <h2 id="hkpDlgTitle">Report a problem</h2>
    <p id="hkpDlgRoom"></p>
    <label for="hkpNote" class="sr-only">What is the problem?</label>
    <textarea id="hkpNote" maxlength="255" required placeholder="Example: Aircon is not cooling, bathroom faucet is leaking, TV remote missing…"></textarea>
    <div class="cnt"><span id="hkpCnt">0</span>/255</div>
    <div class="row">
      <button type="button" class="btn" id="hkpDlgNo">Cancel</button>
      <button type="submit" class="btn primary" id="hkpDlgYes">Send report</button>
    </div>
  </form>
</dialog>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
<script src="assets/js/housekeeping.js?v=20261126"></script>
</body>
</html>
