// Top navigation: a "Menu" dropdown with every section, a Book now shortcut and the Login / Sign up buttons (or the guest's account dropdown).
// Used by every guest page (index, account, payment, roomservice, profile). The account dropdown is filled by auth.js.
(function () {
  const nav = document.getElementById("topnav");
  if (!nav) return;
  // On the home page links are "#about"; on other pages they are "index.html#about"
  const home = /(^|\/)(index\.html)?$/.test(location.pathname) ? "" : "index.html";
  const A = (hash, label) => `<a role="menuitem" href="${home}#${hash}">${label}</a>`;

  nav.innerHTML = `
    <a class="brand" href="${home}#home"><img class="brand-logo" src="images/logo.png" alt=""><span><b>Bella Vista</b><small>Hotel &amp; Events Place</small></span></a>
    <div class="nav-links">${A("rooms", "Rooms")}${A("events", "Events")}${A("dining", "Dining")}${A("reviews", "Reviews")}</div>
    <div class="nav-right">
      <a class="btn s nav-book" href="${home}#book">Book now</a>
      <div id="auth" class="auth-row"></div>
      <div class="dd">
        <button type="button" class="dd-btn icon-btn" aria-label="Menu" aria-haspopup="true" aria-expanded="false" aria-controls="menu-panel">
          <span class="burger" aria-hidden="true"></span>
        </button>
        <div class="dd-panel mega" id="menu-panel" role="menu">
          <div class="mcol"><h4>Discover</h4>
            ${A("home", "Home")}${A("assistant", "Find my room")}${A("about", "About us")}${A("history", "Our history")}${A("gallery", "Gallery")}
          </div>
          <div class="mcol"><h4>For guests</h4>
            <a role="menuitem" href="roomservice.html">Room service</a>${A("reviews", "Guest reviews")}${A("policies", "Policies &amp; terms")}${A("contact", "Contact us")}
          </div>
        </div>
      </div>
    </div>`;

  // ---- dropdown behaviour (works for every .dd on the page, also the ones auth.js draws later) ----
  const closeAll = (except) =>
    document.querySelectorAll(".dd.open").forEach((d) => {
      if (d !== except) {
        d.classList.remove("open");
        d.querySelector(".dd-btn").setAttribute("aria-expanded", "false");
      }
    });
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".dd-btn");
    if (btn) {
      const dd = btn.closest(".dd"),
        open = !dd.classList.contains("open");
      closeAll(dd);
      dd.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", open);
      if (open) (dd.querySelector('[role="menuitem"]') || {}).focus?.();
    } else if (e.target.closest(".dd-panel a, .dd-panel button") || !e.target.closest(".dd")) closeAll();
  });
  document.addEventListener("keydown", (e) => {
    const dd = document.querySelector(".dd.open");
    if (!dd) return;
    if (e.key === "Escape") {
      closeAll();
      dd.querySelector(".dd-btn").focus();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...dd.querySelectorAll('[role="menuitem"]')],
        i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
    }
  });
})();
