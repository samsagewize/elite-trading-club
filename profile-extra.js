/* Unique profile card, referral link, stash stats, badges.
   Real backend data only: /api/auth, /api/rewards, /api/inventory.
   Points are labeled points — never a fake cash balance. */
(function () {
  "use strict";
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(v) {
    if (v == null || !isFinite(Number(v))) return "—";
    return "$" + Number(v).toLocaleString("en-US",
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  async function api(path) {
    var r = await fetch(path, { headers: { "Content-Type": "application/json" } });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(d.error || "failed");
    return d;
  }

  /* Remember who referred this visitor (for the club to verify later). */
  try {
    var ref = new URLSearchParams(location.search).get("ref");
    if (ref) localStorage.setItem("etc_referred_by", ref.slice(0, 40));
  } catch (e) {}

  var dash = document.getElementById("dash");
  if (!dash) return;
  var box = document.createElement("div");
  box.id = "profileExtra";
  var tierCard = document.getElementById("tierCard");
  if (tierCard && tierCard.parentNode) {
    tierCard.parentNode.insertBefore(box, tierCard);
  } else {
    dash.insertBefore(box, dash.firstChild);
  }

  function ghostHtml() {
    var slot = document.querySelector("[data-ghost-slot]");
    return slot && slot.innerHTML ? slot.innerHTML
      : '<img src="/img/ghost.png" alt="">';
  }
  function refCode(user) {
    var slug = String(user.name || user.email || "member")
      .toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 12) || "member";
    return "ETC-" + slug.toUpperCase();
  }

  async function render() {
    var me;
    try { me = await api("/api/auth"); } catch (e) { return; }
    var user = me && me.user;
    if (!user) { box.innerHTML = ""; return; }
    var rewards = null, inv = null;
    try { rewards = await api("/api/rewards"); } catch (e) {}
    try { inv = await api("/api/inventory"); } catch (e) {}
    if (rewards && rewards.user) user = rewards.user;
    var entries = (rewards && rewards.entries) || [];
    var items = (inv && inv.items) || [];
    var summary = (inv && inv.summary) || {};
    var stashCount = items.filter(function (i) { return i.collection === "stash"; })
      .reduce(function (n, i) { return n + (i.quantity || 0); }, 0);
    var cardCount = items.reduce(function (n, i) { return n + (i.quantity || 0); }, 0);
    var tier = user.tier || { name: "Bronze" };
    var code = refCode(user);
    var link = location.origin + "/profile?ref=" + encodeURIComponent(code);

    var badges = [
      ["First card logged", entries.length >= 1],
      ["5 cards logged", entries.length >= 5],
      ["10 cards logged", entries.length >= 10],
      ["Silver tier", (user.pointsVerified || 0) >= 100],
      ["Gold tier", (user.pointsVerified || 0) >= 250],
      ["Stash started", stashCount >= 1],
      ["10 cards in collection", cardCount >= 10],
      ["Wishlist builder", ((inv && inv.wishlist) || []).length >= 1],
    ];

    box.innerHTML =
      '<section class="profile-card" aria-label="Your profile card">' +
        '<div class="pc-top"><div class="pc-ghost">' + ghostHtml() + "</div><div>" +
          '<div class="pc-name">' + esc(user.name || "Member") + "</div>" +
          '<div class="pc-meta">' + esc(tier.name) + " tier · " + esc(user.email || "") + "</div>" +
          '<span class="pts-pill">' + esc(user.pointsVerified || 0) + " pts" +
            ((user.pointsPending || 0) ? " · " + esc(user.pointsPending) + " pending" : "") +
          "</span>" +
        "</div></div>" +
        '<div class="stat-grid">' +
          '<div class="stat"><b>' + cardCount + "</b><span>Cards</span></div>" +
          '<div class="stat"><b>' + stashCount + "</b><span>In stash</span></div>" +
          '<div class="stat"><b>' + money(summary.inventoryValue) + "</b><span>Collection value</span></div>" +
        "</div>" +
      "</section>" +

      '<section class="reward-card" aria-label="Badges">' +
        "<h2>Badges</h2>" +
        (entries.length || cardCount
          ? '<div class="badge-row">' + badges.map(function (b) {
              return '<span class="badge' + (b[1] ? "" : " locked") + '">' +
                (b[1] ? "★ " : "☆ ") + esc(b[0]) + "</span>";
            }).join("") + "</div>"
          : '<p class="hint">Log your first card or add to your stash to start earning badges.</p>') +
      "</section>" +

      '<section class="reward-card" id="refer" aria-label="Refer a trader">' +
        "<h2>Refer a trader</h2>" +
        '<p class="hint">Share your link. Your code is <b>' + esc(code) +
        "</b> — referral points are added when the club verifies a new member.</p>" +
        '<div class="ref-row"><input id="refLink" type="text" readonly value="' +
          esc(link) + '" aria-label="Your referral link">' +
          '<button type="button" id="refCopy">Copy link</button></div>' +
        '<p class="hint" id="refMsg" role="status" aria-live="polite"></p>' +
      "</section>";

    var copyBtn = document.getElementById("refCopy");
    if (copyBtn) copyBtn.addEventListener("click", async function () {
      var input = document.getElementById("refLink");
      var msg = document.getElementById("refMsg");
      try {
        if (navigator.share) {
          await navigator.share({ title: "Elite Trading Club", url: link });
          if (msg) msg.textContent = "Shared.";
          return;
        }
        throw new Error("no share");
      } catch (e) {
        try {
          await navigator.clipboard.writeText(link);
          if (msg) msg.textContent = "Link copied.";
        } catch (e2) {
          input.select();
          if (msg) msg.textContent = "Copy the link above.";
        }
      }
    });
    if (location.hash === "#refer") {
      var refer = document.getElementById("refer");
      if (refer) refer.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  render();
  /* Re-render after login/register/logout changes the dash. */
  var obs = new MutationObserver(function () {
    if (!dash.hidden && !box.innerHTML) render();
    if (dash.hidden) box.innerHTML = "";
  });
  obs.observe(dash, { attributes: true, attributeFilter: ["hidden"] });
  setInterval(function () { if (!dash.hidden) render(); }, 60000);
})();
