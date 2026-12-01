// My Bookings page
async function show() {
  await Promise.all([authReady, cfgReady]);
  const A = $("pc");
  if (!USER) {
    A.innerHTML = '<div class="msg err">Please log in to see your bookings.</div>';
    openAuth(false);
    return;
  }
  const j = await api("mybookings");
  const all = j.rows || [];
  ALL = all;
  RC = j.receipts || [];
  // Rooms booked together share one booking_id (older bookings: the same created_at time) -> pay them in one go
  const together = (r) => all.filter((x) => (r.booking_id ? x.booking_id == r.booking_id : !x.booking_id && x.created_at == r.created_at));
  const payIds = (r) =>
    together(r)
      .filter((x) => x.status == "Pending")
      .map((x) => x.id)
      .join(",");
  // Security deposit: every room of a booking that still owes one is paid together, in a single payment
  const depIds = (r) =>
    together(r)
      .filter((x) => ["Approved", "Checked-in"].includes(x.status) && +x.dep > 0 && x.dep_st == "None" && !+x.dep_wait)
      .map((x) => x.id);
  // Reminder: the room balance is paid at check-in, so a checked-in guest normally only owes room service, which must be paid before check-out
  const owing = all
    .filter((r) => r.status == "Checked-in" && r.unit != "Event Hall")
    .map((r) => ({ r, owes: Math.round((+r.total + (+r.rs || 0) - +r.paid) * 100) / 100 }))
    .filter((x) => x.owes > 0);
  const banner = owing
    .map(
      ({ r, owes }) =>
        `<div class="msg err co-due" role="alert"><b>Please pay your room-service balance before check-out.</b><br>${esc(uName(r.unit))}${r.room_no ? " · " + esc(place(r)) : ""} · <b>${f(owes)}</b> still due${+r.rs ? ` (includes room service ${f(r.rs)})` : ""}. Check-out is ${r.co == today() ? "<b>today</b>" : "on " + esc(r.co)} at 12:00 NN, and the front desk can only check you out once your room service is paid.<p><a class="btn s" href="payment.html?id=${esc(r.id)}">Pay ${f(owes)} now</a></p></div>`,
    )
    .join("");
  A.innerHTML =
    banner +
    all
      .map(
        (r) =>
          `<div class="card" style="margin-bottom:12px;display:flex;gap:14px;flex-wrap:wrap"><img src="${IMG[r.unit]}" alt="" style="width:150px;height:105px;object-fit:cover;border-radius:10px"><div><b>${r.id}</b> <span class="tag ${r.status}">${r.status == "Approved" ? "Confirmed" : r.status}</span>${r.rf != "None" ? " · " + r.rf : ""}${together(r).length > 1 ? ` · <small>1 of ${together(r).length} rooms in this booking</small>` : ""}<br>${r.unit}${r.room_no ? " · <b>" + place(r) + "</b>" : ""} · ${stay(r)}<br>Total ${f(r.total)} · Paid ${f(r.paid)}${depNote(r)}${["Pending", "Approved", "Checked-in"].includes(r.status) ? ` · Balance ${f(+r.total + (+r.rs || 0) - r.paid)}${+r.rs ? ` <small>(incl. room service ${f(r.rs)})</small>` : ""}` : ""}${rcpts(r)}<p>${r.status == "Pending" ? `<a class="btn s" href="payment.html?id=${payIds(r)}">Pay downpayment</a> ` : ""}${r.status == "Checked-in" && r.unit != "Event Hall" && +r.total + (+r.rs || 0) - r.paid > 0 ? `<a class="btn s" href="payment.html?id=${r.id}">Pay balance online</a> ` : ""}<a class="btn s" href="payment.html?id=${together(
            r,
          )
            .map((x) => x.id)
            .join(
              ",",
            )}">Details</a>${r.status == "Checked-in" && r.unit != "Event Hall" ? ` <a class="btn s" href="roomservice.html?id=${r.id}">Room service</a>` : ""}${depIds(r).length ? ` <a class="btn s" href="deposit.html?id=${depIds(r).join(",")}">${depIds(r).length > 1 ? `Pay deposit (${depIds(r).length} rooms)` : "Pay deposit"}</a>` : ""}${["Checked-in", "Completed"].includes(r.status) ? ` <a class="btn s" href="index.html#reviews">Leave a review</a>` : ""}${["Pending", "Approved"].includes(r.status) ? ` <button class="btn s" onclick="reschedR('${r.id}')">Request date change</button>` : ""}${["Pending", "Approved"].includes(r.status) ? ` <button class="btn s" onclick="cancelR('${r.id}','${r.ci}')">Cancel</button>` : ""}</p>${dcNote(r)}</div></div>`,
      )
      .join("") || '<p>No bookings yet. <a href="index.html#book">Book a stay</a></p>';
}
let ALL = [];
let RC = [];
// One receipt per payment (downpayment, balance, refund), made automatically by the server
const KIND = { downpayment: "Downpayment", balance: "Balance", refund: "Refund" };
function rcpts(r) {
  const mine = RC.filter((x) => x.rid == r.id);
  if (!mine.length) return "";
  return `<div class="rc-list"><small>Receipts</small>${mine
    .map((x) => `<a class="rc-chip" href="receipt.php?id=${x.id}" target="_blank" rel="noopener">${esc(x.no)} · ${esc(KIND[x.kind] || x.kind)} ${f(Math.abs(x.amount))}</a>`)
    .join("")}</div>`;
}
// Make the whole date box open the calendar (a click on the box, not only on the tiny icon)
function pickOnClick(...ids) {
  ids.forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("click", () => {
      try {
        el.showPicker && el.showPicker();
      } catch (e) {
        /* picker already open or not supported: the browser's own behaviour stays */
      }
    });
  });
}
// Change the dates of a booking (allowed until 3 days before check-in; the server re-checks everything)
function dcNote(r) {
  // r.dc = "status|new_in|new_out|decided_at|note" of the guest's latest date-change request
  if (!r.dc || !["Pending", "Approved"].includes(r.status)) return "";
  const p = r.dc.split("|");
  const [st, ni, no, at] = p;
  const note = p.slice(4).join("|");
  const when = "<b>" + esc(ni) + (no ? " → " + esc(no) : "") + "</b>";
  const box = (kind, msg) => `<div class="msg ${kind}" style="margin:6px 0 0;padding:8px 12px;font-size:.9em">${msg}</div>`;
  if (st === "pending") return box("info", `Date change to ${when} is waiting for the front desk.`);
  if (st === "rejected") return box("err", `Date change to ${when} was not approved.${note ? " " + esc(note) : ""}`);
  if (st === "approved" && at && Date.now() - new Date(at.replace(" ", "T")).getTime() < 3 * 864e5) return box("ok", `Your dates were changed to ${when}.`);
  return "";
}
function reschedR(id) {
  const r = ALL.find((x) => x.id == id);
  if (!r) return;
  const hall = false; // the Event Hall is booked per night like a room, so it has a check-out date too
  let m = $("rsm");
  if (!m) {
    m = document.createElement("div");
    m.className = "modal";
    m.id = "rsm";
    document.body.appendChild(m);
  }
  const close = () => m.classList.remove("on");
  m.onclick = (e) => e.target === m && close();
  const early = nights(today(), r.ci) >= 3;
  const what = hall ? "" : " → " + esc(r.co);
  // Too late to change online: say why, instead of hiding the button
  if (!early) {
    m.innerHTML = `<div class="card auth-card rs-card"><div class="auth-head"><h3>Request a date change</h3></div>
      <div class="auth-body"><p class="note"><b>${esc(r.id)}</b> · ${esc(uName(r.unit))} · ${esc(r.ci)}${what}</p>
      <div class="msg err" style="margin-top:12px">Dates can only be changed online up to 3 days before check-in. Please call the front desk and we will help you.</div></div>
      <div class="auth-foot"><div class="auth-btns"><button class="btn" id="rs_x">OK</button></div></div></div>`;
    m.classList.add("on");
    $("rs_x").onclick = close;
    return;
  }
  m.innerHTML = `<div class="card auth-card rs-card" role="dialog" aria-modal="true" aria-labelledby="rs_t">
    <div class="auth-head"><h3 id="rs_t">Request a date change</h3></div>
    <div class="auth-body">
      <p class="note"><b>${esc(r.id)}</b> · ${esc(uName(r.unit))} · now ${esc(r.ci)}${what}</p>
      <label>${hall ? "New event date" : "New check-in"} <span class="req">*</span><input type="date" id="rs_in" min="${addDays(today(), 1)}" value="${esc(r.ci)}"></label>
      ${hall ? "" : `<label>New check-out <span class="req">*</span><input type="date" id="rs_out" min="${addDays(today(), 2)}" value="${esc(r.co)}"></label>`}
      <label>Guests <span class="req">*</span><input type="number" id="rs_px" min="1" value="${esc(r.pax)}"></label>
      <div id="rs_q" aria-live="polite" style="margin-top:12px"></div>
      <p class="pf-hint">You can send a date-change request until 3 days before check-in. The front desk will approve or reject it. The price is recalculated at today's rates; what you already paid stays on the booking.</p>
    </div>
    <div class="auth-foot"><div class="auth-btns"><button class="btn o" id="rs_x" type="button">Close</button><button class="btn" id="rs_go" type="button">Send request</button></div></div></div>`;
  m.classList.add("on");
  pickOnClick("rs_in", "rs_out");
  const body = (dry) => ({ id, in: $("rs_in").value, out: hall ? "" : $("rs_out").value, px: Number($("rs_px").value), dry_run: dry });
  $("rs_x").onclick = close;
  // Keep check-out after check-in, then show the new price automatically
  let timer, seq = 0;
  const preview = async () => {
    const my = ++seq;
    $("rs_q").innerHTML = '<div class="msg info">Checking availability and price…</div>';
    const q = await api("reschedule", body(true));
    if (my !== seq) return;
    $("rs_q").innerHTML = q.error
      ? `<div class="msg err">${esc(q.error)}</div>`
      : `<div class="msg info">${q.nights ? q.nights + " night" + (q.nights > 1 ? "s" : "") + " · " : ""}New total <b>${f(q.new_total)}</b> (${q.diff >= 0 ? "+" : "−"}${f(Math.abs(q.diff))}) · paid ${f(q.paid)} · balance <b>${f(q.balance)}</b></div>`;
    $("rs_go").disabled = !!q.error;
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(preview, 400);
  };
  $("rs_in").onchange = () => {
    if (!hall && $("rs_out").value <= $("rs_in").value) $("rs_out").value = addDays($("rs_in").value, 1);
    if (!hall) $("rs_out").min = addDays($("rs_in").value, 1);
    later();
  };
  if (!hall) $("rs_out").onchange = later;
  $("rs_px").oninput = later;
  $("rs_go").disabled = true; // nothing to save until something is changed
  $("rs_go").onclick = async () => {
    $("rs_go").disabled = true;
    const q = await api("reschedule", body(false));
    if (q.error) {
      $("rs_q").innerHTML = `<div class="msg err">${esc(q.error)}</div>`;
      $("rs_go").disabled = false;
      return;
    }
    close();
    toast("Request sent. The front desk will confirm your new dates.");
    show();
  };
}
async function cancelR(id, ci) {
  const r = ALL.find((x) => x.id == id) || {};
  const policy = cancelPolicy(ci, r.paid);
  const ok = await confirmCard({
    title: "Cancel this booking?",
    message: `Are you sure you want to cancel <b>${esc(r.unit ? uName(r.unit) : id)}</b>${r.ci ? " · " + esc(r.ci) + (r.co ? " → " + esc(r.co) : "") : ""}? This cannot be undone.`,
    note: policy.text,
    noteKind: policy.kind,
    yes: "Yes, cancel booking",
    no: "Keep booking",
  });
  if (!ok) return;
  const j = await api("ccancel", { id });
  if (j.error) toast(j.error, "err");
  else toast("Booking cancelled.", "info");
  show();
}
window.onAuth = () => (USER ? show() : (location.href = "index.html"));
show();
// Refresh by itself every 15 seconds so a staff decision (approved / rejected) appears without reloading the page
setInterval(async () => {
  const dlg = $("rsm");
  if (!USER || document.hidden || (dlg && dlg.classList.contains("on"))) return;
  const before = Object.fromEntries(ALL.map((r) => [r.id, (r.dc || "").split("|")[0]]));
  try {
    await show();
  } catch (e) {
    return;
  }
  ALL.forEach((r) => {
    const now = (r.dc || "").split("|")[0];
    if (before[r.id] === "pending" && now === "approved") toast("Your date change for " + r.id + " was approved.");
    if (before[r.id] === "pending" && now === "rejected") toast("Your date change for " + r.id + " was not approved.", "err");
  });
}, 15000);
