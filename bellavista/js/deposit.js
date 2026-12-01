// Security deposit page (?id=PINE-123).
// The guest pays the refundable deposit by credit / debit card, QR / GCash / Maya and sends the reference no.; staff verify it in the admin portal.
const rid = new URLSearchParams(location.search).get("id"),
  P = $("pc");

const QRI = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v1M14 20h1M18 18h3v3h-3z"/></svg>';
const M = {
  card: ["Credit / Debit card", '<svg viewBox="0 0 48 30" width="44" height="28" aria-hidden="true"><circle cx="17" cy="15" r="11" fill="#eb001b"/><circle cx="31" cy="15" r="11" fill="#f79e1b"/><path d="M24 6.2a11 11 0 0 1 0 17.6 11 11 0 0 1 0-17.6z" fill="#ff5f00"/></svg>'],
  qr: ["QR Ph", '<span class="lg-qr">' + QRI + "<b>QR Ph</b></span>"],
  maya: ["Maya", '<span class="lg-word" style="color:#00a86b">maya</span>'],
  gcash: ["GCash", '<span class="lg-word" style="color:#0a6cff"><i class="lg-g">G</i>Cash</span>'],
};
const ORDER = ["card", "qr", "maya", "gcash"];
const STEPS = {
  qr: (a) => [`Open your bank or e-wallet app and tap <b>Scan QR</b>.`, `Pay exactly <b>${a}</b>.`],
  gcash: (a) => [`Open <b>GCash</b> and tap <b>Scan QR</b> (or <b>Send Money</b> to the number shown).`, `Pay exactly <b>${a}</b>.`],
  maya: (a) => [`Open <b>Maya</b> and tap <b>Scan QR</b> (or <b>Send Money</b> to the number shown).`, `Pay exactly <b>${a}</b>.`],
};
const QRKEY = { qr: "qrph", maya: "maya", gcash: "gcash" };
let INFO = {},
  note = "",
  timer = null;
const prettyDate = (s) => new Date(s + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
const pmValue = () => (document.querySelector("input[name=pm]:checked") || {}).value;
const qrOf = (k) => ((INFO.qrs || {})[QRKEY[k]] || (k == "qr" ? INFO.qr : "") || "");
const numOf = (k) => (k == "qr" ? INFO.number : (INFO.numbers || {})[k] || INFO.number) || "";
const acct = (k) =>
  (INFO.name ? `<div><small>Account name</small><b>${esc(INFO.name)}</b></div>` : "") +
  (numOf(k) ? `<div><small>${k == "gcash" ? "GCash number" : k == "maya" ? "Maya number" : "Account no."}</small><b>${esc(numOf(k))}</b></div>` : "");

// What the guest sees for each method
function panel(k, a) {
  if (k == "card")
    return `<div class="cards-prev"><div class="cc olive"><span class="chip"></span><b id="pv_no">•••• •••• •••• ••••</b><span><small>Card holder</small><i id="pv_name">Full name</i></span><em>VISA</em></div>
      <div class="cc sand"><span class="chip"></span><b>•••• •••• •••• ••••</b><span><small>Card holder</small><i>Full name</i></span><em>MC</em></div></div>
      <div class="fields"><label>Card name <span class="req">*</span><input id="f_name" autocomplete="cc-name"></label>
      <label>Card number <span class="req">*</span><input id="f_card" inputmode="numeric" autocomplete="cc-number" maxlength="19"></label>
      <div class="two"><label>Expiry date <span class="req">*</span><input id="f_exp" inputmode="numeric" autocomplete="cc-exp" maxlength="5"></label><label>CVV <span class="req">*</span><input id="f_cvv" type="password" inputmode="numeric" maxlength="4" autocomplete="cc-csc"></label></div></div>
      <p class="note">For your safety the full card number and CVV are never saved or sent. Only the last 4 digits go to the hotel, and the hotel finishes the card payment with you.</p>
      <button class="btn" id="send" type="button">Confirm and pay ${a}</button>`;
  const qr = qrOf(k),
    label = M[k][0],
    steps = qr ? STEPS[k](a) : [`Open your bank or e-wallet app and tap <b>Send Money</b> to the account shown above.`, `Pay exactly <b>${a}</b>.`];
  return `<div class="qr-wrap">${qr ? `<img src="${esc(qr)}" alt="Hotel ${esc(label)} QR" width="230" height="230">` : ""}<div class="acct">${acct(k)}<div><small>Amount to pay</small><b>${a}</b></div></div></div>
    ${qr ? "" : `<p class="note">${numOf(k) || INFO.name ? `The hotel's ${label} QR code is not available right now.` : "The hotel has not added its payment details yet. Please pay at the front desk."}</p>`}
    <ol class="steps">${steps.map((x) => `<li>${x}</li>`).join("")}<li>Type the <b>reference no.</b> from your receipt below.</li></ol>
    <label class="ref">Reference number <span class="req">*</span><input id="f_ref" autocomplete="off" inputmode="numeric" pattern="[0-9]{6,13}" minlength="6" maxlength="13" placeholder="6 to 13 digits" required></label><button class="btn" id="send" type="button">Confirm and send</button>`;
}

// ---- 1. the security deposit ----
// A booking can have several rooms; each room has its own deposit, but the guest pays them all in ONE payment.
const roomLabel = (x) => esc(uName(x.unit)) + (x.room_no && x.unit != "Event Hall" ? " · " + esc(x.room_no) : "");
const OPEN_ST = ["Approved", "Checked-in"];
const dueRows = (rows) => rows.filter((x) => +x.dep > 0 && x.dep_st == "None" && OPEN_ST.includes(x.status));
const sumOf = (rows, k) => rows.reduce((t, x) => t + (+x[k] || 0), 0);
function depSection(rows, dc) {
  const withDep = rows.filter((x) => +x.dep > 0);
  if (!withDep.length) return `<div class="msg">This booking has no security deposit.</div>`;
  const held = withDep.filter((x) => x.dep_st == "Held"),
    settled = withDep.filter((x) => ["Refunded", "Partly refunded", "Forfeited"].includes(x.dep_st)),
    due = dueRows(rows),
    unpaid = withDep.filter((x) => x.dep_st == "None"),
    r = rows[0];
  let h = "";
  if (held.length)
    h += `<div class="msg ok"><b>Deposit received: ${f(sumOf(held, "dep"))}${held.length > 1 ? ` (${held.length} rooms)` : ""}.</b><br>We hold it during your stay and return it at check-out, less any damage, loss or smoking fine.</div>`;
  if (settled.length) {
    const kept = sumOf(settled, "dep_kept");
    h += `<div class="msg ok">Security deposit: ${f(sumOf(settled, "dep") - kept)} returned${kept > 0 ? `, ${f(kept)} kept for damage or loss` : ""}.</div>`;
  }
  if (!due.length) {
    if (unpaid.some((x) => x.status == "Pending")) h += `<div class="msg info">The security deposit of <b>${f(sumOf(unpaid, "dep"))}</b> can be paid once your booking is confirmed (after the downpayment is verified).</div>`;
    else if (unpaid.length) h += `<div class="msg">This booking is ${esc(unpaid[0].status.toLowerCase())}, so no deposit is needed.</div>`;
    return h;
  }
  const total = sumOf(due, "dep"),
    a = f(total),
    waiting = dc && dc.status == "pending";
  const split =
    due.length > 1
      ? `<ul class="dep-split">${due.map((x) => `<li><span>${roomLabel(x)}</span><b>${f(x.dep)}</b></li>`).join("")}<li class="dep-total"><span>Total, paid in one payment</span><b>${a}</b></li></ul>`
      : "";
  h += `<p class="note">Refundable security deposit: <b>${a}</b>${due.length > 1 ? ` for your ${due.length} rooms. You pay it <b>once</b>, not room by room.` : "."} It is separate from your room total and is returned at check-out, less any damage, loss or the ₱2,000 smoking fine. You can pay it now, or in cash at the front desk when you check in.</p>${split}`;
  if (waiting)
    h += `<div class="msg ok"><b>Payment sent. We are checking it.</b><br>Reference <b>${esc(dc.reference)}</b> · ${f(dc.amount)} via ${esc(dc.method)}. The front desk will mark your deposit as received as soon as they verify it. This page updates by itself.</div>`;
  if (dc && dc.status == "rejected") h += `<div class="msg err">${esc(dc.note || "We could not find your payment.")} You can try again below.</div>`;
  if (!waiting)
    h += `<fieldset class="methods"><legend class="sr">Choose how to pay</legend>${ORDER.map((k) => `<label class="method"><input type="radio" name="pm" value="${k}"><span class="mt"><span class="logo">${M[k][1]}</span><u class="ck" aria-hidden="true">✓</u></span><small class="mn">${M[k][0]}</small></label>`).join("")}</fieldset>
      <div id="pf" class="pf"><p class="note">Pick a payment method above.</p></div><div id="pmsg" aria-live="polite"></div>`;
  return h;
}

async function show() {
  clearInterval(timer);
  await Promise.all([authReady, cfgReady]);
  if (!USER) {
    P.innerHTML = '<div class="msg err">Please log in to view your reservation.</div>';
    openAuth(false);
    return;
  }
  const j = await api("reservation", { id: rid });
  if (j.error) {
    P.innerHTML = `<div class="msg err">${esc(j.error)}</div>`;
    return;
  }
  const rows = j.rows && j.rows.length ? j.rows : [j.r],
    r = rows[0],
    dc = j.dclaim,
    due = dueRows(rows),
    dueTotal = sumOf(due, "dep");
  INFO = await api("pay_info");
  P.innerHTML = `<nav class="crumbs"><a href="index.html">Home</a> › <a href="account.html">My bookings</a> › <span>Security deposit</span></nav>
    <div class="pp-grid"><div class="pp-main"><h2>Security deposit</h2>${note ? `<div class="msg ok">${note}</div>` : ""}
      ${depSection(rows, dc)}
    </div>
    <aside class="pp-side"><h3>${rows.length > 1 ? `Booking · ${rows.length} rooms` : `Reservation ${esc(r.id)}`}</h3>
      ${rows.map((x) => `<div class="sm-room"><img src="${IMG[x.unit]}" alt="${esc(x.unit)}"><div><b>${roomLabel(x)}</b><small>${esc(x.id)}</small><span class="tag ${x.status}">${x.status == "Approved" ? "Confirmed" : x.status}</span></div></div>`).join("")}
      <div class="sm-dates"><div><small>Check in</small><b>${prettyDate(r.ci)}</b></div><div><small>Check out</small><b>${prettyDate(r.co)}</b></div></div>
      <div class="fare"><span>Security deposit${rows.length > 1 ? " (all rooms)" : ""}</span><span>${f(sumOf(rows, "dep"))}</span></div>
      <p class="note"><a href="account.html">← Back to My bookings</a></p></aside></div>`;
  note = "";

  // deposit: while staff verify, quietly check again every 8 seconds
  if (dc && dc.status == "pending") timer = setInterval(show, 8000);
  const msg = (t) => ($("pmsg").innerHTML = t ? `<div class="msg err">${esc(t)}</div>` : "");
  async function send() {
    const k = pmValue();
    let ref;
    if (k == "card") {
      const no = ($("f_card").value || "").replace(/\D/g, ""),
        ex = $("f_exp").value,
        nm = ($("f_name").value || "").trim();
      if (nm.length < 2) return msg("Enter the name on the card.");
      if (no.length != 16) return msg("Enter the 16-digit card number.");
      const m = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(ex);
      if (!m || new Date(2000 + +m[2], +m[1], 1) < new Date()) return msg("Card is expired or the expiry is invalid (MM/YY).");
      if (!/^\d{3,4}$/.test($("f_cvv").value)) return msg("Enter the 3 or 4 digit CVV.");
      ref = ("Card ending " + no.slice(-4) + " " + nm).slice(0, 40); // only the last 4 digits ever leave the browser
    } else {
      ref = ($("f_ref").value || "").replace(/\D/g, "").slice(0, 13);
      if (ref.length < 6) return msg("Enter the reference number from your receipt (digits only, 6 to 13 digits).");
    }
    $("send").disabled = true;
    const x = await api("dep_claim", { id: due.map((y) => y.id).join(","), method: k, ref });
    if (x.error) {
      $("send").disabled = false;
      return msg(x.error);
    }
    note = "Thank you! We received your deposit payment details. The front desk will confirm it shortly.";
    show();
  }
  document.querySelectorAll("input[name=pm]").forEach(
    (el) =>
      (el.onchange = () => {
        msg("");
        $("pf").innerHTML = panel(pmValue(), f(dueTotal));
        $("send").onclick = send;
        if ($("f_ref")) $("f_ref").oninput = (e) => (e.target.value = e.target.value.replace(/\D/g, "").slice(0, 13));
        if ($("f_card"))
          $("f_card").oninput = (e) => {
            e.target.value = e.target.value.replace(/\D/g, "").slice(0, 16).replace(/(.{4})/g, "$1 ").trim();
            $("pv_no").textContent = (e.target.value + " ••••••••••••••••").slice(0, 19).trim() || "•••• •••• •••• ••••";
          };
        if ($("f_name")) $("f_name").oninput = (e) => ($("pv_name").textContent = e.target.value || "Full name");
        if ($("f_exp"))
          $("f_exp").oninput = (e) => {
            const v = e.target.value.replace(/\D/g, "").slice(0, 4);
            e.target.value = v.length > 2 ? v.slice(0, 2) + "/" + v.slice(2) : v;
          };
      }),
  );
  if (document.querySelector("input[name=pm]")) document.querySelector("input[name=pm]").click();

}
window.onAuth = () => (USER ? show() : (location.href = "index.html"));
show();
