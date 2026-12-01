// Guest notifications: a bell in the top bar (only when logged in) + a pop-up for new ones.
// The 30-minute check-out reminder is created by the server (guest_checkout_reminders() in includes/core.php) when this page
// asks for notifications, and it also shows as a banner at the top of the page until the guest taps "Got it".
// Server side: api/api.php?a=notifs / notif_read.
(() => {
  const EVERY_MS = 30000;          // ask the server every 30 seconds while the tab is visible
  const ICON = { checkout: "⏰", confirmed: "✅", payment: "💳", stay: "🛎️", info: "ℹ️" };
  let items = [], unread = 0, firstLoad = true, timer = null, busy = false, bell = null;
  const shown = new Set();         // notifications already announced with a pop-up on this page

  const $ = (id) => document.getElementById(id);
  const loggedIn = () => typeof USER !== "undefined" && !!USER;

  function ago(s) {
    const t = new Date(String(s).replace(" ", "T")).getTime();
    if (!t) return "";
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    if (m < 1440) return Math.round(m / 60) + " h ago";
    return Math.round(m / 1440) + " d ago";
  }

  function build() {
    if (bell || !loggedIn()) return;
    const right = document.querySelector(".nav-right");
    if (!right) return;
    bell = document.createElement("div");
    bell.className = "nt";
    bell.innerHTML = `
      <button type="button" class="nt-btn" id="nt-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false" aria-controls="nt-panel">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
        <span class="nt-badge" id="nt-badge" hidden>0</span>
      </button>
      <div class="nt-panel" id="nt-panel" role="dialog" aria-label="Notifications" hidden>
        <div class="nt-head"><b>Notifications</b><button type="button" id="nt-all">Mark all as read</button></div>
        <div class="nt-list" id="nt-list"></div>
      </div>`;
    right.insertBefore(bell, right.firstChild);
    $("nt-btn").onclick = (e) => {
      e.stopPropagation();
      toggle();
    };
    $("nt-all").onclick = async () => {
      items.forEach((n) => (n.is_read = 1));
      unread = 0;
      paint();
      await api("notif_read", { all: true });
    };
    $("nt-list").onclick = async (e) => {
      const row = e.target.closest(".nt-item");
      if (!row) return;
      const n = items.find((x) => x.id === +row.dataset.id);
      if (n && !n.is_read) {
        n.is_read = 1;
        unread = Math.max(0, unread - 1);
        paint();
        api("notif_read", { id: n.id });
      }
      if (n && n.rid && !/account\.html/.test(location.pathname)) location.href = "account.html";
    };
    document.addEventListener("click", (e) => {
      if (bell && !e.target.closest(".nt")) toggle(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") toggle(false);
    });
  }

  function toggle(open) {
    if (!bell) return;
    const p = $("nt-panel");
    const want = open === undefined ? p.hidden : open;
    p.hidden = !want;
    $("nt-btn").setAttribute("aria-expanded", want);
    if (want) paint();
  }

  function unbuild() {
    if (bell) bell.remove();
    bell = null;
    const b = $("nt-banner");
    if (b) b.remove();
    items = [];
    unread = 0;
  }

  function paint() {
    if (!bell) return;
    const badge = $("nt-badge");
    badge.hidden = !unread;
    badge.textContent = unread > 9 ? "9+" : unread;
    $("nt-all").hidden = !unread;
    $("nt-list").innerHTML = items.length
      ? items
          .map(
            (n) => `<button type="button" class="nt-item${n.is_read ? "" : " new"}" data-id="${n.id}">
              <span class="nt-ic" aria-hidden="true">${ICON[n.kind] || ICON.info}</span>
              <span class="nt-tx"><b>${esc(n.title)}</b><span>${esc(n.body)}</span><em>${ago(n.created_at)}</em></span>
            </button>`,
          )
          .join("")
      : `<p class="nt-empty">No notifications yet. We will tell you here when your booking is confirmed, and 30 minutes before your check-out.</p>`;
    banner();
  }

  // Unread check-out reminders stay on screen as a banner, so a guest cannot miss them
  function banner() {
    let b = $("nt-banner");
    const n = items.find((x) => x.kind === "checkout" && !x.is_read);
    if (!n) {
      if (b) b.remove();
      return;
    }
    if (!b) {
      b = document.createElement("div");
      b.id = "nt-banner";
      b.className = "nt-banner";
      b.setAttribute("role", "alert");
      document.body.insertBefore(b, document.body.firstChild);
    }
    b.innerHTML = `<span aria-hidden="true">⏰</span><div><b>${esc(n.title)}</b> ${esc(n.body)}</div><button type="button" id="nt-ok">Got it</button>`;
    $("nt-ok").onclick = async () => {
      n.is_read = 1;
      unread = Math.max(0, unread - 1);
      paint();
      await api("notif_read", { id: n.id });
    };
  }

  async function load() {
    if (busy || !loggedIn()) return;
    busy = true;
    const j = await api("notifs", {});
    busy = false;
    if (j.error) {
      if (!loggedIn() || /log in/i.test(j.error)) unbuild();
      return;
    }
    build();
    items = j.items || [];
    unread = j.unread || 0;
    // announce notifications that arrived after the page was opened (the ones already there are only in the bell)
    items.forEach((n) => {
      if (!n.is_read && !shown.has(n.id) && !firstLoad && typeof toast === "function") toast(n.title + ": " + n.body);
      shown.add(n.id);
    });
    firstLoad = false;
    paint();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!document.hidden) await load();
      schedule();
    }, EVERY_MS);
  }

  async function init() {
    if (typeof authReady !== "undefined") await authReady;
    // auth.js redraws the top bar when the guest logs in or out: keep the bell in step
    if (typeof renderAuth === "function") {
      const draw = renderAuth;
      window.renderAuth = renderAuth = function () {
        draw();
        if (loggedIn()) {
          build();
          firstLoad = true;
          load();
        } else unbuild();
      };
    }
    if (loggedIn()) await load();
    schedule();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) load();
    });
  }
  init();
})();
