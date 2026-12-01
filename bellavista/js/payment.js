// Confirm & pay page. Works for ONE reservation (?id=PINE-123) or a multi-room booking (?id=PINE-123,CEDAR-456)
// Guest picks QR / GCash / Maya / card, pays, sends the reference no.; staff confirm it in the admin portal.
const rid = new URLSearchParams(location.search).get("id"),
  P = $("pc");

const ICON = {
  qr: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v1M14 20h1M18 18h3v3h-3z"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18M16 15h2"/></svg>',
  cal: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
  bank: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 9l9-5 9 5M5 9v9M10 9v9M14 9v9M19 9v9M3 20h18"/></svg>',
  card: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/></svg>',
};
// Logo tiles. order: card, QR, Maya, GCash  [name, logo html]
const LOGO = {
  card: '<svg viewBox="0 0 48 30" width="44" height="28" aria-hidden="true"><circle cx="17" cy="15" r="11" fill="#eb001b"/><circle cx="31" cy="15" r="11" fill="#f79e1b"/><path d="M24 6.2a11 11 0 0 1 0 17.6 11 11 0 0 1 0-17.6z" fill="#ff5f00"/></svg>',
  qr: '<span class="lg-qr">' + ICON.qr + '<b>QR Ph</b></span>',
  maya: '<span class="lg-word" style="color:#00a86b">maya</span>',
  gcash: '<span class="lg-word" style="color:#0a6cff"><i class="lg-g">G</i>Cash</span>',
};
const M = {
  card: ["Credit / Debit card", LOGO.card],
  qr: ["QR Ph", LOGO.qr],
  maya: ["Maya", LOGO.maya],
  gcash: ["GCash", LOGO.gcash],
};
const ORDER = ["card", "qr", "maya", "gcash"];
const STEPS = {
  qr: (a) => [`Open your bank or e-wallet app and tap <b>Scan QR</b>.`, `Pay exactly <b>${a}</b>.`],
  gcash: (a) => [`Open <b>GCash</b> and tap <b>Scan QR</b> (or <b>Send Money</b> to the number shown).`, `Pay exactly <b>${a}</b>.`],
  maya: (a) => [`Open <b>Maya</b> and tap <b>Scan QR</b> (or <b>Send Money</b> to the number shown).`, `Pay exactly <b>${a}</b>.`],
};
const prettyDate = (s) => new Date(s + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
const pmValue = () => (document.querySelector("input[name=pm]:checked") || {}).value;
let INFO = {};
let RCPTS = [];
const RKIND = { downpayment: "Downpayment", balance: "Balance", refund: "Refund" };
// One receipt per payment, made automatically
const rcptList = () =>
  RCPTS.length
    ? `<h4>Receipts</h4>${RCPTS.map((x) => `<div class="fare"><a href="receipt.php?id=${x.id}" target="_blank" rel="noopener">${esc(x.no)}</a><span>${esc(RKIND[x.kind] || x.kind)} · ${f(Math.abs(x.amount))}</span></div>`).join("")}`
    : "";
let note = "";
const status = (r) => (r.status == "Approved" ? "Confirmed" : r.status);
const sum = (rows, fn) => rows.reduce((t, r) => t + fn(r), 0);
// What a stay still owes: room total + room-service charges - payments
const owed = (r) => +r.total + (+r.rs || 0) - +r.paid;

// Room number + floor appear once the booking is confirmed
const where = (r) =>
  r.room_no
    ? `<p class="roomno">Room <b>${place(r)}</b></p>`
    : ["Pending", "Approved"].includes(r.status)
      ? '<p class="note">Your room number and floor will be shown here once your booking is confirmed.</p>'
      : "";

// Each method has its own QR (and number): QR Ph, Maya and GCash
const QRKEY = { qr: "qrph", maya: "maya", gcash: "gcash" };
const qrOf = (k) => ((INFO.qrs || {})[QRKEY[k]] || (k == "qr" ? INFO.qr : "") || "");
const numOf = (k) => (k == "qr" ? INFO.number : (INFO.numbers || {})[k] || INFO.number) || "";
const acct = (k) =>
  (INFO.name ? `<div><small>Account name</small><b>${esc(INFO.name)}</b></div>` : "") +
  (numOf(k) ? `<div><small>${k == "gcash" ? "GCash number" : k == "maya" ? "Maya number" : "Account no."}</small><b>${esc(numOf(k))}</b></div>` : "");
const REF =
  '<label class="ref">Reference number <span class="req">*</span><input id="f_ref" autocomplete="off" inputmode="numeric" pattern="[0-9]{6,13}" minlength="6" maxlength="13" placeholder="6 to 13 digits" required></label><button class="btn" id="send" type="button">Confirm and send</button>';

// What the guest sees for each method
function panel(k, due) {
  const a = f(due);
  if (k == "card")
    return `<div class="cards-prev"><div class="cc olive"><span class="chip"></span><b id="pv_no">•••• •••• •••• ••••</b><span><small>Card holder</small><i id="pv_name">Full name</i></span><em>VISA</em></div>
      <div class="cc sand"><span class="chip"></span><b>•••• •••• •••• ••••</b><span><small>Card holder</small><i>Full name</i></span><em>MC</em></div></div>
      <div class="fields"><label>Card name <span class="req">*</span><input id="f_name" autocomplete="cc-name"></label>
      <label>Card number <span class="req">*</span><input id="f_card" inputmode="numeric" autocomplete="cc-number" maxlength="19"></label>
      <div class="two"><label>Expiry date <span class="req">*</span><input id="f_exp" inputmode="numeric" autocomplete="cc-exp" maxlength="5"></label><label>CVV <span class="req">*</span><input id="f_cvv" type="password" inputmode="numeric" maxlength="4" autocomplete="cc-csc"></label></div></div>
      <p class="note">For your safety the full card number and CVV are never saved or sent. Only the last 4 digits go to the hotel, and the hotel finishes the card payment with you.</p>
      <button class="btn" id="send" type="button">Confirm and pay ${a}</button>`;
  // QR Ph, Maya and GCash each show their own QR (empty once the hotel has deleted it)
  const qr = qrOf(k),
    hasQR = !!qr,
    label = M[k][0],
    steps = hasQR
      ? STEPS[k](a)
      : [`Open your bank or e-wallet app and tap <b>Send Money</b> to the account shown above.`, `Pay exactly <b>${a}</b>.`];
  return `<div class="qr-wrap">${hasQR ? `<img src="${esc(qr)}" alt="Hotel ${esc(label)} QR" width="230" height="230">` : ""}<div class="acct">${acct(k)}<div><small>Amount to pay</small><b>${a}</b></div></div></div>
    ${hasQR ? "" : `<p class="note">${numOf(k) || INFO.name ? `The hotel's ${label} QR code is not available right now.` : "The hotel has not added its payment details yet. Please contact the front desk to pay."}</p>`}
    <ol class="steps">${steps.map((x) => `<li>${x}</li>`).join("")}<li>Type the <b>reference no.</b> from your receipt below.</li></ol>${REF}`;
}

// Right-hand summary card
function summary(rows, due, bal) {
  const multi = rows.length > 1, first = rows[0];
  const lines = rows
    .map((r) => {
      const n = nights(r.ci, r.co);
      const cancel = ["Pending", "Approved"].includes(r.status)
        ? `<button type="button" class="lnk" data-cx="${r.id}" data-ci="${r.ci}">Cancel${multi ? " this room" : " reservation"}</button>`
        : "";
      return `<div class="sm-room"><img src="${IMG[r.unit]}" alt="${esc(r.unit)}"><div><b>${esc(uName(r.unit))}</b><small>${r.id}${" · " + n + " night" + (n == 1 ? "" : "s")}</small>
        <span class="tag ${r.status}">${status(r)}</span>${r.rf != "None" ? ` <small>${esc(r.rf)}</small>` : ""}${where(r)}${depNote(r)}${cancel}
        ${r.status == "Checked-in" && r.unit != "Event Hall" ? `<a class="btn s" href="roomservice.html?id=${r.id}">Order room service</a>` : ""}</div></div>`;
    })
    .join("");
  const rsT = sum(rows, (r) => +r.rs || 0),
    total = sum(rows, (r) => +r.total) + rsT,
    paid = sum(rows, (r) => +r.paid),
    staying = rows.every((r) => r.status == "Checked-in");
  return `<aside class="pp-side"><h3>${multi ? `Your booking · ${rows.length} rooms` : `Reservation ${first.id}`}</h3>${lines}
    <div class="sm-dates"><div><small>Check in</small><b>${prettyDate(first.ci)}</b></div><div><small>Check out</small><b>${prettyDate(first.co)}</b></div><div><small>Guests</small><b>${sum(rows, (r) => +r.pax || 0) || "-"}</b></div></div>
    <h4>Fare summary</h4>
    ${rows.map((r) => `<div class="fare"><span>${esc(uName(r.unit))}</span><span>${f(r.total)}</span></div>`).join("")}
    ${rsT > 0 ? `<div class="fare"><span>Room service</span><span>${f(rsT)}</span></div>` : ""}
    <div class="fare tot"><span>Total</span><span>${f(total)}</span></div>
    ${due > 0 ? `<div class="fare due"><span>${bal ? "Balance due now" : "Downpayment due now"}</span><span>${f(due)}</span></div>` : ""}
    <div class="fare"><span>Paid so far</span><span>${f(paid)}</span></div>
    ${rcptList()}
    <div class="fare"><span>${staying ? "Balance (room service, pay before check-out)" : "Room balance (pay at check-in)"}</span><span>${f(total - paid)}</span></div></aside>`;
}

let claimTimer = null;
async function show() {
  clearInterval(claimTimer);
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
  RCPTS = j.receipts || [];
  const rows = j.rows,
    downRows = rows.filter((r) => r.status == "Pending"),
    // A guest who is already checked in pays what they owe (room service + any room balance) the same way
    owing = downRows.length ? [] : rows.filter((r) => r.status == "Checked-in" && r.unit != "Event Hall" && owed(r) > 0),
    bal = owing.length > 0,
    pending = bal ? owing : downRows,
    due = bal ? sum(owing, owed) : sum(downRows, (r) => r.down - r.paid),
    claim = j.claim;
  let h = `<nav class="crumbs"><a href="index.html">Home</a> › <a href="account.html">My bookings</a> › <span>Confirm and pay</span></nav><div class="pp-grid"><div class="pp-main"><h2>${bal ? "Pay your balance" : "Confirm your booking"}</h2>`;
  if (note) h += `<div class="msg ok">${note}</div>`;
  note = "";
  let methods = [];
  if (pending.length) {
    INFO = await api("pay_info");
    methods = ORDER;
    const waiting = claim && claim.status == "pending";
    const first = pending[0];
    if (bal)
      h += `<h3><i class="stp">1</i>What you owe</h3><div class="msg info">Room service charges: <b>${f(sum(owing, (r) => +r.rs || 0))}</b>${
        sum(owing, (r) => +r.total - +r.paid) > 0 ? ` · Room balance: <b>${f(sum(owing, (r) => +r.total - +r.paid))}</b>` : ""
      }<br>Total to pay now: <b>${f(due)}</b></div>`;
    else h += `<h3><i class="stp">1</i>Your stay</h3><div class="pills"><div><i class="pi">${ICON.cal}</i><span><small>Dates</small>${prettyDate(first.ci)} – ${prettyDate(first.co)}</span></div><div><i class="pi">${ICON.user}</i><span><small>Guests</small>${sum(rows, (r) => +r.pax || 0) || "-"} guest(s)</span></div></div>`;
    if (waiting)
      h += `<div class="msg ok"><b>Payment sent. We are checking it.</b><br>Reference <b>${esc(claim.reference)}</b> · ${f(claim.amount)} via ${esc(claim.method)}. ${bal ? "The front desk will mark your balance as paid as soon as they verify it." : "Your booking is confirmed as soon as the hotel verifies it."} This page updates by itself.</div><p><button class="btn s" id="redo" type="button">Wrong reference? Send it again</button></p>`;
    if (claim && claim.status == "rejected") h += `<div class="msg err">${esc(claim.note || "We could not find your payment.")} You can try again below.</div>`;
    h += `<div id="payform" ${waiting ? "hidden" : ""}><h3><i class="stp">2</i>How would you like to pay?</h3><p class="note">${bal ? `Amount due now: <b>${f(due)}</b>. Room-service charges must be paid before you check out. You can also settle them at the front desk.` : `Downpayment due now: <b>${f(due)}</b>. Pay within 24 hours or the reservation is automatically cancelled.`}</p>
      <fieldset class="methods"><legend class="sr">Choose how to pay</legend>${methods
        .map((k) => `<label class="method"><input type="radio" name="pm" value="${k}"><span class="mt"><span class="logo">${M[k][1]}</span><u class="ck" aria-hidden="true">✓</u></span><small class="mn">${M[k][0]}</small></label>`)
        .join("")}</fieldset>
      <h3><i class="stp">3</i>Pay ${f(due)}</h3><div id="pf" class="pf"><p class="note">Pick a payment method above.</p></div><div id="pmsg" aria-live="polite"></div></div>`;
  } else if (rows.some((r) => r.status == "Approved"))
    h += `<div class="msg ok">Your reservation is confirmed. The balance of ${f(sum(rows.filter((r) => r.status == "Approved"), (r) => r.total - r.paid))} is paid in full when you check in${rows.some((r) => r.event_type) ? "" : " (from 2:00 PM)"} at the front desk. Any room-service charges are paid before check-out.</div>`;
  else if (rows.some((r) => r.status == "Checked-in"))
    h += `<div class="msg ok">You are all settled. There is no balance to pay${rows.some((r) => +r.rs) ? ", including your room service" : ""}. New room service orders will appear here.</div>`;
  else h += `<div class="msg">Nothing to pay on this booking.</div>`;
  h += `</div>${summary(rows, due, bal)}</div>`;
  P.innerHTML = h;

  if (pending.length) {
    // While the hotel is verifying, quietly check again every 8 seconds
    if (claim && claim.status == "pending") claimTimer = setInterval(show, 8000);
    if ($("redo")) $("redo").onclick = () => {
      clearInterval(claimTimer);
      $("payform").hidden = false;
      $("redo").hidden = true;
    };
    const msg = (t) => ($("pmsg").innerHTML = t ? `<div class="msg err">${esc(t)}</div>` : "");

    async function send() {
      const k = pmValue();
      let ref;
      if (k == "card") {
        const no = ($("f_card").value || "").replace(/\D/g, ""), ex = $("f_exp").value, nm = ($("f_name").value || "").trim();
        if (nm.length < 2) return msg("Enter the name on the card.");
        if (no.length != 16) return msg("Enter the 16-digit card number.");
        const m = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(ex);
        if (!m || new Date(2000 + +m[2], +m[1], 1) < new Date()) return msg("Card is expired or the expiry is invalid (MM/YY).");
        if (!/^\d{3,4}$/.test($("f_cvv").value)) return msg("Enter the 3 or 4 digit CVV.");
        ref = ("Card ending " + no.slice(-4) + " " + nm).slice(0, 40);   // only the last 4 digits ever leave the browser
      } else {
        ref = ($("f_ref").value || "").replace(/\D/g, "").slice(0, 13);
        if (ref.length < 6) return msg("Enter the reference number from your receipt (digits only, 6 to 13 digits).");
      }
      $("send").disabled = true;
      const x = await api("pay_claim", { id: pending.map((r) => r.id).join(","), method: k, ref });
      if (x.error) {
        $("send").disabled = false;
        return msg(x.error);
      }
      note = bal ? "Thank you! We received your payment details. The front desk will confirm your balance shortly." : "Thank you! We received your payment details and will confirm your booking shortly.";
      show();
    }

    document.querySelectorAll("input[name=pm]").forEach(
      (el) =>
        (el.onchange = () => {
          msg("");
          const k = pmValue();
          $("pf").innerHTML = panel(k, due);
          if ($("send")) $("send").onclick = send;
          if ($("f_card")) $("f_card").oninput = (e) => {
            e.target.value = e.target.value.replace(/\D/g, "").slice(0, 16).replace(/(.{4})/g, "$1 ").trim();
            $("pv_no").textContent = (e.target.value + " ••••••••••••••••").slice(0, 19).trim() || "•••• •••• •••• ••••";
          };
          if ($("f_ref")) $("f_ref").oninput = (e) => (e.target.value = e.target.value.replace(/\D/g, "").slice(0, 13));
          if ($("f_name")) $("f_name").oninput = (e) => ($("pv_name").textContent = e.target.value || "Full name");
          if ($("f_exp")) $("f_exp").oninput = (e) => {
            const v = e.target.value.replace(/\D/g, "").slice(0, 4);
            e.target.value = v.length > 2 ? v.slice(0, 2) + "/" + v.slice(2) : v;
          };
        }),
    );
    // Start on the first method so the guest sees what to do right away
    if (!(claim && claim.status == "pending")) document.querySelector("input[name=pm]").click();
  }

  // Cancel one room
  P.querySelectorAll("[data-cx]").forEach(
    (btn) =>
      (btn.onclick = async () => {
        const policy = cancelPolicy(btn.dataset.ci, 0);
        const ok = await confirmCard({
          title: "Cancel this room?",
          message: "Are you sure you want to cancel this reservation? This cannot be undone.",
          note: policy.text,
          noteKind: policy.kind,
          yes: "Yes, cancel it",
          no: "Keep it",
        });
        if (!ok) return;
        const x = await api("ccancel", { id: btn.dataset.cx });
        if (x.error) alert(x.error);
        else
          note =
            x.refund_status == "Refund due"
              ? "Reservation cancelled. Your payment will be refunded to the same account or method you paid with."
              : x.refund_status == "Non-refundable"
                ? "Reservation cancelled. The payment is non-refundable under the 3-day policy."
                : "Reservation cancelled.";
        show();
      }),
  );
}
window.onAuth = () => (USER ? show() : (location.href = "index.html"));
show();
