// Customer service chat bubble (every guest page). The automatic assistant answers first; "Talk to a staff member"
// hands the chat to the front desk, who reply from Admin portal > Chat. Server side: includes/chat.php, api.php?a=chat_*.
(() => {
  const KEY = "bv_chat_token";
  const store = {
    get: () => {
      try {
        return localStorage.getItem(KEY) || "";
      } catch (e) {
        return "";
      }
    },
    set: (v) => {
      try {
        localStorage.setItem(KEY, v);
      } catch (e) { /* private mode: the chat still works for this page */ }
    },
  };
  let token = store.get(), last = 0, mode = "bot", opened = false, started = false, unread = 0, busy = false, timer = null;
  const seen = new Set();

  document.body.insertAdjacentHTML("beforeend", `
    <button type="button" id="cw-fab" class="cw-fab" aria-label="Chat with customer service" aria-expanded="false" aria-controls="cw-panel">
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>
      <span class="cw-badge" id="cw-badge" hidden>0</span>
    </button>
    <section class="cw-panel" id="cw-panel" role="dialog" aria-label="Customer service chat" hidden>
      <header class="cw-head">
        <div><b>Bella Vista Support</b><small id="cw-state">Assistant online</small></div>
        <button type="button" class="cw-x" id="cw-close" aria-label="Close chat">×</button>
      </header>
      <div class="cw-msgs" id="cw-msgs" aria-live="polite"></div>
      <div class="cw-chips" id="cw-chips">
        <button type="button" data-q="What are your room rates?">Rates</button>
        <button type="button" data-q="How do I book a room?">How to book</button>
        <button type="button" data-q="How do I pay my remaining balance before check-out?">Pay balance</button>
        <button type="button" data-q="What time is check-in and check-out?">Check-in / out</button>
      </div>
      <div class="cw-human"><button type="button" id="cw-human">Talk to a staff member</button></div>
      <form class="cw-form" id="cw-form" autocomplete="off">
        <input id="cw-text" maxlength="500" aria-label="Your message">
        <button type="submit" aria-label="Send">➤</button>
      </form>
    </section>`);
  const $ = (id) => document.getElementById(id);
  const time = (s) => {
    try {
      return new Date(s.replace(" ", "T")).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
    } catch (e) {
      return "";
    }
  };

  function paint(rows) {
    const box = $("cw-msgs");
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
    let fresh = 0;
    rows.forEach((m) => {
      if (seen.has(m.id)) return;
      seen.add(m.id);
      if (!m.tmp) last = Math.max(last, +m.id);
      if (m.sender !== "guest") fresh++;
      const who = m.sender === "staff" ? esc(m.staff_name || "Front desk") + " · Staff" : m.sender === "bot" ? "Assistant" : "";
      box.insertAdjacentHTML("beforeend", `<div class="cw-m ${m.sender}${m.tmp ? " tmp" : ""}">${who ? `<small>${who}</small>` : ""}<div>${esc(m.body).replace(/\n/g, "<br>")}</div><em>${time(m.created_at)}</em></div>`);
    });
    if (near || !opened) box.scrollTop = box.scrollHeight;
    if (fresh && !opened && started) {
      unread += fresh;
      badge();
    }
  }
  function badge() {
    const b = $("cw-badge");
    b.hidden = !unread;
    b.textContent = unread > 9 ? "9+" : unread;
  }
  function setMode(m) {
    mode = m;
    $("cw-state").textContent = m === "staff" ? "Front desk is helping you" : "Assistant online";
    $("cw-human").hidden = m === "staff";
    $("cw-chips").hidden = m === "staff";
  }
  async function start() {
    await authReady;   // learn whether the guest is logged in, so the chat can be linked to their account
    const j = await api("chat_open", { token });
    if (j.error) {
      $("cw-msgs").innerHTML = `<p class="cw-err">${esc(j.error)}</p>`;
      return false;
    }
    if (j.token !== token) {
      token = j.token;
      store.set(token);
    }
    seen.clear();
    $("cw-msgs").innerHTML = "";
    last = 0;
    paint(j.messages);
    setMode(j.mode);
    started = true;
    return true;
  }
  async function poll() {
    if (!started || busy) return;
    const j = await api("chat_poll", { token, after: last });
    if (j.error) {
      if (j.reset) {
        started = false;
        await start();
      }
      return;
    }
    setMode(j.mode);
    paint(j.messages);
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await poll();
      schedule();
    }, opened ? 3000 : 15000);
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    paint([{ id: "tmp" + Date.now(), tmp: 1, sender: "guest", body: text, created_at: "" }]);
    $("cw-text").value = "";
    const j = await api("chat_send", { token, text, after: last });
    busy = false;
    document.querySelectorAll("#cw-msgs .cw-m.tmp").forEach((n) => n.remove());   // the real copy comes back from the server
    if (j.error) {
      toast(j.error, "err");
      if (j.reset) {
        started = false;
        await start();
      }
      return;
    }
    setMode(j.mode);
    paint(j.messages);
  }
  const open = async (on) => {
    opened = on;
    $("cw-panel").hidden = !on;
    $("cw-fab").setAttribute("aria-expanded", on);
    $("cw-fab").classList.toggle("on", on);
    if (on) {
      unread = 0;
      badge();
      await start();   // (re)load the conversation; this also links the chat to the account if the guest logged in meanwhile
      $("cw-text").focus();
    }
    schedule();
  };
  $("cw-fab").addEventListener("click", () => open(!opened));
  $("cw-close").addEventListener("click", () => {
    open(false);
    $("cw-fab").focus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && opened) open(false);
  });
  $("cw-form").addEventListener("submit", (e) => {
    e.preventDefault();
    send($("cw-text").value);
  });
  $("cw-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-q]");
    if (b) send(b.dataset.q);
  });
  $("cw-human").addEventListener("click", async () => {
    if (!started) return;
    const j = await api("chat_human", { token, after: last });
    if (j.error) return toast(j.error, "err");
    setMode(j.mode);
    paint(j.messages);
  });
  // "Contact us" links in the menu open the chat too
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href$="#contact"]');
    if (a && !document.getElementById("contact")) {
      e.preventDefault();
      open(true);
    }
  });
  // If the guest already chatted before, quietly check for staff replies so the badge can show
  if (token) start().then(() => schedule()); else schedule();
})();
