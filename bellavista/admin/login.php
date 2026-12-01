<?php
require __DIR__ . '/config.php';

// Opening the login page always shows the login form, even if someone logged in earlier on this browser.
// (A guest who clicks the staff link must never land inside the dashboard.) Any old staff session is closed here.
if ($_SERVER['REQUEST_METHOD'] === 'GET' && (!empty($_SESSION['staff_id']) || !empty($_SESSION['pw_pending']))) {
    $_SESSION = [];
    session_regenerate_id(true);
}

$error = '';
$dbError = '';
$mustChange = false;   // true = show the "choose your own password" step

try {
    $pdo = db();

    // First run only: create two starter accounts. They must choose their own password at the first login.
    if ((int)$pdo->query('SELECT COUNT(*) FROM staff')->fetchColumn() === 0) {
        $insert = $pdo->prepare(
            'INSERT INTO staff (username, full_name, role, password_hash, must_change_pw) VALUES (?, ?, ?, ?, 1)'
        );
        $insert->execute(['superadmin', 'Super Admin', 'super_admin', password_hash('Admin@123', PASSWORD_DEFAULT)]);
        $insert->execute(['receptionist', 'Receptionist', 'receptionist', password_hash('Reception@123', PASSWORD_DEFAULT)]);
    }
} catch (Throwable $ex) {
    $dbError = 'Cannot reach the database. Make sure MySQL is running in XAMPP, '
             . 'that sql/bellavista.sql was imported, and that includes/db_config.php is correct.';
}

/** Start the logged-in session for this staff member and go to the dashboard. */
function finish_login(array $staff): void
{
    session_regenerate_id(true);
    unset($_SESSION['pw_pending'], $_SESSION['pw_pending_until']);
    $_SESSION['staff_id'] = (int)$staff['id'];
    $_SESSION['staff_name'] = $staff['full_name'];
    $_SESSION['u'] = $staff['username'];     // used by the activity log
    $_SESSION['role'] = $staff['role'];
    $_SESSION['last_seen'] = time();
    logit('Logged in', $staff['username']);
    header('Location: ' . ($staff['role'] === 'housekeeping' ? 'housekeeping.php' : 'dashboard.php'));
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && !$dbError) {
    if (!csrf_check($_POST['csrf'] ?? null)) {
        $error = 'Your session expired. Please try again.';
    } elseif (($_POST['step'] ?? '') === 'newpw') {
        // ---- step 2: the account is flagged must_change_pw; the password was already checked in step 1 ----
        $pid = (int)($_SESSION['pw_pending'] ?? 0);
        $staff = null;
        if ($pid && time() <= (int)($_SESSION['pw_pending_until'] ?? 0)) {
            $q = $pdo->prepare('SELECT * FROM staff WHERE id = ? AND must_change_pw = 1');
            $q->execute([$pid]);
            $staff = $q->fetch();
        }
        if (!$staff) {
            unset($_SESSION['pw_pending'], $_SESSION['pw_pending_until']);
            $error = 'Your session expired. Please log in again.';
        } else {
            $new = (string)($_POST['new_password'] ?? '');
            $mustChange = true;
            if ($new !== (string)($_POST['confirm_password'] ?? '')) {
                $error = 'The two passwords do not match.';
            } elseif ($msg = staff_pw_error($new, $staff['username'])) {
                $error = $msg;
            } else {
                $pdo->prepare('UPDATE staff SET password_hash = ?, must_change_pw = 0 WHERE id = ?')
                    ->execute([password_hash($new, PASSWORD_DEFAULT), $staff['id']]);
                logit('Chose a new password at first login', $staff['username']);
                finish_login($staff);
            }
        }
    } else {
        // ---- step 1: username + password. Failed attempts are counted in the database (per account and per IP address),
        //      so clearing cookies does not reset the lock-out. ----
        $username = trim((string)($_POST['username'] ?? ''));
        if (login_blocked('staff', $username)) {
            $error = 'Too many failed attempts. Please wait ' . LOGIN_WINDOW_SEC . ' seconds and try again.';
        } else {
            $stmt = $pdo->prepare('SELECT * FROM staff WHERE username = ?');
            $stmt->execute([$username]);
            $staff = $stmt->fetch();

            if ($staff && password_verify((string)($_POST['password'] ?? ''), $staff['password_hash'])) {
                login_ok('staff', $username);
                if ((int)$staff['must_change_pw'] === 1) {
                    session_regenerate_id(true);
                    $_SESSION['pw_pending'] = (int)$staff['id'];
                    $_SESSION['pw_pending_until'] = time() + 600;
                    $mustChange = true;
                } else {
                    finish_login($staff);
                }
            } else {
                login_fail('staff', $username);
                usleep(400000); // slow down guessing
                $error = 'Incorrect username or password.';
            }
        }
    }
}
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Admin Login | Bella Vista Hotel &amp; Events Place</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link
    href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap"
    rel="stylesheet">
  <link rel="stylesheet" href="assets/css/admin.css">
</head>
<body class="login-page">
  <main class="login-card">
    <img
      class="login-logo"
      src="assets/img/logo.png"
      alt="Bella Vista Hotel &amp; Events Place"
      onerror="this.remove()">
    <h1>Welcome back</h1>
    <p class="muted">Where Every Stay Blooms Into a Memory.</p>

    <?php if ($dbError): ?><div class="form-error"><?= e($dbError) ?></div><?php endif; ?>
    <?php if ($error): ?><div class="form-error" role="alert"><?= e($error) ?></div><?php endif; ?>

    <?php if ($mustChange): ?>
    <p class="muted"><b>Choose your own password.</b> This account still has a starter password. Use at least <?= (int)PW_MIN ?> characters.</p>
    <form method="post" autocomplete="off">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <input type="hidden" name="step" value="newpw">
      <label>New password
        <input type="password" name="new_password" minlength="<?= (int)PW_MIN ?>" required autofocus autocomplete="new-password">
      </label>
      <label>Confirm new password
        <input type="password" name="confirm_password" minlength="<?= (int)PW_MIN ?>" required autocomplete="new-password">
      </label>
      <button type="submit" class="btn primary block">Save and log in</button>
    </form>
    <?php else: ?>
    <form method="post" autocomplete="off">
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <label>Username
        <input type="text" name="username" required autofocus>
      </label>
      <label>Password
        <input type="password" name="password" required>
      </label>
      <button type="submit" class="btn primary block">Log in</button>
    </form>
    <?php endif; ?>
    <p class="login-foot">
      Staff access only &middot;
      Check-in <?= e(CHECK_IN_TIME) ?> &middot;
      Check-out <?= e(CHECK_OUT_TIME) ?>
    </p>
    <p class="login-foot"><a href="../index.html">&larr; Back to the guest website</a></p>
  </main>
<script src="../js/required-marks.js?v=20261128"></script>
<script src="../js/uiextras.js?v=20261128"></script>
</body>
</html>
