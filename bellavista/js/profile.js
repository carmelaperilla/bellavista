// My Profile: view details, edit name/phone, change (or set) password
const P = $("pc");
const joined = (t) => new Date(t.replace(" ", "T")).toLocaleDateString("en-PH", { month: "long", year: "numeric" });

async function show() {
  await Promise.all([authReady, cfgReady]);
  if (!USER) {
    P.innerHTML = '<div class="msg err">Please log in to see your profile.</div>';
    openAuth(false);
    return;
  }
  const b = await api("mybookings"),
    n = (b.rows || []).length,
    stays = (b.rows || []).filter((r) => r.status == "Completed").length;
  P.innerHTML = `<div class="profile-grid">
    <div class="card pf-head">
      <span class="avatar big" aria-hidden="true">${esc(USER.name.trim().charAt(0).toUpperCase())}</span>
      <h3>${esc(USER.name)}</h3>
      <p>${esc(USER.email)}</p>
      <p class="note">Member since ${joined(USER.created_at)}<br>${n} booking${n == 1 ? "" : "s"} · ${stays} completed stay${stays == 1 ? "" : "s"}</p>
      <a class="btn s" href="account.html">My bookings</a>
    </div>

    <div>
      <form class="card" id="pf-form" autocomplete="on">
        <h3>Your details</h3>
        <label>First name <span class="req">*</span><input id="pf-first" value="${esc(nameParts(USER).first)}" autocomplete="given-name" maxlength="60" required></label>
        <label>Middle name <small>(optional)</small><input id="pf-mid" value="${esc(nameParts(USER).middle)}" autocomplete="additional-name" maxlength="60"></label>
        <label>Last name <span class="req">*</span><input id="pf-last" value="${esc(nameParts(USER).last)}" autocomplete="family-name" maxlength="60" required></label>
        <label>Email<input value="${esc(USER.email)}" disabled></label>
        <small class="pf-hint">Your email is your login, so it cannot be changed here.</small>
        <label>Mobile number <span class="req">*</span><input id="pf-phone" type="tel" value="${esc(phoneFmt(USER.phone))}" autocomplete="tel"></label>
        <div id="pf-msg" aria-live="polite"></div>
        <p><button class="btn" type="submit">Save changes</button></p>
      </form>

      <form class="card" id="pw-form" style="margin-top:16px">
        <h3>${USER.has_pw ? "Change password" : "Set a password"}</h3>
                ${USER.has_pw ? '<label>Current password<input id="pw-cur" type="password" required autocomplete="current-password"></label>' : ""}
        <label>New password<input id="pw-new" type="password" required autocomplete="new-password"></label>
        <label>Confirm new password<input id="pw-new2" type="password" required autocomplete="new-password"></label>
        <div id="pw-msg" aria-live="polite"></div>
        <p><button class="btn" type="submit">${USER.has_pw ? "Update password" : "Set password"}</button></p>
      </form>

    </div>
  </div>`;

  phoneInput($("pf-phone"));

  // ----- save details -----
  $("pf-form").onsubmit = async (e) => {
    e.preventDefault();
    const j = await api("profile", { first_name: $("pf-first").value, middle_name: $("pf-mid").value, last_name: $("pf-last").value, phone: $("pf-phone").value });
    if (j.error) return ($("pf-msg").innerHTML = `<div class="msg err">${esc(j.error)}</div>`);
    USER = j;
    renderAuth();
    toast("Profile saved.");
    show();
  };

  // ----- change / set password -----
  $("pw-form").onsubmit = async (e) => {
    e.preventDefault();
    const m = (t, k = "err") => ($("pw-msg").innerHTML = `<div class="msg ${k}">${esc(t)}</div>`);
    if ($("pw-new").value != $("pw-new2").value) return m("The two new passwords do not match.");
    const j = await api("chpw", { current: $("pw-cur") ? $("pw-cur").value : "", new: $("pw-new").value });
    if (j.error) return m(j.error);
    USER.has_pw = true;
    toast("Password updated.");
    show();
  };
}
window.onAuth = () => (USER ? show() : (location.href = "index.html"));
show();
