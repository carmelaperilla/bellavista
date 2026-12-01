// Guest reviews on the home page: summary, list, and a form to write / edit your own review
(function () {
  const list = $("rvlist"),
    sum = $("rvsum"),
    form = $("rvform");
  let rating = 0,
    mine = null;
  const shortName = (n) => { const p = String(n).trim().split(/\s+/); return p.length > 1 ? p[0] + " " + p[p.length - 1][0].toUpperCase() + "." : p[0]; };
  const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);

  async function load() {
    const j = await api("reviews");
    if (j.error) {
      list.innerHTML = '<div class="msg err">Reviews could not be loaded. If you just updated the site, re-import sql/bellavista.sql.</div>';
      return;
    }
    mine = j.mine;
    rating = mine ? mine.rating : 0;
    sum.innerHTML = j.count
      ? `<span class="rv-avg">${j.avg.toFixed(1)}</span> <span class="stars" aria-label="${j.avg} out of 5">${stars(Math.round(j.avg))}</span> <span class="rv-count">from ${j.count} review${j.count > 1 ? "s" : ""}</span>`
      : "No reviews yet. Be the first to share your stay!";
    list.innerHTML =
      j.rows
        .map(
          (r) =>
            `<div class="card rv"><div class="rv-top"><b>${esc(r.name)}</b> ${r.verified ? '<span class="tag Approved" title="This guest has stayed with us">Verified stay</span>' : ""}<span class="stars" aria-label="${r.rating} out of 5">${stars(r.rating)}</span></div><p>${esc(r.comment)}</p><small>${new Date(r.updated_at.replace(" ", "T")).toLocaleDateString("en-PH", { month: "long", year: "numeric" })}</small></div>`,
        )
        .join("") || "";
    drawForm();
  }

  function paint() {
    form.querySelectorAll(".stars-in button").forEach((b) => {
      b.classList.toggle("on", +b.dataset.n <= rating);
      b.setAttribute("aria-checked", +b.dataset.n == rating);
    });
  }
  function drawForm() {
    if (!USER) {
      form.innerHTML = `<h3>Share your experience</h3><p>Log in to leave a review.</p><button type="button" class="btn" id="rvl">Log in</button>`;
      $("rvl").onclick = () => openAuth(false);
      return;
    }
    form.innerHTML = `<h3>${mine ? "Edit your review" : "Share your experience"}</h3>
      <p class="note">How was your stay or event at Bella Vista?</p>
      <div class="stars-in" role="radiogroup" aria-label="Your rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="false" data-n="${n}" aria-label="${n} star${n > 1 ? "s" : ""}">★</button>`).join("")}</div>
      <label>Review<textarea id="rvt" rows="4" maxlength="1000"></textarea></label>
      <fieldset class="rv-name" style="border:0;padding:0;margin:10px 0">
        <legend style="font-size:13px;margin-bottom:6px">Post my review as</legend>
        <label style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="radio" name="rvanon" value="0"> My name (${esc(typeof USER === "object" && USER && USER.name ? shortName(USER.name) : "shown as first name + last initial")})</label>
        <label style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="radio" name="rvanon" value="1"> Anonymous (your name is hidden from the public)</label>
      </fieldset>
      <div id="rvm" aria-live="polite"></div>
      <p><button type="button" class="btn" id="rvs">${mine ? "Update review" : "Post review"}</button>${mine ? ' <button type="button" class="btn s r" id="rvd">Delete my review</button>' : ""}</p>`;
    $("rvt").value = mine ? mine.comment : "";
    form.querySelector(`input[name="rvanon"][value="${mine && +mine.anonymous ? 1 : 0}"]`).checked = true;
    paint();
    form.querySelector(".stars-in").onclick = (e) => {
      const b = e.target.closest("button");
      if (b) {
        rating = +b.dataset.n;
        paint();
      }
    };
    $("rvs").onclick = async () => {
      const j = await api("review_save", { rating, comment: $("rvt").value, anonymous: +form.querySelector('input[name="rvanon"]:checked').value });
      if (j.error) {
        $("rvm").innerHTML = `<div class="msg err">${esc(j.error)}</div>`;
        return;
      }
      toast("Thank you! Your review is up.");
      load();
    };
    if ($("rvd"))
      $("rvd").onclick = async () => {
        const ok = await confirmCard({
          title: "Delete your review?",
          message: "Are you sure you want to delete your review? This cannot be undone.",
          yes: "Yes, delete it",
          no: "Keep it",
        });
        if (!ok) return;
        await api("review_delete", {});
        mine = null;
        rating = 0;
        toast("Your review was deleted.", "info");
        load();
      };
  }

  const prev = window.onAuth; // keep the booking form's own onAuth
  window.onAuth = () => {
    prev && prev();
    load();
  };
  authReady.then(load);
})();
