// Shared helpers used by the client and staff pages
const $ = (id) => document.getElementById(id),
  f = (n) => "₱" + Number(n).toLocaleString("en-PH");
const UNITS = ["Amethyst", "Emerald", "Sapphire", "Diamond", "Ruby", "Opal", "Event Hall"];
// Room codes from the project specification, shown beside each gemstone name
const ROOM_CODE = { Amethyst: "Room A", Emerald: "Room B", Sapphire: "Room C", Diamond: "FR1", Ruby: "FR2", Opal: "FR3" };
const uName = (u) => (ROOM_CODE[u] ? `${u} (${ROOM_CODE[u]})` : u); // "Amethyst (Room A)" for display
const STD = ["Amethyst", "Emerald", "Sapphire"],
  FAM = ["Diamond", "Ruby", "Opal"];
const type = (u) => (STD.includes(u) ? "std" : FAM.includes(u) ? "fam" : "hall");
const pad = (n) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
};
const nights = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
// "2026-12-24" + 1 day -> "2026-12-25"
const addDays = (s, n) => {
  const d = new Date(s + "T00:00:00");
  d.setDate(d.getDate() + n);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
};
// Event times: "14:00:00" -> 14 -> "2:00 PM"
const hour = (t) => parseInt(String(t).slice(0, 2), 10);
const fmtHour = (h) => (h % 12 || 12) + ":00 " + (h < 12 ? "AM" : "PM");
const evRange = (r) => fmtHour(hour(r.event_start)) + " – " + fmtHour(hour(r.event_start) + +r.event_hours);
// One-line description of a stay or an event (used on the payment and My Bookings pages)
const stay = (r) =>
  r.event_type
    ? `${r.ci} · ${esc(r.event_type)} · ${evRange(r)} (${r.event_hours} hrs) · ${r.pax} guest(s)`
    : `${r.ci} (2:00 PM) → ${r.co} (12:00 NN) · ${r.pax} guest(s)`;
// Small pop-up message at the bottom of the screen (nicer than alert())
function toast(msg, kind = "ok") {
  let t = document.getElementById("toast");
  if (!t) {
    document.body.insertAdjacentHTML("beforeend", '<div id="toast" role="status" aria-live="polite"></div>');
    t = document.getElementById("toast");
  }
  t.className = "show " + kind;
  t.textContent = msg;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.className = ""), 3800);
}
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
async function api(a, body) {
  try {
    const r = await fetch("api/api.php?a=" + a, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return await r.json();
  } catch (e) {
    return {
      error:
        "Cannot reach the server. Start Apache and MySQL in XAMPP and open http://localhost/bellavista/",
    };
  }
}
// Settings from the server (downpayment %, event types ...). Pages wait for cfgReady before using CFG.
const CFG = {};
const cfgReady = api("settings").then((j) => {
  Object.assign(CFG, j.error ? {} : j);
  // Room photos chosen by the hotel (Manage > Room details) replace the built-in ones everywhere
  Object.keys(CFG.info || {}).forEach((u) => {
    if (CFG.info[u].photos && CFG.info[u].photos.length) IMG[u] = CFG.info[u].photos[0];
  });
  document.querySelectorAll(".rc").forEach((card) => {
    const b = card.querySelector("[data-unit]"),
      im = card.querySelector("img");
    if (b && im && IMG[b.dataset.unit]) im.src = IMG[b.dataset.unit];
  });
  if (document.readyState == "loading") document.addEventListener("DOMContentLoaded", applyRates);
  else applyRates();
  document.dispatchEvent(new Event("ratesloaded"));
});

// Live price preview only; the server recomputes and enforces everything
// ext = extra Event Hall hours beyond the first 4
// Rates come from the server (the owner can change them in the admin portal). The numbers here are only a fallback.
const FALLBACK = { std: [3500, 1000], fam: [6000, 0], hall: [15000, 500] };
const rateOf = (u) => +(CFG.units && CFG.units[u] ? CFG.units[u].rate : FALLBACK[type(u)][0]);
const extraOf = (u) => +(CFG.units && CFG.units[u] ? CFG.units[u].extra_fee : FALLBACK[type(u)][1]);
function price(u, n, px, ext = 0) {
  const t = type(u),
    c = CFG.units && CFG.units[u] ? CFG.units[u] : {},
    // Base capacity (guests covered by the rate) and maximum come from the server (units table); these numbers are only a fallback
    DEF = { std: [2, 3], fam: [5, 5], hall: [30, 40] }[t] || [0, 0],
    base = +c.base || DEF[0],
    max = +c.max || DEF[1],
    // Guests above the base capacity pay the extra-person fee: once per stay (project document) unless the server says "per night" (EXTRA_FEE_PER_NIGHT in includes/core.php)
    extra = Math.max(0, px - base) * extraOf(u) * (t == "hall" ? 1 : CFG.extra_per_night ? n : 1);
  if (t == "hall") {
    const x = ext * (CFG.ext_rate || 0);
    return { max, base, total: rateOf(u) + extra + x, extra, ext: x };
  }
  return { max, base, total: n * rateOf(u) + extra, extra };
}
// Show the current rates in any text marked data-rate="Amethyst" / data-extra="Amethyst" (room cards on the home page)
function applyRates() {
  document.querySelectorAll("[data-rate]").forEach((el) => (el.textContent = f(rateOf(el.dataset.rate))));
  document.querySelectorAll("[data-extra]").forEach((el) => (el.textContent = f(extraOf(el.dataset.extra))));
}
const IMG = {
  "Amethyst": "images/rm1.jpg",
  "Emerald": "images/rm2.jpg",
  "Sapphire": "images/rm3.jpg",
  Diamond: "images/rm6.jpg",
  Ruby: "images/rm4.jpg",
  Opal: "images/rm5.jpg",
  "Event Hall": "images/event.jpg",
};

// Where the guest stays, e.g. "Room 101 · Floor 1". Empty until a room number is assigned/revealed.
const place = (r) =>
  r.room_no
    ? (r.unit == "Event Hall" ? "Event Hall" : "Room " + r.room_no) + (r.floor != null && r.floor !== "" ? " · Floor " + r.floor : "")
    : "";

// "Are you sure?" card (replaces the browser's plain confirm box). Resolves true on yes, false on no / Esc / click outside.
// confirmCard({ title, message, note, noteKind: "ok"|"warn", yes, no, danger })  - message and note may contain HTML (escape guest text with esc()).
function confirmCard(o) {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal on confirm-modal";
    m.innerHTML = `<div class="card confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="cc-t">
      <div class="cc-ico ${o.danger === false ? "" : "bad"}" aria-hidden="true">${o.danger === false ? "?" : "!"}</div>
      <h3 id="cc-t">${o.title || "Are you sure?"}</h3>
      <p class="cc-msg">${o.message || ""}</p>
      ${o.note ? `<div class="cc-note ${o.noteKind || "warn"}">${o.note}</div>` : ""}
      <div class="cc-btns"><button type="button" class="btn o" data-no>${o.no || "Keep it"}</button><button type="button" class="btn ${o.danger === false ? "" : "danger-fill"}" data-yes>${o.yes || "Yes"}</button></div>
    </div>`;
    const done = (v) => {
      document.removeEventListener("keydown", onKey, true);
      m.remove();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key == "Escape") {
        e.stopPropagation();
        done(false);
      }
    };
    m.addEventListener("click", (e) => {
      if (e.target === m) done(false);
    });
    m.querySelector("[data-no]").onclick = () => done(false);
    m.querySelector("[data-yes]").onclick = () => done(true);
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(m);
    m.querySelector("[data-no]").focus();
  });
}
// The cancellation-policy sentence shown on every cancel card (3+ days before check-in = refundable)
function cancelPolicy(ci, paid) {
  const early = nights(today(), ci) >= 3,
    has = +paid > 0;
  return early
    ? { kind: "ok", text: "Cancelling 3 or more days before check-in" + (has ? ": your payment will be refunded." : ": no charge.") }
    : { kind: "warn", text: "Cancelling less than 3 days before check-in" + (has ? ": your payment is <b>non-refundable</b>." : ": any payment would be non-refundable.") };
}

// ---------- Input limits: Philippine mobile, Gmail, card and reference numbers ----------
// Phone: numbers only, exactly 11 digits starting with 09 (e.g. 09171234567). Old +63 numbers are shown as 09...
const phoneFmt = (v) => {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("63")) d = "0" + d.slice(2);
  else if (d.startsWith("9")) d = "0" + d;
  return d.slice(0, 11);
};
const phoneOk = (v) => /^09\d{9}$/.test(String(v || ""));
function phoneInput(el) {
  if (!el || el.dataset.ph) return;
  el.dataset.ph = 1;
  el.type = "tel";
  el.inputMode = "numeric";
  el.maxLength = 11;
  el.placeholder = "09171234567";
  el.addEventListener("input", () => {
    if (!el.readOnly) el.value = phoneFmt(el.value);
  });
}
// Email: no spaces, short, and "@gmail.com" is added when the guest types only the name part
const gmailFix = (v) => {
  v = String(v || "").replace(/\s/g, "");
  return v && !v.includes("@") ? v + "@gmail.com" : v;
};
function emailInput(el) {
  if (!el || el.dataset.em) return;
  el.dataset.em = 1;
  el.maxLength = 50;
  const fix = () => {
    if (!el.readOnly && !el.disabled) el.value = gmailFix(el.value);
  };
  el.addEventListener("input", () => {
    el.value = el.value.replace(/\s/g, "");
  });
  el.addEventListener("blur", fix);
  el.addEventListener("keydown", (e) => {
    if (e.key == "Enter") fix();
  });
}

// Refundable security deposit note for a booking row (r.dep, r.dep_st, r.dep_kept come from api.php). Collected at check-in, returned at check-out.
function depNote(r) {
  if (!(+r.dep > 0) || r.status == "Pending") return "";
  const money = (n) => "₱" + Number(n).toLocaleString("en-PH");
  if (["Cancelled", "No-show"].includes(r.status)) return r.dep_st == "Held" ? `<br><small>Security deposit ${money(r.dep)} received. The hotel will return it the way you paid it.</small>` : "";
  if (r.dep_st == "Held") return `<br><small>Security deposit ${money(r.dep)} received. Returned at check-out.</small>`;
  if (r.dep_st == "None" && r.status == "Completed") return "";
  if (r.dep_st == "None") return +r.dep_wait ? `<br><small>Security deposit ${money(r.dep)}: your online payment is being checked.</small>` : `<br><small>Refundable security deposit ${money(r.dep)} (not part of the total): <a href="deposit.html?id=${encodeURIComponent(r.id)}">pay it online</a> or at check-in.</small>`;
  return `<br><small>Security deposit: ${money(r.dep - r.dep_kept)} returned${+r.dep_kept > 0 ? ", " + money(r.dep_kept) + " kept for damage" : ""}.</small>`;
}

// First / middle / last name of a signed-in guest. Older accounts only have one full name, so it is split here.
function nameParts(u) {
  if (u.first_name || u.last_name) return { first: u.first_name || "", middle: u.middle_name || "", last: u.last_name || "" };
  const t = String(u.name || "").trim().split(/\s+/);
  return { first: t[0] || "", middle: t.length > 2 ? t.slice(1, -1).join(" ") : "", last: t.length > 1 ? t[t.length - 1] : "" };
}
