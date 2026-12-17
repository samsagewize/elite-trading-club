/* Elite mode toggle + top points pill + bottom pill nav + home hero carousel.
   Elite is the DEFAULT theme. Modern black/gold and red-button retro stay
   switchable; an explicit saved choice persists. Elite/retro exclusive. */
(function () {
  "use strict";
  var KEY = "etc-theme"; // modern | retro | elite
  function theme() {
    try {
      var t = localStorage.getItem(KEY);
      if (t === "elite" || t === "modern" || t === "retro") return t;
      // No explicit choice yet: Elite is the default for everyone.
      // (etc-retro="1" only exists if retro was explicitly switched on.)
      return localStorage.getItem("etc-retro") === "1" ? "retro" : "elite";
    } catch (e) { return "elite"; }
  }
  function setTheme(t) {
    try {
      localStorage.setItem(KEY, t);
      localStorage.setItem("etc-retro", t === "retro" ? "1" : "0");
    } catch (e) {}
    document.body.classList.toggle("elite", t === "elite");
    document.body.classList.toggle("retro", t === "retro");
    paintBtn();
    window.scrollTo({ top: 0 });
  }
  window.ETC_THEME = { get: theme, set: setTheme };

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  /* Elite button — always visible so the mode is findable */
  var btn = el("button", "etc-elite-btn", "Elite");
  btn.type = "button";
  btn.setAttribute("aria-label", "Toggle Elite mode");
  function paintBtn() {
    var on = theme() === "elite";
    btn.textContent = on ? "Modern" : "Elite";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  btn.addEventListener("click", function () {
    setTheme(theme() === "elite" ? "modern" : "elite");
  });
  document.body.appendChild(btn);

  /* Top bar with points balance pill (real points, never fake cash) */
  var top = el("div", "elite-top");
  top.innerHTML =
    '<a class="elite-brand" href="/"><img src="/img/ghost.png" alt="">Elite Trading Club</a>' +
    '<a class="elite-points" href="/profile" aria-label="Your reward points">' +
    '<b data-elite-points>— pts</b><span>+</span></a>';
  document.body.appendChild(top);
  fetch("/api/auth").then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      var u = d && d.user;
      document.querySelectorAll("[data-elite-points]").forEach(function (n) {
        n.textContent = u ? (u.pointsVerified || 0) + " pts" : "Join free";
      });
    }).catch(function () {});

  /* Bottom pill nav: Scan / Stash / Rewards / Refer / Profile */
  var path = location.pathname.replace(/\/$/, "") || "/";
  function icon(paths) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + "</svg>";
  }
  var NAV = [
    ["/search", "Scan", icon('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>')],
    ["/inventory", "Stash", icon('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>')],
    ["/profile", "Rewards", icon('<rect x="4" y="10" width="16" height="4"/><path d="M6 14v7h12v-7M12 10v11M12 10a3 3 0 1 1 3-3c0 2-3 3-3 3zM12 10a3 3 0 1 0-3-3c0 2 3 3 3 3z"/>')],
    ["/profile#refer", "Refer", icon('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M16 5.4a3.2 3.2 0 0 1 0 5.9M17.8 15.3c1.6.7 2.5 2.2 2.8 4.7"/>')],
    ["/profile", "Profile", icon('<circle cx="12" cy="8" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>')],
  ];
  var nav = el("nav", "elite-nav");
  nav.setAttribute("aria-label", "Elite");
  nav.innerHTML = NAV.map(function (n) {
    var on = (n[0] === path) ||
      (n[1] === "Profile" && path === "/profile" && location.hash !== "#refer") ||
      (n[1] === "Refer" && location.hash === "#refer");
    if (n[1] === "Rewards" && path === "/profile") on = false;
    return '<a href="' + n[0] + '"' + (on ? ' class="on" aria-current="page"' : "") +
      ">" + n[2] + "<span>" + n[1] + "</span></a>";
  }).join("");
  document.body.appendChild(nav);

  /* Home hero: swipeable ETC cards, carousel feel */
  if (path === "/" || path === "/index.html") {
    var main = document.querySelector("main.page");
    if (main) {
      var hero = el("section", "elite-hero");
      hero.setAttribute("aria-label", "Elite Trading Club");
      var cards = [
        ["c1", "Scan a card", "Photo in. Prices &amp; activity out.", "Scan now", "/search"],
        ["c2", "Your stash", "Inventory, binders and profit in one place.", "Open stash", "/inventory"],
        ["c3", "Rewards", "Earn points for every card you log.", "See rewards", "/profile"],
        ["c4", "Refer a trader", "Share your link, grow the club.", "Get my link", "/profile#refer"],
      ];
      hero.innerHTML = '<div class="elite-track">' + cards.map(function (c) {
        return '<a class="elite-card ' + c[0] + '" href="' + c[4] + '">' +
          '<img src="/img/ghost.png" alt="">' +
          '<span class="big">' + c[1] + '</span><span class="sub">' + c[2] + "</span>" +
          '<span class="cta">' + c[3] + "</span></a>";
      }).join("") + "</div>";
      main.insertBefore(hero, main.firstChild);
    }
  }

  /* Apply persisted theme (retro.js also reads etc-retro for its own UI) */
  document.body.classList.toggle("elite", theme() === "elite");
  paintBtn();
  /* Red button (retro.js) flips etc-retro; keep themes mutually exclusive.
     Leaving retro returns to the theme you were on (Elite by default). */
  var preRetro = null;
  document.addEventListener("click", function (e) {
    if (!e.target.closest) return;
    var red = e.target.closest(".etc-red-button");
    var close = e.target.closest('[data-win="close"]');
    if (!red && !close) return;
    if (red && !document.body.classList.contains("retro")) preRetro = theme();
    setTimeout(function () {
      var retroOn = document.body.classList.contains("retro");
      var next = retroOn ? "retro"
        : (preRetro && preRetro !== "retro" ? preRetro : "elite");
      try {
        localStorage.setItem(KEY, next);
        localStorage.setItem("etc-retro", retroOn ? "1" : "0");
      } catch (err) {}
      document.body.classList.toggle("elite", next === "elite");
      paintBtn();
    }, 0);
  }, true);

  /* Add to Home Screen: Android/Chrome prompt + iOS instructions.
     Hidden when already installed (standalone) or dismissed. */
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    });
  }
  var standalone = window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  var dismissed = false;
  try { dismissed = localStorage.getItem("etc-install-dismissed") === "1"; } catch (e) {}
  if (!standalone && !dismissed) {
    var deferredPrompt = null;
    var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    var bar = el("div", "etc-install");
    bar.innerHTML =
      '<img src="/img/icon-192.png" alt="">' +
      '<span class="t"><b>Add Elite Trading Club to your home screen</b>' +
      "<span>Open it like an app — scan faster at shows.</span></span>" +
      '<button type="button" class="go">Add</button>' +
      '<button type="button" class="x" aria-label="Not now">×</button>';
    var shown = false;
    function showBar() {
      if (shown) return; shown = true;
      document.body.appendChild(bar);
    }
    bar.querySelector(".x").addEventListener("click", function () {
      try { localStorage.setItem("etc-install-dismissed", "1"); } catch (e) {}
      bar.remove();
    });
    bar.querySelector(".go").addEventListener("click", async function () {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        var choice = await deferredPrompt.userChoice.catch(function () { return null; });
        deferredPrompt = null;
        if (choice && choice.outcome === "accepted") bar.remove();
        return;
      }
      // iOS has no install prompt: plain steps sheet.
      var sheet = el("div", "etc-ios-sheet");
      sheet.innerHTML = '<div class="card"><h2>Add to your home screen</h2>' +
        "<p>Two taps in Safari:</p><ol>" +
        "<li>Tap the <b>Share</b> button (square with an arrow up)</li>" +
        "<li>Tap <b>Add to Home Screen</b>, then <b>Add</b></li></ol>" +
        '<button type="button" class="go">Got it</button></div>';
      sheet.querySelector(".go").addEventListener("click", function () { sheet.remove(); });
      sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.remove(); });
      document.body.appendChild(sheet);
    });
    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();
      deferredPrompt = e;
      showBar();
    });
    window.addEventListener("appinstalled", function () { bar.remove(); });
    // iOS never fires beforeinstallprompt — show the button there anyway.
    if (isIOS) setTimeout(showBar, 1200);
  }

})();
