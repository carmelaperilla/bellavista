// Pop-ups for the home page (index.html):
//  1. "How to book the Event Hall" opens as a card instead of sitting open on the page.
//  2. Gallery: the three groups become tabs (one group visible at a time, so far less scrolling) and a photo opens
//     in a pop-up viewer with previous / next (buttons, arrow keys or swipe).
// If this script does not load, the page still shows the whole gallery and the photo links still work.
(() => {
  const $ = (id) => document.getElementById(id);

  /* ---------- 1. Event Hall how-to pop-up ---------- */
  const how = $("hallhow"),
    howBtn = $("hallhow-open");
  let howFrom = null;
  function howShow(on) {
    if (!how) return;
    how.classList.toggle("on", on);
    document.body.classList.toggle("pop-open", on || document.querySelector(".lb.on") !== null);
    if (on) {
      howFrom = document.activeElement;
      const c = how.querySelector(".pop-card");
      c.scrollTop = 0;
      (how.querySelector(".pop-foot .btn") || c).focus();
    } else if (howFrom && howFrom.focus) howFrom.focus();
  }
  if (how && howBtn) {
    howBtn.addEventListener("click", () => howShow(true));
    how.addEventListener("click", (e) => {
      if (e.target === how || e.target.closest("[data-close]")) howShow(false);
    });
  }

  /* ---------- 2. Gallery tabs + photo viewer ---------- */
  const gal = $("gallery");
  if (gal) {
    const titles = [...gal.querySelectorAll(".gal-title")];
    const groups = titles.map((t) => ({ name: t.textContent.trim(), title: t, grid: t.nextElementSibling }));
    const ok = groups.filter((g) => g.grid && g.grid.classList.contains("gal"));
    if (ok.length > 1) {
      const tabs = document.createElement("div");
      tabs.className = "gal-tabs";
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "Gallery groups");
      ok.forEach((g, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "gal-tab";
        b.setAttribute("role", "tab");
        b.textContent = g.name;
        b.onclick = () => select(i);
        g.btn = b;
        tabs.appendChild(b);
        g.title.hidden = true;   // the tab replaces the heading
      });
      gal.insertBefore(tabs, ok[0].title);
      var select = (i) => {
        ok.forEach((g, k) => {
          g.grid.hidden = k !== i;
          g.btn.classList.toggle("on", k === i);
          g.btn.setAttribute("aria-selected", k === i);
        });
      };
      select(0);
    }

    // photo viewer
    const lb = document.createElement("div");
    lb.className = "lb";
    lb.setAttribute("role", "dialog");
    lb.setAttribute("aria-modal", "true");
    lb.setAttribute("aria-label", "Photo viewer");
    lb.innerHTML = `<button type="button" class="lb-x" aria-label="Close">×</button>
      <button type="button" class="lb-nav lb-prev" aria-label="Previous photo">‹</button>
      <figure><img alt=""><figcaption></figcaption></figure>
      <button type="button" class="lb-nav lb-next" aria-label="Next photo">›</button>`;
    document.body.appendChild(lb);
    const img = lb.querySelector("img"), cap = lb.querySelector("figcaption");
    let list = [], at = 0, lbFrom = null;

    function showPhoto(i) {
      if (!list.length) return;
      at = (i + list.length) % list.length;
      const f = list[at];
      img.src = f.querySelector("img").currentSrc || f.querySelector("img").src;
      img.alt = f.querySelector("img").alt;
      cap.textContent = (f.querySelector("figcaption") || {}).textContent + "  ·  " + (at + 1) + " / " + list.length;
    }
    function lbOpen(on) {
      lb.classList.toggle("on", on);
      document.body.classList.toggle("pop-open", on || (how && how.classList.contains("on")));
      if (on) {
        lbFrom = document.activeElement;
        lb.querySelector(".lb-x").focus();
      } else {
        img.removeAttribute("src");
        if (lbFrom && lbFrom.focus) lbFrom.focus();
      }
    }
    gal.addEventListener("click", (e) => {
      const a = e.target.closest(".gal figure a");
      if (!a) return;
      e.preventDefault();
      const grid = a.closest(".gal");
      list = [...grid.querySelectorAll("figure")];
      showPhoto(list.indexOf(a.closest("figure")));
      lbOpen(true);
    });
    lb.addEventListener("click", (e) => {
      if (e.target.closest(".lb-prev")) showPhoto(at - 1);
      else if (e.target.closest(".lb-next")) showPhoto(at + 1);
      else if (e.target === lb || e.target.closest(".lb-x")) lbOpen(false);
    });
    let x0 = null;
    lb.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
    lb.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 50) showPhoto(at + (dx < 0 ? 1 : -1));
    });
    document.addEventListener("keydown", (e) => {
      if (lb.classList.contains("on")) {
        if (e.key === "Escape") lbOpen(false);
        else if (e.key === "ArrowLeft") showPhoto(at - 1);
        else if (e.key === "ArrowRight") showPhoto(at + 1);
      } else if (how && how.classList.contains("on") && e.key === "Escape") howShow(false);
    });
  }
})();
