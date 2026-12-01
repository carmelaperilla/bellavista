// Guest login / sign up (shared by every guest page)
// Needs js/common.js and js/nav.js (nav.js creates the #auth box in the top bar).
let USER = null,
  signup = false;

document.body.insertAdjacentHTML(
  "beforeend",
  `<div class="modal" id="am"><div class="card auth-card" role="dialog" aria-modal="true" aria-labelledby="at">
    <div class="auth-head"><h3 id="at">Login</h3><button class="auth-x" id="aclose" type="button" aria-label="Close">×</button></div>
    <div class="auth-body">
    <p class="note" id="asub"></p>
    <div id="sf" hidden>
      <label>First name <span class="req">*</span><input id="an" autocomplete="given-name" maxlength="60"></label>
      <label>Middle name <small>(optional)</small><input id="am2" autocomplete="additional-name" maxlength="60"></label>
      <label>Last name <span class="req">*</span><input id="al" autocomplete="family-name" maxlength="60"></label>
      <label>Mobile number <span class="req">*</span><input id="ap" type="tel" autocomplete="tel"></label>
    </div>
    <label id="aeml">Email <span class="req">*</span><input id="ae" type="email" autocomplete="email"></label>
    <label id="apwl">Password <span class="req">*</span><span class="pw"><input id="apw" type="password"><button type="button" class="pw-t" id="apwt" aria-label="Show password">Show</button></span></label>
    <p class="forgot" id="afw"><a href="#" id="aforgot">Forgot password?</a></p>
    <div id="rf" hidden>
      <label>New password <span class="req">*</span><span class="pw"><input id="rp1" type="password" autocomplete="new-password"></span></label>
      <label>Confirm new password <span class="req">*</span><span class="pw"><input id="rp2" type="password" autocomplete="new-password"></span></label>
    </div>
    <div id="amsg" aria-live="polite"></div>
    </div>
    <div class="auth-foot">
      <div class="auth-btns"><button class="btn" id="ago">Login</button></div>
      <p class="auth-swap"><a href="#" id="aswap"></a><a href="#" id="aback" hidden>&larr; Back to login</a></p>
    </div>
  </div></div>`,
);

// view: "main" = login / sign up, "forgot" = type your email and choose a new password right here
let view = "main";
function setView(v) {
  view = v;
  const main = v == "main";
  $("sf").hidden = !(main && signup);
  $("apwl").hidden = !main;
  $("aeml").hidden = false;
  $("afw").hidden = !(main && !signup);
  $("rf").hidden = main;
  $("aswap").hidden = !main;
  $("aback").hidden = main;
  if (main) {
    $("at").textContent = signup ? "Create your account" : "Welcome back";
    $("asub").textContent = signup
      ? "One account for booking rooms, events and room service."
      : "Log in to book, pay and manage your stay.";
    $("ago").textContent = signup ? "Sign up" : "Login";
    $("apw").autocomplete = signup ? "new-password" : "current-password";
    $("aswap").textContent = signup ? "Already have an account? Login" : "New here? Create an account";
  } else {
    $("at").textContent = "Forgot your password?";
    $("asub").textContent = "Enter the email you signed up with and choose a new password.";
    $("ago").textContent = "Save new password";
  }
}
function setMode(s) {
  signup = s;
  setView("main");
}
const amsg = (t, k = "err") => ($("amsg").innerHTML = t ? `<div class="msg ${k}">${esc(t)}</div>` : "");
function openAuth(s) {
  setMode(s);
  amsg("");
  $("am").classList.add("on");
  setTimeout(() => $(s ? "an" : "ae").focus(), 50);
}
// Forgot password: show the "enter your email" view (the email typed in the login box is kept)
function openForgot() {
  setView("forgot");
  amsg("");
  $("am").classList.add("on");
  setTimeout(() => $("ae").focus(), 50);
}
$("aforgot").onclick = (e) => {
  e.preventDefault();
  openForgot();
};
$("aback").onclick = (e) => {
  e.preventDefault();
  setMode(false);
  amsg("");
  $("ae").focus();
};
const closeAuth = () => $("am").classList.remove("on");
$("aclose").onclick = closeAuth;
$("am").addEventListener("click", (e) => e.target === $("am") && closeAuth());
$("aswap").onclick = (e) => {
  e.preventDefault();
  setMode(!signup);
  amsg("");
};
$("apwt").onclick = () => {
  const show = $("apw").type == "password";
  $("apw").type = show ? "text" : "password";
  $("apwt").textContent = show ? "Hide" : "Show";
};
phoneInput($("ap"));
emailInput($("ae"));
$("am").addEventListener("keydown", (e) => {
  if (e.key == "Escape") closeAuth();
  if (e.key == "Enter" && e.target.tagName == "INPUT") $("ago").click();
});

function loggedIn(j) {
  if (window.saveDraft) saveDraft();   // keep what the guest already filled in / chose (js/assistant.js puts it back after the reload)
  USER = j;
  closeAuth();
  renderAuth();
  if (window.onAuth) onAuth();
  // Reload so every part of the page (booking form, reviews, bookings list) starts fresh with the new session.
  setTimeout(() => location.reload(), 150);
}
$("ago").onclick = async () => {
  if (view == "forgot") return resetWithoutEmail();
  const btn = $("ago");
  btn.disabled = true;
  const j = signup
    ? await api("signup", { first_name: $("an").value, middle_name: $("am2").value, last_name: $("al").value, phone: $("ap").value, email: $("ae").value, password: $("apw").value })
    : await api("clogin", { email: $("ae").value, password: $("apw").value });
  btn.disabled = false;
  if (j.error) return amsg(j.error);
  loggedIn(j);
};

// ---------- Forgot password ----------
// The guest types their email and a new password, and it is saved right away.
async function resetWithoutEmail() {
  if ($("rp1").value !== $("rp2").value) return amsg("The two passwords do not match.");
  const btn = $("ago");
  btn.disabled = true;
  const j = await api("reset_direct", { email: $("ae").value, password: $("rp1").value });
  btn.disabled = false;
  if (j.error) return amsg(j.error);
  const email = j.email || $("ae").value;
  $("rp1").value = $("rp2").value = "";
  setMode(false);
  amsg("Your password has been changed. Please log in with your new password.", "ok");
  $("ae").value = email;
  $("apw").focus();
}

// ---------- Who is logged in ----------
// authReady resolves once we know whether the guest has a session. Pages wait for it before using USER.
const authReady = api("cme").then((j) => {
  USER = j && !j.error ? j : null;
  renderAuth();
});

// The account area of the top bar (the #auth box drawn by nav.js, outside the Menu): Login / Sign up buttons, or the guest's own dropdown
function renderAuth() {
  const box = document.getElementById("auth");
  if (!box) return;
  if (USER) {
    const first = String(USER.name || "").trim().split(/\s+/)[0] || "Guest";
    box.innerHTML = `<div class="dd">
      <button type="button" class="dd-btn user-btn" aria-label="My account" aria-haspopup="true" aria-expanded="false" aria-controls="acct-panel">
        <span class="avatar" aria-hidden="true">${esc(first.charAt(0).toUpperCase())}</span><span class="uname">${esc(first)}</span>
      </button>
      <div class="dd-panel right" id="acct-panel" role="menu">
        <h4>Hi, ${esc(first)}</h4>
        <a role="menuitem" href="account.html">My bookings</a>
        <a role="menuitem" href="profile.html">My profile</a>
        <a role="menuitem" href="#" id="nav-out">Log out</a>
      </div>
    </div>`;
    $("nav-out").onclick = async (e) => {
      e.preventDefault();
      await api("clogout", {});
      USER = null;
      renderAuth();
      if (window.onAuth) onAuth();
    };
  } else {
    box.innerHTML = `<button type="button" class="btn s ghost" id="nav-in">Login</button>
      <button type="button" class="btn s o" id="nav-up">Sign up</button>`;
    $("nav-in").onclick = () => openAuth(false);
    $("nav-up").onclick = () => openAuth(true);
  }
}
