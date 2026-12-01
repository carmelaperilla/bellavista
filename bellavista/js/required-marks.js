/* Adds a red asterisk (*) to every field marked "required", including forms the
   scripts build later (pop-ups, booking forms). Fields that already show one are skipped. */
(function () {
  var SEL = "input[required],select[required],textarea[required]";
  function mark(root) {
    (root.querySelectorAll ? root.querySelectorAll(SEL) : []).forEach(function (c) {
      if (c.type === "hidden" || c.type === "checkbox" || c.type === "radio") return;
      var lab = c.closest("label");
      if (!lab || lab.querySelector(".req")) return;
      var star = document.createElement("span");
      star.className = "req";
      star.textContent = "*";
      star.setAttribute("aria-hidden", "true");
      var before = c;
      while (before.parentNode !== lab) before = before.parentNode; // e.g. password wrapper
      lab.insertBefore(document.createTextNode(" "), before);
      lab.insertBefore(star, before);
    });
  }
  var t;
  function run() { mark(document); }
  new MutationObserver(function () { clearTimeout(t); t = setTimeout(run, 30); })
    .observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
})();
