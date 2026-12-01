// Rooms & Suites carousel: the centred card is in focus, neighbours peek in faded. Scroll, swipe, drag, arrows or keyboard arrows.
// Without JS the cards stay a normal grid.
(() => {
  const track = document.querySelector("#rooms .rooms");
  if (!track || !track.children.length) return;
  const wrap = document.createElement("div");
  wrap.className = "rcar";
  track.parentNode.insertBefore(wrap, track);
  wrap.appendChild(track);
  track.classList.add("rcar-track");
  track.tabIndex = 0;
  track.setAttribute("role", "region");
  track.setAttribute("aria-label", "Rooms and suites. Scroll sideways to see more.");
  const nav = document.createElement("div");
  nav.className = "rcar-nav";
  nav.innerHTML = `<button type="button" aria-label="Previous room">&#8249;</button><span class="rcar-count" aria-live="polite"></span><button type="button" aria-label="Next room">&#8250;</button>`;
  wrap.after(nav);
  const [prev, next] = nav.querySelectorAll("button"), count = nav.querySelector(".rcar-count");
  const slides = () => [...track.children];
  const mid = (s) => s.offsetLeft + s.offsetWidth / 2;
  const cur = () => {
    const c = track.scrollLeft + track.clientWidth / 2;
    let best = 0, d = Infinity;
    slides().forEach((s, i) => {
      const x = Math.abs(mid(s) - c);
      if (x < d) {
        d = x;
        best = i;
      }
    });
    return best;
  };
  const go = (i) => {
    const s = slides()[Math.max(0, Math.min(slides().length - 1, i))];
    track.scrollTo({ left: mid(s) - track.clientWidth / 2, behavior: "smooth" });
  };
  let raf = 0;
  const update = () => {
    raf = 0;
    const i = cur();
    slides().forEach((s, k) => s.classList.toggle("on", k === i));
    count.textContent = `${i + 1} / ${slides().length}`;
    prev.disabled = i === 0;
    next.disabled = i === slides().length - 1;
  };
  track.addEventListener("scroll", () => {
    raf = raf || requestAnimationFrame(update);
  }, { passive: true });
  window.addEventListener("resize", update);
  prev.addEventListener("click", () => go(cur() - 1));
  next.addEventListener("click", () => go(cur() + 1));
  // clicking a faded neighbour brings it to the centre
  track.addEventListener("click", (e) => {
    const s = e.target.closest(".rc");
    if (s && !s.classList.contains("on") && !moved) {
      e.preventDefault();
      e.stopPropagation();
      go(slides().indexOf(s));
    }
  }, true);
  track.addEventListener("keydown", (e) => {
    if (e.target !== track) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      go(cur() + 1);
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(cur() - 1);
    }
  });
  // Drag with the mouse (touch and trackpads already scroll sideways by themselves)
  let down = null, moved = false;
  track.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || e.target.closest("button, a, select, input")) return;
    down = { x: e.clientX, left: track.scrollLeft };
    moved = false;
  });
  window.addEventListener("pointermove", (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    if (!moved && Math.abs(dx) > 6) {
      moved = true;
      track.classList.add("drag");
    }
    if (moved) track.scrollLeft = down.left - dx;
  });
  window.addEventListener("pointerup", () => {
    if (!down) return;
    down = null;
    if (moved) {
      track.classList.remove("drag");
      go(cur());
      setTimeout(() => (moved = false), 0);
    }
  });
  track.addEventListener("click", (e) => {
    if (moved) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  update();
})();
