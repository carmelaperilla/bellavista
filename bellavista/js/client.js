// Client side: landing page and booking form (rooms + Event Hall)
const TC = [
  "<b>Booking & Downpayment:</b> A downpayment is required to secure any reservation. The remaining room balance is paid in full at check-in at the front desk, and check-in is completed once it is settled. Room-service charges are paid before check-out.",
  "<b>Payment window:</b> Online reservations must pay the downpayment within 24 hours or they are automatically cancelled.",
  "<b>Cancellation:</b> Cancellations made less than 3 days before check-in are strictly non-refundable.",
  "<b>Event Hall:</b> The hall rate is ₱15,000 per night (check-in 2:00 PM, check-out 12:00 NN). Up to 30 guests are included; each extra guest is ₱500, up to a maximum of 40 guests.",
  "<b>Room service:</b> Available to checked-in guests. Food orders are charged to your room. Room-service charges must be paid before check-out. Pay online from Room Service or My bookings, or settle at the front desk.",
  "<b>Security deposit:</b> A refundable security deposit (₱1,000 per room, ₱5,000 for the Event Hall) can be paid online once your booking is confirmed, or at the front desk at check-in. It is not part of your total. It is returned at check-out, less any damage, loss or smoking fine.",
  "<b>Damage:</b> Guests are liable and billed for damage or loss to hotel property, furniture or fixtures.",
  "<b>No Smoking:</b> Smoking is prohibited inside all guest rooms. Violations incur a ₱2,000 fine.",
  "<b>Quiet Hours:</b> Keep noise to a minimum after 10:00 PM around accommodation areas.",
  "<b>Schedule:</b> Check-in 2:00 PM · Check-out 12:00 NN · Open Monday to Sunday.",
];
$("pol").innerHTML = $("tcb").innerHTML = "<ol>" + TC.map((t) => "<li>" + t + "</li>").join("") + "</ol>";

// Room types (the Event Hall is added only to the main dropdown: extra rooms are always real rooms)
let ROOM_OPTS = "";
function buildRoomOpts() {
  ROOM_OPTS =
    `<optgroup label="Standard (${f(rateOf("Amethyst"))})">` +
    UNITS.slice(0, 3).map((u) => `<option value="${u}">${u} (${ROOM_CODE[u]})</option>`).join("") +
    `</optgroup><optgroup label="Family (${f(rateOf("Diamond"))})">` +
    UNITS.slice(3, 6).map((u) => `<option value="${u}">${u} (${ROOM_CODE[u]})</option>`).join("") +
    "</optgroup>";
}
buildRoomOpts();
$("un").innerHTML = ROOM_OPTS + '<option value="Event Hall">Event Hall (events &amp; meetings)</option>';
$("hun").innerHTML = $("un").innerHTML;
document.addEventListener("ratesloaded", () => {
  buildRoomOpts();
  const keep = [$("un").value, $("hun").value];
  $("un").innerHTML = ROOM_OPTS + '<option value="Event Hall">Event Hall (events &amp; meetings)</option>';
  $("hun").innerHTML = $("un").innerHTML;
  $("un").value = keep[0];
  $("hun").value = keep[1];
  document.querySelectorAll("#more select[data-k=unit]").forEach((sel) => {
    const v = sel.value;
    sel.innerHTML = ROOM_OPTS;
    sel.value = v;
  });
  try {
    upd();   // refresh the price summary with the real rates
  } catch (_) {
    /* the booking form is not ready yet: nothing to refresh */
  }
});
$("ci").min = $("hci").min = today();

let DP = 50,
  SL = [],
  CAP = {}; // how many numbered rooms each room type has
const dpAmt = (t) => Math.round((t * DP) / 100);
// How many rooms of this type are still free for the dates
const left = (u, a, b) => (CAP[u] ?? 1) - SL.filter((r) => r.unit == u && a < r.co && b > r.ci).length;

const isHall = () => $("un").value == "Event Hall";
const evRoom = () => document.querySelector("input[name=evroom]:checked").value == "1"; // "add a room to my event?"

// ---------- Event Hall options (type, start time, extra hours) ----------
function drawStart() {
  const H = CFG.hall || { hours: 14, max_ext: 0, first: 8, last_end: 22 },
    keep = $("evs").value,
    latest = H.last_end - H.hours - +$("eve").value;
  let h = "";
  for (let t = H.first; t <= latest; t++) h += `<option value="${pad(t)}:00">${fmtHour(t)}</option>`;
  $("evs").innerHTML = h;
  if (keep && keep <= pad(latest) + ":00") $("evs").value = keep;
}
function initEvent() {
  const H = CFG.hall || { hours: 14, max_ext: 0 };
  $("evt").innerHTML =
    '<option value="">Choose the type of event…</option>' +
    (CFG.event_types || []).map((t) => `<option>${esc(t)}</option>`).join("");
  let o = `<option value="0">Not needed</option>`;
  for (let k = 1; k <= H.max_ext; k++)
    o += `<option value="${k}">+${k} extra hour${k > 1 ? "s" : ""} (${H.hours + k} hours) · +${f(k * (CFG.ext_rate || 0))}</option>`;
  $("eve").innerHTML = o;
  drawStart();
  // Flat day rate: the start time and extra hours are fixed, so those two pickers are hidden
  $("evs").closest("label").hidden = true;
  $("eve").closest("label").hidden = true;
}

// ---------- Extra rooms: book several rooms in ONE booking ----------
let EX = []; // extra rooms: [{ unit: "Diamond", px: 4 }, ...]
function drawMore() {
  $("more").innerHTML = EX.map(
    (x, i) =>
      `<div class="extra-room"><label>Room ${i + (isHall() ? 1 : 2)}<select data-i="${i}" data-k="unit">${ROOM_OPTS}</select></label><label>Guests<input type="number" min="1" data-i="${i}" data-k="px" value="${x.px}"></label><button type="button" class="btn s r" data-del="${i}" aria-label="Remove room">✕</button></div>`,
  ).join("");
  $("more").querySelectorAll("select").forEach((el, i) => (el.value = EX[i].unit));
  $("addroom").style.display = plan().length >= 10 ? "none" : "";
}
$("addroom").onclick = () => {
  if (plan().length >= 7) return;
  EX.push({ unit: isHall() || !UNITS.includes($("un").value) ? "Amethyst" : $("un").value, px: 2 });
  drawMore();
  upd();
};
$("more").oninput = (e) => {
  const t = e.target;
  if (t.dataset.i === undefined) return;
  EX[+t.dataset.i][t.dataset.k] = t.dataset.k == "px" ? +t.value : t.value;
  upd();
};
$("more").onclick = (e) => {
  const b = e.target.closest("[data-del]");
  if (!b) return;
  EX.splice(+b.dataset.del, 1);
  if (isHall() && !EX.length) document.querySelector("input[name=evroom][value='0']").checked = true; // removed the last room = "No room"
  modeUpd();
  drawMore();
  upd();
};

// ---------- Switching between "room" and "Event Hall" ----------
let wasHall = false;
function modeUpd() {
  const hall = isHall();
  syncDates();
  if (hall != wasHall) {
    // sensible guest count when switching
    if (hall && +$("px").value < 10) $("px").value = 30;
    if (!hall && +$("px").value > 5) $("px").value = 2;
    if (hall) document.querySelector(`input[name=evroom][value='${EX.length ? 1 : 0}']`).checked = true;
    wasHall = hall;
  }
  $("evbox").hidden = !hall;
  $("cowrap").hidden = false; // the Event Hall is booked per night, so it has a check-out date like a room
  $("cilabel").textContent = "Check-in (2:00 PM)";
  $("xrooms").hidden = hall && !evRoom();
  $("rcowrap").hidden = !(hall && evRoom());
  drawMore();
}
document.querySelectorAll("input[name=evroom]").forEach(
  (r) =>
    (r.onchange = () => {
      if (evRoom() && !EX.length) EX.push({ unit: "Amethyst", px: 2 });
      if (!evRoom()) EX = [];
      modeUpd();
      upd();
    }),
);
$("un").oninput = () => {
  modeUpd();
  upd();
};
$("eve").oninput = () => {
  drawStart();
  upd();
};

// Keep check-out after check-in (and fill it in, so guests only pick one date for a 1-night stay)
function syncDates() {
  const a = $("ci").value;
  if (!a) return;
  const min = addDays(a, 1);
  $("co").min = $("rco").min = min;
  if (!$("co").value || $("co").value < min) $("co").value = min;
  if (!$("rco").value || $("rco").value < min) $("rco").value = min;
}

// ---------- The rooms of this booking, each with its own dates ----------
function plan() {
  const a = $("ci").value,
    list = [];
  if (isHall()) {
    list.push({
      unit: "Event Hall",
      px: +$("px").value,
      in: a,
      out: $("co").value,
      event_type: $("evt").value,
      event_start: $("evs").value,
      ext: +$("eve").value,
    });
    if (evRoom()) EX.forEach((x) => list.push({ unit: x.unit, px: x.px, in: a, out: $("rco").value }));
  } else {
    list.push({ unit: $("un").value, px: +$("px").value, in: a, out: $("co").value });
    EX.forEach((x) => list.push({ unit: x.unit, px: x.px, in: a, out: $("co").value }));
  }
  return list;
}

// ---------- Checks (the server checks everything again) ----------
function check() {
  const a = $("ci").value,
    hall = isHall(),
    er = [],
    items = [],
    want = {};
  if (!a) return { er: ["Please choose your check-in and check-out dates."] };
  if (a < today()) er.push("Check-in cannot be in the past.");
  plan().forEach((x) => {
    let n = 1;
    if (x.unit == "Event Hall") {
      if (!x.event_type) er.push("Please choose what kind of event you are planning.");
    }
    if (!x.out || x.out <= x.in)
      er.push(hall && x.unit != "Event Hall" ? "Choose a room check-out date after the event date." : "Check-out (12:00 NN) must be after check-in (2:00 PM). Minimum stay is 1 night.");
    else n = nights(x.in, x.out);
    const p = price(x.unit, n, x.px, x.ext || 0);
    if (!x.px || x.px < 1) er.push(`Enter the number of guests for ${uName(x.unit)}.`);
    else if (x.px > p.max) er.push(`${uName(x.unit)} allows a maximum of ${p.max} guests.`);
    const k = x.unit + "|" + x.in + "|" + x.out;
    want[k] = (want[k] || 0) + 1;
    items.push({ ...x, n, p });
  });
  Object.keys(want).forEach((k) => {
    const [u, i, o] = k.split("|");
    if (i >= o) return;
    const l = left(u, i, o);
    if (want[k] > Math.max(l, 0))
      er.push(
        l <= 0
          ? `${u} is fully booked for those dates. Same-day turnover is allowed (out 12 NN, in 2 PM).`
          : `Only ${l} ${u} room(s) left for those dates.`,
      );
  });
  return { er: [...new Set(er)], items };
}

// ---------- Price summary ----------
function line(x) {
  if (x.unit == "Event Hall") {
    const parts = [f(rateOf("Event Hall")) + " hall × " + x.n + " night(s)"];
    if (x.p.extra) parts.push(f(x.p.extra) + " extra guests");
    if (x.p.ext) parts.push(f(x.p.ext) + ` for ${x.ext} extra hour${x.ext > 1 ? "s" : ""}`);
    const s = hour(x.event_start);
    return `<b>Event Hall</b> · ${esc(x.event_type)} · ${x.n} night(s) · ${x.in} → ${x.out} · ${x.px} guests<br><small>${parts.join(" + ")} = <b>${f(x.p.total)}</b></small>`;
  }
  return `<b>${uName(x.unit)}</b> · ${x.px} guest(s) · ${x.n} night(s) · ${x.in} → ${x.out}<br><small>${f(x.p.total - x.p.extra)} room${x.p.extra ? ` + ${f(x.p.extra)} extra-person fee` : ""} = <b>${f(x.p.total)}</b></small>`;
}
function upd() {
  $("uimg").src = IMG[$("un").value];
  if (isHall()) {
    const s = hour($("evs").value || "0");
    $("evnote").textContent = "₱15,000 per night, 30 guests included, ₱500 per extra guest, up to 40 guests in total.";
  }
  const r = check();
  if (!r.items || r.er.length) {
    $("sum").innerHTML = r.er.join("<br>") || "Select your dates.";
    return;
  }
  const total = r.items.reduce((t, x) => t + x.p.total, 0),
    down = r.items.reduce((t, x) => t + dpAmt(x.p.total), 0),
    deposit = r.items.reduce((t, x) => t + (x.unit == "Event Hall" ? (CFG.deposit?.hall ?? 5000) : (CFG.deposit?.room ?? 1000)), 0);
  $("sum").innerHTML =
    r.items.map(line).join("<hr>") +
    `<div class="sum-total"><b>Total ${f(total)}</b><br>Downpayment (${DP}%) to confirm: <b>${f(down)}</b> · Remaining room balance (pay at check-in): ${f(total - down)}<br>` +
    `<small>Plus a refundable security deposit of <b>${f(deposit)}</b>, payable online after confirmation or at check-in, and returned at check-out (not part of the total).</small></div>`;
}
["ci", "co", "rco", "px", "evt", "evs"].forEach(
  (i) =>
    ($(i).oninput = () => {
      if (i == "ci") syncDates();
      upd();
    }),
);

async function load() {
  const [s] = await Promise.all([api("slots"), cfgReady]);
  SL = s.slots || [];
  CAP = s.cap || {};
  DP = CFG.dp || 50;
  if (!$("evt").options.length) initEvent();
  modeUpd();
  upd();
}

// ---------- Hero search bar ----------
function heroMode() {
  const hall = $("hun").value == "Event Hall";
  $("hcowrap").hidden = false;
  $("hcil").textContent = "Check In";
}
$("hun").oninput = heroMode;
$("hci").oninput = () => {
  if (!$("hci").value) return;
  const min = addDays($("hci").value, 1);
  $("hco").min = min;
  if (!$("hco").value || $("hco").value < min) $("hco").value = min;
};
$("go").onclick = () => {
  $("un").value = $("hun").value;
  $("ci").value = $("hci").value;
  $("co").value = $("hco").value;
  $("px").value = $("hpx").value;
  modeUpd();
  syncDates();
  upd();
  showBook();
};

// ---------- Book ----------
// The booking form is a pop-up card, not part of the main page: it opens when the guest presses "Book this room", "Book now" or starts booking from the Smart Booking Assistant
function showBook() {
  const b = $("book");
  b.hidden = false;
  b.scrollTop = 0;
  document.body.style.overflow = "hidden";
}
function hideBook() {
  $("book").hidden = true;
  document.body.style.overflow = "";
}
$("bkclose").onclick = hideBook;
$("book").addEventListener("click", (e) => {
  if (e.target === $("book") || e.target.closest('a[href="#assistant"]')) hideBook();   // click outside the card, or the link to the Smart Booking Assistant
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("book").hidden && !document.querySelector(".modal.on")) hideBook();
});
document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href$="#book"]');
  if (!a) return;
  e.preventDefault();
  showBook();
});
if (location.hash === "#book") setTimeout(showBook, 0);
window.addEventListener("hashchange", () => location.hash === "#book" && showBook());
$("bk").onclick = () => {
  if (!USER) {
    openAuth(false);
    $("bm").innerHTML = '<div class="msg err">Please log in or sign up to book. It only takes a minute.</div>';
    return;
  }
  const r = check();
  if (!/\S+@\S+/.test($("em").value) || !phoneOk(phoneFmt($("ph").value)))
    r.er.unshift("Please enter your 11-digit mobile number (numbers only, e.g. 09171234567) so we can reach you.");
  if (r.er.length) {
    $("bm").innerHTML = '<div class="msg err">' + r.er.join("<br>") + "</div>";
    $("bm").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  $("bm").innerHTML = "";
  $("agree").checked = false;
  $("tm").innerHTML = "";
  $("tc").classList.add("on");
};
$("no").onclick = () => $("tc").classList.remove("on");
$("yes").onclick = async () => {
  if (!$("agree").checked) {
    $("tm").innerHTML = '<div class="msg err">You must accept the Terms & Conditions.</div>';
    return;
  }
  $("yes").disabled = true;
  const j = await api("book", {
    name: $("nm").value.trim(),
    email: $("em").value.trim(),
    phone: $("ph").value.trim(),
    rooms: plan(),
    in: $("ci").value,
    out: $("co").value,
  });
  $("yes").disabled = false;
  $("tc").classList.remove("on");
  if (j.error) {
    $("bm").innerHTML = '<div class="msg err">' + esc(j.error) + "</div>";
    load();
    return;
  }
  location.href = "payment.html?id=" + j.ids.join(",");
};

// ---------- Logged-in state: fill details, hide the "log in first" box ----------
phoneInput($("ph"));
window.onAuth = () => {
  [
    ["nm", "name"],
    ["em", "email"],
    ["ph", "phone"],
  ].forEach(([i, k]) => {
    $(i).value = USER ? (k == "phone" ? phoneFmt(USER[k]) : USER[k] || "") : "";
    $(i).readOnly = !USER || (k == "phone" ? !!USER.phone : true); // guests without a phone on file can type it here once
  });
  $("bkgate").hidden = !!USER;
  $("bk").textContent = USER ? "Review Terms & Book" : "Log in to book";
};
authReady.then(onAuth);
const bookingReady = load();   // assistant.js waits for this before putting a saved draft back
document.querySelectorAll("[data-unit]").forEach(
  (b) =>
    (b.onclick = () => {
      $("un").value = b.dataset.unit;
      $("un").dispatchEvent(new Event("input"));
      showBook();
    }),
);
