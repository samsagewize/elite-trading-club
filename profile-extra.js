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
    return "ETC-" + String(user.id || "").slice(0, 6).toUpperCase();
  }


  async function renderLeaderboard() {
    var host = document.getElementById("leaderRows");
    if (!host) return;
    try {
      var d = await api("/api/auth?action=leaderboard");
      var rows = d.leaders || [];
      if (!rows.length) {
        host.innerHTML = '<p class="hint">No cards on the board yet — scan yours and take #1.</p>';
        return;
      }
      host.innerHTML = rows.map(function (r) {
        var medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : "#" + r.rank;
        return '<a href="/trader?id='+r.id+'" style="text-decoration:none;color:inherit" class="leader-row' + (r.me ? " me" : "") + '">' +
          '<span class="leader-rank">' + medal + "</span>" +
          (r.avatar ? '<img class="leader-ava" src="' + esc(r.avatar) + '" alt="">'
            : '<img class="leader-ava" src="/img/ghost.png" alt="">') +
          '<span class="leader-name">' + esc(r.name) + (r.me ? " (you)" : "") +
            '<small>' + esc(r.tier) + " tier</small></span>" +
          '<span class="leader-stats"><b>' + r.cards + " cards</b><small>" +
            money(r.value) + "</small></span></a>";
      }).join("") +
      (d.me && d.me.rank > 50
        ? '<p class="hint">You are #' + d.me.rank + " of " + d.total + ".</p>" : "");
    } catch (e) {
      host.innerHTML = '<p class="hint">Leaderboard is taking a break. Try again soon.</p>';
    }
  }

  function openEditProfile(user) {
    var sheet = document.createElement("div");
    sheet.className = "binder-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", "Edit profile");
    var avatarData = user.avatar || "";
    sheet.innerHTML = '<div class="card" style="text-align:left">' +
      "<h3 style=\"text-align:center\">Edit profile</h3>" +
      '<div style="text-align:center;margin:8px 0">' +
        '<img id="epPreview" class="ep-preview" src="' + esc(avatarData || "/img/ghost.png") + '" alt="">' +
        '<div><label class="ep-photo-btn">📷 Change picture' +
          '<input id="epFile" type="file" accept="image/*" hidden></label> ' +
          '<button type="button" id="epRemove" class="ep-remove">Use ghost</button></div>' +
      "</div>" +
      '<label class="flab" for="epName">Display name</label>' +
      '<input id="epName" type="text" maxlength="40" value="' + esc(user.name || "") + '">' +
      '<label class="flab" for="epBio">Bio</label>' +
      '<input id="epBio" type="text" maxlength="160" placeholder="Austin vendor · One Piece & Pokémon" value="' + esc(user.bio || "") + '">' +
      '<label class="ep-toggle"><input id="epBoard" type="checkbox"' +
        (user.leaderboardOptIn === false ? "" : " checked") +
        "> Show me on the leaderboard</label>" +
      '<p class="hint" id="epMsg" role="status" aria-live="polite"></p>' +
      '<button type="button" class="go" id="epSave" style="border:0;font:inherit;cursor:pointer">Save profile</button>' +
      '<button type="button" class="alt" id="epCancel">Cancel</button></div>';
    document.body.appendChild(sheet);
    function close() { sheet.remove(); }
    sheet.addEventListener("click", function (ev) { if (ev.target === sheet) close(); });
    sheet.querySelector("#epCancel").addEventListener("click", close);
    sheet.querySelector("#epRemove").addEventListener("click", function () {
      avatarData = "";
      sheet.querySelector("#epPreview").src = "/img/ghost.png";
    });
    sheet.querySelector("#epFile").addEventListener("change", function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      var img = new Image();
      img.onload = function () {
        var size = 192;
        var c = document.createElement("canvas");
        c.width = size; c.height = size;
        var ctx = c.getContext("2d");
        var side = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        avatarData = c.toDataURL("image/jpeg", 0.82);
        sheet.querySelector("#epPreview").src = avatarData;
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
    });
    sheet.querySelector("#epSave").addEventListener("click", async function () {
      var msg = sheet.querySelector("#epMsg");
      msg.textContent = "Saving…";
      try {
        var r = await fetch("/api/auth?action=profile", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: sheet.querySelector("#epName").value,
            bio: sheet.querySelector("#epBio").value,
            avatar: avatarData,
            leaderboardOptIn: sheet.querySelector("#epBoard").checked,
          }),
        });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(d.error || "Could not save.");
        close(); render();
      } catch (e) { msg.textContent = e.message; }
    });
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
    var link = location.origin + "/profile?ref=" + encodeURIComponent(user.id || "");

    var badges = [
      ["🃏", "First card", entries.length >= 1],
      ["🔥", "5 cards", entries.length >= 5],
      ["💎", "10 cards", entries.length >= 10],
      ["🥈", "Silver", (user.pointsVerified || 0) >= 100],
      ["🥇", "Gold", (user.pointsVerified || 0) >= 250],
      ["🎒", "Stash started", stashCount >= 1],
      ["🏆", "10 in collection", cardCount >= 10],
      ["⭐", "Want list", ((inv && inv.wishlist) || []).length >= 1],
    ];
    var badgeRow = '<div class="badge-row" aria-label="Your badges">' + badges.map(function (b) {
      return '<span class="badge-chip' + (b[2] ? " earned" : " locked") + '" title="' +
        esc(b[1]) + (b[2] ? "" : " (locked)") + '"><i>' + b[0] + "</i>" + esc(b[1]) + "</span>";
    }).join("") + "</div>";

    var avatarHtml = user.avatar
      ? '<img class="pc-avatar" src="' + esc(user.avatar) + '" alt="Your profile picture">'
      : ghostHtml();
    box.innerHTML =
      '<section class="profile-card" aria-label="Your profile card">' +
        '<div class="pc-top"><div class="pc-ghost">' + avatarHtml + '</div><div class="pc-main">' +
          '<div class="pc-name">' + esc(user.name || "Member") + "</div>" +
          (user.bio ? '<div class="pc-bio">' + esc(user.bio) + "</div>" : "") +
          '<div class="pc-meta">' + esc(tier.name) + " tier · " + esc(user.email || "") + "</div>" +
          badgeRow +
          '<span class="pts-pill">' + esc(user.pointsVerified || 0) + " pts" +
            ((user.pointsPending || 0) ? " · " + esc(user.pointsPending) + " pending" : "") +
          "</span> " +
          '<button type="button" id="editProfileBtn" class="edit-profile-btn">✏️ Edit profile</button>' +
        "</div></div>" +
        '<div class="stat-grid">' +
          '<div class="stat"><b>' + cardCount + "</b><span>Cards</span></div>" +
          '<div class="stat"><b>' + stashCount + "</b><span>In stash</span></div>" +
          '<div class="stat"><b>' + money(summary.marketValue) + "</b><span>Collection value</span></div>" +
        "</div>" +
      "</section>" +

      '<section class="reward-card" id="refer" aria-label="Refer a trader">' +
        "<h2>Refer a trader</h2>" +
        '<p class="hint">Share your link. Your code is <b>' + esc(code) +
        "</b> — you earn +25 points (pending verification) when a new member joins with your link.</p>" +
        '<div class="ref-row"><input id="refLink" type="text" readonly value="' +
          esc(link) + '" aria-label="Your referral link">' +
          '<button type="button" id="refCopy">Copy link</button></div>' +
        '<p class="hint" id="refMsg" role="status" aria-live="polite"></p>' +
      "</section>" +

      '<section class="reward-card" id="leaderboard" aria-label="Leaderboard">' +
        "<h2>🏆 Leaderboard</h2>" +
        '<p class="hint">Most cards in the club. Hidden cards never count.</p>' +
        '<div id="leaderRows"><p class="hint">Loading…</p></div>' +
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
    var editBtn = document.getElementById("editProfileBtn");
    if (editBtn) editBtn.addEventListener("click", function () { openEditProfile(user); });
    renderLeaderboard();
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
