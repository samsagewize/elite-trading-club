/* Home leaderboard: aggregate counts only, hidden cards never count. */
(function () {
  "use strict";
  var host = document.getElementById("leaderRowsHome");
  if (!host) return;
  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(v) {
    return "$" + Number(v || 0).toLocaleString("en-US",
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  fetch("/api/auth?action=leaderboard").then(function (r) { return r.json(); })
    .then(function (d) {
      var rows = (d.leaders || []).slice(0, 10);
      if (!rows.length) {
        host.innerHTML = '<p class="hint">No cards on the board yet — scan yours and take #1.</p>';
        return;
      }
      host.innerHTML = rows.map(function (r) {
        var medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : "#" + r.rank;
        return '<a href="/trader?id='+r.id+'" style="text-decoration:none;color:inherit" class="leader-row' + (r.me ? " me" : "") + '">' +
          '<span class="leader-rank">' + medal + "</span>" +
          '<img class="leader-ava" src="' + esc(r.avatar || "/img/ghost.png") + '" alt="">' +
          '<span class="leader-name">' + esc(r.name) + (r.me ? " (you)" : "") +
            "<small>" + esc(r.tier) + " tier</small></span>" +
          '<span class="leader-stats"><b>' + r.cards + " cards</b><small>" +
            money(r.value) + "</small></span></a>";
      }).join("");
    })
    .catch(function () {
      host.innerHTML = '<p class="hint">Leaderboard is taking a break. Try again soon.</p>';
    });
})();
