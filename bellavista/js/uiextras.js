// uiextras.js - two small helpers used on every page (guest website and staff portal):
//  1. a red * after the label of every required field (any label whose input / select / textarea has the `required` attribute)
//  2. a Show / Hide button on every password box
(function () {
  function stars(root) {
    root.querySelectorAll("label").forEach((lb) => {
      if (lb.querySelector(".req")) return;
      const c = lb.querySelector("input[required]:not([type=checkbox]):not([type=radio]):not([type=hidden]), select[required], textarea[required]");
      if (!c) return;
      const first = [...lb.childNodes].find(
        (n) => (n.nodeType === 3 && n.textContent.trim()) || (n.nodeType === 1 && n.tagName === "SPAN" && !n.classList.contains("pw") && !n.classList.contains("req")),
      );
      const s = document.createElement("span");
      s.className = "req";
      s.setAttribute("aria-hidden", "true");
      s.textContent = " *";
      if (first) first.after(s);
      else lb.prepend(s);
    });
  }
  function eyes(root) {
    root.querySelectorAll("input[type=password]").forEach((inp) => {
      if (inp.dataset.eye) return;
      inp.dataset.eye = "1";
      let box = inp.parentElement;
      if (box && box.classList.contains("pw") && box.querySelector(".pw-t")) return; // already has its own button
      if (!box || !box.classList.contains("pw")) {
        box = document.createElement("span");
        box.className = "pw";
        inp.replaceWith(box);
        box.appendChild(inp);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pw-t";
      b.textContent = "Show";
      b.setAttribute("aria-label", "Show password");
      b.onclick = () => {
        const show = inp.type === "password";
        inp.type = show ? "text" : "password";
        b.textContent = show ? "Hide" : "Show";
        b.setAttribute("aria-label", show ? "Hide password" : "Show password");
      };
      box.appendChild(b);
    });
  }
  let busy = false;
  function run() {
    if (busy) return;
    busy = true;
    try {
      stars(document);
      eyes(document);
    } finally {
      busy = false;
    }
  }
  const start = () => {
    run();
    new MutationObserver(() => run()).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
