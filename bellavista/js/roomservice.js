// Room service page: order food or send a one-click request (cleaning, towels ...) for the room you are staying in
const P = $("pc"),
  wantId = new URLSearchParams(location.search).get("id"),
  LABEL = { New: "Received", "In progress": "In progress", Done: "Done", Cancelled: "Cancelled" },
  tagCls = (s) => s.replace(" ", "-");
let ROWS = [], // my bookings that are checked in (non-hall)
  MENU = [],
  REQ = [], // my requests
  cart = {}, // { menuItemId: qty }
  cur = null, // reservation id we are ordering for
  tab = null; // "food" when the menu is open

const when = (t) =>
  new Date(t.replace(" ", "T")).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const KIND = (k) => (CFG.rs_kinds || {})[k] || { label: k, desc: "" };
const isOpen = (k) =>
  REQ.some((q) => q.reservation_id == cur && q.kind == k && ["New", "In progress"].includes(q.status));

async function load() {
  await Promise.all([authReady, cfgReady]);
  if (!USER) {
    P.innerHTML = '<div class="msg err">Please log in to use room service.</div>';
    openAuth(false);
    return;
  }
  const [b, m, q] = await Promise.all([api("mybookings"), api("rs_menu"), api("rs_mine")]);
  const all = b.rows || [];
  ROWS = all.filter((r) => r.status == "Checked-in" && r.unit != "Event Hall");
  MENU = m.rows || [];
  REQ = q.rows || [];
  if (!ROWS.length) {
    const soon = all.some((r) => ["Pending", "Approved"].includes(r.status) && r.unit != "Event Hall");
    P.innerHTML = `<div class="card"><h3>${soon ? "Room service opens when you check in" : "You need a booking first"}</h3><p>${
      soon
        ? "As soon as the front desk checks you in (from 2:00 PM on your arrival day), you can order food and request services here."
        : "Room service is for guests staying with us. Book a room to get started."
    }</p><a class="btn" href="${soon ? "account.html" : "index.html#book"}">${soon ? "My bookings" : "Book a room"}</a></div><h3 style="margin-top:22px">Your requests</h3><div id="rs-list"></div>`;
    drawList();
    return;
  }
  if (!ROWS.some((r) => r.id == cur)) cur = ROWS.some((r) => r.id == wantId) ? wantId : ROWS[0].id;
  P.innerHTML = `<div id="rs-room"></div>
    <div class="card"><h3>What do you need?</h3><div id="rs-tiles" class="rs-tiles"></div>
      <label>Note<input id="rs-note" maxlength="200"></label></div>
    <div id="rs-menu"></div>
    <h3 style="margin-top:22px">Your requests</h3><div id="rs-list"></div>`;
  drawRoom();
  drawTiles();
  drawMenu();
  drawList();
}

// ---------- which room ----------
function drawRoom() {
  const r = ROWS.find((x) => x.id == cur);
  $("rs-room").innerHTML =
    ROWS.length > 1
      ? `<div class="card"><label>Room<select id="rs-sel">${ROWS.map((x) => `<option value="${x.id}" ${x.id == cur ? "selected" : ""}>${esc(place(x))} · ${uName(x.unit)} (${x.id})</option>`).join("")}</select></label></div>`
      : `<div class="msg ok">Ordering for <b>${esc(place(r))}</b> · ${uName(r.unit)}</div>`;
  if ($("rs-sel"))
    $("rs-sel").onchange = () => {
      cur = $("rs-sel").value;
      drawTiles();
      drawList();
    };
}

// ---------- the choices ----------
function drawTiles() {
  $("rs-tiles").innerHTML = Object.entries(CFG.rs_kinds || {})
    .map(([k, v]) => {
      const busy = k != "food" && isOpen(k);
      return `<button type="button" class="rs-tile ${tab == k ? "on" : ""}" data-k="${k}" ${busy ? "disabled" : ""}><b>${v.label}</b><small>${busy ? "Requested ✓ our team is on it" : v.desc}</small></button>`;
    })
    .join("");
  $("rs-tiles").onclick = (e) => {
    const b = e.target.closest(".rs-tile");
    if (!b || b.disabled) return;
    if (b.dataset.k == "food") {
      tab = tab == "food" ? null : "food";
      drawTiles();
      drawMenu();
      if (tab) $("rs-menu").scrollIntoView({ behavior: "smooth", block: "start" });
    } else sendQuick(b.dataset.k);
  };
}

// One click: cleaning, towels, toiletries, pillows, maintenance
async function sendQuick(k) {
  const j = await api("rs_request", { reservation: cur, kind: k, note: $("rs-note").value });
  if (j.error) return toast(j.error, "err");
  $("rs-note").value = "";
  toast(`${KIND(k).label} requested. Our team is on it.`);
  await refresh();
}

// ---------- food menu ----------
const cartTotal = () => MENU.reduce((t, m) => t + (cart[m.id] || 0) * m.price, 0),
  cartCount = () => Object.values(cart).reduce((t, n) => t + n, 0);
// The small "?" next to a dish: ingredients + allergens (hover on a computer, tap or keyboard focus on a phone)
function infoTip(m) {
  const ing = (m.ingredients || "").trim(),
    alg = (m.allergens || "").trim();
  if (!ing && !alg) return "";
  return `<span class="ing"><button type="button" class="ing-btn" aria-label="Ingredients and allergens of ${esc(m.name)}" aria-describedby="ing${m.id}">?</button><span class="ing-tip" role="tooltip" id="ing${m.id}"><b>Ingredients</b>${ing ? esc(ing) : "Not listed. Please ask the front desk."}${alg ? `<b class="al">Allergens</b>${esc(alg)}` : ""}</span></span>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".ing-btn");
  document.querySelectorAll(".ing.open").forEach((x) => x !== (b && b.parentNode) && x.classList.remove("open"));
  if (b) b.parentNode.classList.toggle("open");
});
document.addEventListener("keydown", (e) => e.key == "Escape" && document.querySelectorAll(".ing.open").forEach((x) => x.classList.remove("open")));
function drawMenu() {
  const box = $("rs-menu");
  if (tab != "food") {
    box.innerHTML = "";
    return;
  }
  if (!MENU.length) {
    box.innerHTML = '<div class="msg err">The menu is not available right now. You can still send the other requests above.</div>';
    return;
  }
  const cats = [...new Set(MENU.map((m) => m.category))];
  box.innerHTML = `<div class="card menu"><h3>Menu</h3>${cats
    .map(
      (c) =>
        `<h4>${esc(c)}</h4>${MENU.filter((m) => m.category == c)
          .map(
            (m) =>
              `<div class="menu-row"><div><b>${esc(m.name)}</b>${infoTip(m)}<br><small>${f(m.price)}</small></div><div class="qty"><button type="button" data-id="${m.id}" data-d="-1" aria-label="Remove one ${esc(m.name)}">−</button><span id="q${m.id}" aria-live="polite">${cart[m.id] || 0}</span><button type="button" data-id="${m.id}" data-d="1" aria-label="Add one ${esc(m.name)}">+</button></div></div>`,
          )
          .join("")}`,
    )
    .join("")}<div class="cart-bar"><span id="cart-sum"></span><button type="button" class="btn" id="cart-go">Place order</button></div><div id="rs-msg"></div></div>`;
  updCart();
  box.onclick = (e) => {
    const b = e.target.closest("[data-d]");
    if (!b) return;
    const id = b.dataset.id;
    cart[id] = Math.max(0, Math.min(20, (cart[id] || 0) + +b.dataset.d));
    $("q" + id).textContent = cart[id];
    updCart();
  };
  $("cart-go").onclick = placeOrder;
}
function updCart() {
  $("cart-sum").innerHTML = cartCount() ? `<b>${cartCount()} item(s) · ${f(cartTotal())}</b>` : "Your order is empty";
  $("cart-go").disabled = !cartCount();
}
async function placeOrder() {
  $("cart-go").disabled = true;
  const items = Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ id: +id, qty }));
  const j = await api("rs_request", { reservation: cur, kind: "food", items, note: $("rs-note").value });
  if (j.error) {
    $("rs-msg").innerHTML = `<div class="msg err">${esc(j.error)}</div>`;
    updCart();
    return;
  }
  cart = {};
  tab = null;
  $("rs-note").value = "";
  toast("Order sent! Please pay the balance online or at the front desk before check-out.");
  drawTiles();
  drawMenu();
  await refresh();
}

// ---------- my requests ----------
async function refresh() {
  // reload the requests AND the bookings: the booking row carries the room-service total and what has been paid,
  // so without this the balance below would still show the old (already paid) amount after a new order
  const [q, b] = await Promise.all([api("rs_mine"), api("mybookings")]);
  if (!q.error) REQ = q.rows;
  if (!b.error && b.rows) ROWS = b.rows.filter((r) => r.status == "Checked-in" && r.unit != "Event Hall");
  drawList();
  if ($("rs-tiles")) drawTiles();
}
function drawList() {
  const box = $("rs-list");
  if (!box) return;
  const mine = ROWS.some((x) => x.id == cur) ? REQ.filter((q) => q.reservation_id == cur) : REQ,   // charges of the room selected
    charged = mine.filter((q) => q.status != "Cancelled").reduce((t, q) => t + +q.total, 0),
    me = ROWS.find((x) => x.id == cur),
    // what is still unpaid = room total + room service - payments (same formula as the server's balance_of())
    owes = me ? Math.round((+me.total + charged - +me.paid) * 100) / 100 : 0;
  box.innerHTML =
    (charged
      ? owes > 0 && me
        ? `<div class="msg warn">Room service charges so far: <b>${f(charged)}</b>. Balance to pay: <b>${f(owes)}</b>. Room service must be paid before check-out. Pay online now, or settle at the front desk.</div><p><a class="btn" href="payment.html?id=${esc(me.id)}">Pay online · ${f(owes)}</a></p>`
        : `<div class="msg ok">Room service charges so far: <b>${f(charged)}</b>. Everything is paid. Thank you!</div>`
      : "") +
    (REQ.map((q) => {
      const k = KIND(q.kind);
      return `<div class="card rq"><div class="rq-top"><b>${k.label}</b><span class="tag ${tagCls(q.status)}">${LABEL[q.status]}</span></div><small>${esc(place(q) || "Room " + q.room_no)} · ${when(q.created_at)}</small>${
        q.items.length ? "<ul>" + q.items.map((i) => `<li>${i.qty} × ${esc(i.name)} <small>${f(i.price * i.qty)}</small></li>`).join("") + "</ul>" : ""
      }${q.note ? `<p class="note">“${esc(q.note)}”</p>` : ""}${+q.total ? `<p><b>${f(q.total)}</b></p>` : ""}${
        q.status == "New" ? `<button type="button" class="btn s r" data-cancel="${q.id}">Cancel request</button>` : ""
      }</div>`;
    }).join("") || '<p class="note">No requests yet.</p>');
  box.onclick = async (e) => {
    const b = e.target.closest("[data-cancel]");
    if (!b) return;
    const ok = await confirmCard({
      title: "Cancel this request?",
      message: "Are you sure you want to cancel this room-service request?",
      yes: "Yes, cancel request",
      no: "Keep request",
    });
    if (!ok) return;
    const j = await api("rs_cancel", { id: +b.dataset.cancel });
    j.error ? toast(j.error, "err") : toast("Request cancelled.", "info");
    refresh();
  };
}

window.onAuth = () => (USER ? load() : (location.href = "index.html"));
load();
setInterval(() => {
  if (!document.hidden && USER && ROWS.length) refresh(); // staff updates show up without reloading
}, 20000);
