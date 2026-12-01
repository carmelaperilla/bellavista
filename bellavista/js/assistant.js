// Smart Booking Assistant (front end). The recommendations are worked out on the server (includes/recommend.php);
// this file only collects the guest's preferences, draws the results, and hands the chosen room to the existing booking form.
// Needs: common.js ($, f, esc, api, IMG, today, addDays, toast, CFG, cfgReady) and client.js (the booking form).
(function () {
  const form = $("sa-form");
  if (!form) return;
  const purpose = () => form.querySelector("input[name=sa-purpose]:checked").value;
  let SHOWN = []; // the "book" payloads of the cards on screen: the buttons point at these, not at text in the page

  $("sa-in").min = today();

  // Event types come from the server settings (the same list the booking form uses)
  cfgReady.then(() => {
    $("sa-evt").innerHTML =
      '<option value="">Choose (optional)</option>' + (CFG.event_types || []).map((t) => `<option>${esc(t)}</option>`).join("");
  });

  // ---------- form behaviour ----------
  const evRoom = () => purpose() === "event" && form.querySelector("input[name=sa-evroom]:checked").value == "1";
  function roomMode() {
    $("sa-evroomfields").hidden = !evRoom();
    if (evRoom()) {
      const a = $("sa-in").value;
      if (a && (!$("sa-rout").value || $("sa-rout").value <= a)) $("sa-rout").value = addDays(a, 1);
      if (a) $("sa-rout").min = addDays(a, 1);
    }
  }
  form.querySelectorAll("input[name=sa-evroom]").forEach((r) => (r.onchange = roomMode));
  function mode() {
    const ev = purpose() === "event";
    $("sa-evroomwrap").hidden = !ev;
    $("sa-pl").textContent = ev ? "Guests attending the event" : "Guests";
    roomMode();
    $("sa-cowrap").hidden = ev;
    $("sa-typewrap").hidden = ev;
    $("sa-evwrap").hidden = !ev;
    $("sa-cil").textContent = ev ? "Event date" : "Check-in (2:00 PM)";
    $("sa-bl").textContent = ev ? "Budget for the event (₱)" : "Budget per night (₱)";
    const px = +$("sa-px").value;
    if (ev && px < 10) $("sa-px").value = 30;
    if (!ev && px > 40) $("sa-px").value = 2;
  }
  form.querySelectorAll("input[name=sa-purpose]").forEach((r) => (r.onchange = mode));
  $("sa-in").oninput = () => {
    const a = $("sa-in").value;
    if (!a) return;
    const min = addDays(a, 1);
    $("sa-out").min = min;
    if (!$("sa-out").value || $("sa-out").value < min) $("sa-out").value = min;
    roomMode();
  };

  // ---------- ask the server ----------
  // The assistant is for logged-in guests. Not logged in: ask them to log in first; what they typed is kept (see saveDraft)
  let wantSearch = false;
  function needLogin() {
    wantSearch = true;
    $("sa-res").innerHTML = '<div class="msg err">Please log in or sign up first to use the Smart Booking Assistant. Everything you filled in is kept, and your search runs as soon as you are logged in.</div>';
    openAuth(false);
  }
  $("aclose").addEventListener("click", () => (wantSearch = false));

  form.onsubmit = async (e) => {
    e.preventDefault();
    await authReady;
    if (!USER) return needLogin();
    const ev = purpose() === "event",
      res = $("sa-res"),
      a = $("sa-in").value,
      b = ev ? "" : $("sa-out").value,
      px = parseInt($("sa-px").value, 10),
      bud = $("sa-budget").value.trim();
    const er = [];
    if (!a) er.push(ev ? "Please choose your event date." : "Please choose your check-in date.");
    else if (a < today()) er.push(ev ? "The event date cannot be in the past." : "Check-in cannot be in the past.");
    if (!ev && a && (!b || b <= a)) er.push("Check-out (12:00 NN) must be after check-in. Minimum stay is 1 night.");
    if (!(px >= 1)) er.push("Please enter the number of guests.");
    if (bud !== "" && !(+bud > 0)) er.push("Enter your budget as a number greater than 0, or leave it empty.");
    const rooms = evRoom(),
      rpx = parseInt($("sa-rpx").value, 10),
      rout = $("sa-rout").value;
    if (rooms) {
      if (!(rpx >= 1)) er.push("Please enter how many persons need a room.");
      if (!rout || rout <= a) er.push("Room check-out (12:00 NN) must be after the event date.");
    }
    if (er.length) {
      res.innerHTML = '<div class="msg err">' + er.map(esc).join("<br>") + "</div>";
      return;
    }
    $("sa-go").disabled = true;
    res.innerHTML = '<div class="sa-loading">Checking availability…</div>';
    const j = await api("recommend", {
      purpose: purpose(),
      in: a,
      out: b,
      px,
      budget: bud === "" ? null : +bud,
      type: ev ? "any" : $("sa-type").value,
      priority: $("sa-prio").value,
      event_type: ev ? $("sa-evt").value : "",
      flex: $("sa-flex").checked,
      rooms_px: rooms ? rpx : 0,
      room_out: rooms ? rout : "",
    });
    $("sa-go").disabled = false;
    if (j.login) return needLogin();   // the session ended
    if (j.error) {
      res.innerHTML = '<div class="msg err">' + esc(j.error) + "</div>";
      return;
    }
    draw(j);
  };

  // ---------- draw the answer ----------
  function card(c, cls) {
    SHOWN.push(c.book);
    const i = SHOWN.length - 1,
      hall = c.type == "hall",
      multi = c.type == "multi",
      img = IMG[multi ? c.rooms[0].unit : c.unit] || "",
      badgeCls = c.badge == "Best match" ? "" : c.badge == "Over budget" ? " warn" : " soft",
      total = hall
        ? `${f(c.total)}<small>for 1 night</small>`
        : multi
          ? `${f(c.total)}<small>for ${c.nights} night${c.nights > 1 ? "s" : ""} · all ${c.rooms.length} rooms</small>`
          : `${f(c.total)}<small>for ${c.nights} night${c.nights > 1 ? "s" : ""} · ${f(c.rate)} / night</small>`;
    return `<article class="sa-card ${cls}">
      <div class="sa-img">${img ? `<img src="${esc(img)}" alt="${esc(c.unit)}" loading="lazy">` : ""}<span class="sa-badge${badgeCls}">${esc(c.badge)}</span></div>
      <div class="sa-body">
        <div class="sa-top${multi ? " stack" : ""}">
          <div><h4>${esc(uName(c.unit))}</h4><p class="sa-meta">${esc(c.type_label)} · up to ${c.max_capacity} guests</p></div>
          <div class="sa-price"><span class="tot">${total}</span></div>
        </div>
        <div class="sa-stats">
          ${multi ? c.rooms.map((r) => `<span><b>${esc(uName(r.unit))}</b> · ${r.px} guest${r.px > 1 ? "s" : ""} · ${f(r.rate)} / night</span>`).join("") : `<span>Rate <b>${f(c.rate)}</b> ${esc(c.rate_note)}</span>`}
          <span>Capacity <b>${c.max_capacity}</b></span>
          ${hall ? "" : `<span>Nights <b>${c.nights}</b></span>`}
          <span class="sa-avail">● ${esc(c.availability)}</span>
        </div>
        ${c.tags.length ? `<div class="sa-tags">${c.tags.map((t) => `<span class="sa-tag${t == "Over budget" ? " warn" : ""}">${esc(t)}</span>`).join("")}</div>` : ""}
        <ul class="sa-why">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
        <div class="sa-btns">
          <button type="button" class="btn sa-book" data-i="${i}">${hall ? "Book The Event Hall" : c.with_hall ? (multi ? "Book Hall + These Rooms" : "Book Hall + This Room") : multi ? "Book These Rooms" : "Book This Room"}</button>
          ${(multi ? [...new Set(c.rooms.map((r) => r.unit))] : [c.unit])
            .map((u) => `<button type="button" class="btn o sa-learn" data-u="${esc(u)}" data-i="${i}">${multi ? "View " + esc(uName(u)) : "Learn more"}</button>`)
            .join("")}
        </div>
      </div>
    </article>`;
  }

  // cards of one result: plain list, or the "one room + extra fee / more rooms" options
  function block(j) {
    let h = "";
    if (j.options) {
      // group bigger than one room's base rate: the guest chooses between paying for extra guests or booking more rooms
      const grp = (o, title, hint) => {
        const cs = j.matches.filter((c) => c.option == o);
        if (!cs.length) return "";
        return `<div class="sa-sub">${title}</div><p class="sa-hint">${hint}</p><div class="sa-list">` + cs.map((c, k) => card(c, k == 0 ? "best" : "")).join("") + "</div>";
      };
      h += grp("extra", "Option 1 · One room, pay for the extra guests", "Everyone stays together. The additional-guest fee is added to the room price.");
      h += grp("rooms", "Option 2 · Book more rooms", "Guests are split over several rooms, so there is no additional-guest fee.");
    } else if (j.matches.length) h += '<div class="sa-list">' + j.matches.map((c, k) => card(c, k == 0 ? "best" : "")).join("") + "</div>";
    if (j.alternatives.length) {
      h += '<div class="sa-sub">Closest alternatives</div><div class="sa-list">' + j.alternatives.map((c) => card(c, "alt")).join("") + "</div>";
    }
    return h;
  }

  function draw(j) {
    SHOWN = [];
    let h = `<div class="sa-head"><h3>${j.matches.length ? "Your recommendations" : "Let’s find another way"}</h3><p>${esc(j.headline)}</p></div>`;
    (j.notes || []).forEach((n) => (h += `<div class="sa-note">${esc(n)}</div>`));
    h += block(j);
    const rr = j.rooms_result;
    if (rr) {
      // Event Hall + rooms for the guests who stay overnight
      h += `<div class="sa-head sa-rooms-head"><h3>Rooms for your ${rr.room_px} overnight guest${rr.room_px > 1 ? "s" : ""}</h3><p>${esc(rr.headline)} Choose a room to book it together with the Event Hall.</p></div>`;
      (rr.notes || []).forEach((n) => (h += `<div class="sa-note">${esc(n)}</div>`));
      h += block(rr);
    }
    if (j.alt_dates.length) {
      h +=
        '<div class="sa-sub">Nearby dates that are available</div><div class="sa-dates">' +
        j.alt_dates
          .map(
            (d, k) =>
              `<button type="button" class="sa-date" data-d="${k}"><b>${esc(d.label)}</b><span>${esc(uName(d.unit))} · ${f(d.total)}</span><small>${Math.abs(d.shift_days)} day${Math.abs(d.shift_days) > 1 ? "s" : ""} ${d.shift_days < 0 ? "earlier" : "later"} · tap to search these dates</small></button>`,
          )
          .join("") +
        "</div>";
    }
    $("sa-res").innerHTML = h;
    $("sa-res").dataset.dates = JSON.stringify(j.alt_dates);
    $("sa-res").querySelector(".sa-head").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $("sa-res").onclick = (e) => {
    const l = e.target.closest(".sa-learn");
    if (l) {
      // show the room's photos and details; "Book this room" inside it books this recommendation
      if (typeof openRoomDetails === "function") openRoomDetails(l.dataset.u, () => bookIt(SHOWN[+l.dataset.i]));
      return;
    }
    const b = e.target.closest(".sa-book");
    if (b) return bookIt(SHOWN[+b.dataset.i]);
    const d = e.target.closest(".sa-date");
    if (d) {
      const x = JSON.parse($("sa-res").dataset.dates || "[]")[+d.dataset.d];
      if (!x) return;
      const keep = $("sa-rout").value && $("sa-in").value ? nights($("sa-in").value, $("sa-rout").value) : 1;
      $("sa-in").value = x.in;
      if (purpose() == "event") $("sa-rout").value = addDays(x.in, Math.max(keep, 1));
      if (purpose() != "event") {
        $("sa-out").min = addDays(x.in, 1);
        $("sa-out").value = x.out;
      }
      form.requestSubmit();
    }
  };

  // ---------- hand over to the EXISTING booking form (nothing is booked here) ----------
  function bookIt(b) {
    if (!b) return;
    const fire = (id) => $(id).dispatchEvent(new Event("input")); // client.js listens to "input" to redraw the price and room rules
    $("un").value = b.unit;
    fire("un");
    $("ci").value = b.in;
    fire("ci");
    $("co").value = b.out;
    fire("co");
    $("px").value = b.px;
    fire("px");
    // several rooms: the first room is the main form, the others go into the form's "+ Add another room" list (client.js: EX, drawMore)
    if (Array.isArray(b.rooms) && b.rooms.length > 1 && typeof EX !== "undefined") {
      EX.length = 0;
      b.rooms.slice(1).forEach((r) => EX.push({ unit: r.unit, px: r.px }));
      drawMore();
      upd();
    }
    if (b.unit == "Event Hall" && b.event_type) {
      $("evt").value = b.event_type;
      fire("evt");
    }
    // Event Hall + room(s) for the overnight guests: fill the booking form's "Yes, add a room" part
    if (b.unit == "Event Hall" && Array.isArray(b.stay_rooms) && b.stay_rooms.length && typeof EX !== "undefined") {
      EX.length = 0;
      b.stay_rooms.forEach((r) => EX.push({ unit: r.unit, px: r.px }));
      document.querySelector("input[name=evroom][value='1']").checked = true;
      modeUpd();
      $("rco").value = b.room_out;
      drawMore();
      upd();
      toast("The Event Hall and " + b.stay_rooms.length + " room" + (b.stay_rooms.length > 1 ? "s are" : " is") + " filled in below. Check the details and book.");
      showBook();
      return;
    }
    toast((b.rooms && b.rooms.length > 1 ? b.rooms.length + " rooms are" : uName(b.unit) + " is") + " filled in below. Check the details and book.");
    showBook();
  }

  // ---------- keep the guest's actions across login ----------
  // Logging in reloads the page (auth.js), which would wipe everything typed so far. Right before that reload, auth.js calls
  // window.saveDraft(); after the reload the draft is put back (smart form, booking form, hero search, scroll) and a search that was
  // waiting for the login runs by itself. The draft lives in sessionStorage (this tab only) and is removed as soon as it is restored.
  const DRAFT = "bv_draft";
  const IDS = ["sa-in", "sa-out", "sa-px", "sa-budget", "sa-type", "sa-evt", "sa-prio", "sa-rpx", "sa-rout", "hun", "hci", "hco", "hpx", "un", "ci", "co", "px", "rco", "evt"];
  const RADIOS = ["sa-purpose", "sa-evroom", "evroom"];
  window.saveDraft = function () {
    try {
      const d = { v: {}, r: {}, flex: $("sa-flex").checked, ex: EX, y: window.scrollY, search: wantSearch };
      IDS.forEach((id) => ($(id) ? (d.v[id] = $(id).value) : 0));
      RADIOS.forEach((n) => {
        const r = document.querySelector(`input[name=${n}]:checked`);
        if (r) d.r[n] = r.value;
      });
      sessionStorage.setItem(DRAFT, JSON.stringify(d));
    } catch (_) {
      /* private mode / storage blocked: the guest just starts fresh */
    }
  };
  async function restoreDraft() {
    let d = null;
    try {
      d = JSON.parse(sessionStorage.getItem(DRAFT) || "null");
      sessionStorage.removeItem(DRAFT);
    } catch (_) {
      return;
    }
    if (!d) return;
    await Promise.all([cfgReady, authReady, typeof bookingReady !== "undefined" ? bookingReady : 0]);
    const put = (id, v) => {
      if ($(id) && v !== undefined && v !== "") $(id).value = v;
    };
    const radio = (n, v) => {
      const r = document.querySelector(`input[name=${n}][value='${v}']`);
      if (r) r.checked = true;
    };
    // smart booking form
    radio("sa-purpose", d.r["sa-purpose"] || "stay");
    radio("sa-evroom", d.r["sa-evroom"] || "0");
    ["sa-in", "sa-out", "sa-px", "sa-budget", "sa-type", "sa-evt", "sa-prio", "sa-rpx", "sa-rout"].forEach((id) => put(id, d.v[id]));
    $("sa-flex").checked = !!d.flex;
    mode();
    put("sa-out", d.v["sa-out"]);
    put("sa-px", d.v["sa-px"]);
    put("sa-budget", d.v["sa-budget"]);
    put("sa-rout", d.v["sa-rout"]);
    // hero search bar
    ["hun", "hci", "hco", "hpx"].forEach((id) => put(id, d.v[id]));
    // booking form: room first (switches hall / room mode), then the rest
    put("un", d.v.un);
    modeUpd();
    put("ci", d.v.ci);
    put("co", d.v.co);
    put("px", d.v.px);
    EX = Array.isArray(d.ex) ? d.ex : [];
    radio("evroom", d.r.evroom || (EX.length ? "1" : "0"));
    modeUpd();
    put("rco", d.v.rco);
    put("evt", d.v.evt);
    drawMore();
    upd();
    if (d.search && USER) form.requestSubmit();   // the search the guest tried before logging in
    else if (d.y) window.scrollTo(0, d.y);
  }
  restoreDraft();
})();
