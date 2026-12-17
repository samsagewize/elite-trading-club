/* Elite UI (only theme) + top points pill + bottom pill nav + home hero.
   Theme toggles removed 2026-12-17 per Christian. */
(function () {
  "use strict";
  function theme() { return "elite"; }
  function setTheme() {
    try { localStorage.setItem("etc-theme", "elite"); localStorage.setItem("etc-retro", "0"); } catch (e) {}
    document.body.classList.add("elite");
    document.body.classList.remove("retro");
    document.documentElement.classList.remove("retro-early");
  }
  window.ETC_THEME = { get: theme, set: setTheme };

  /* Remember who referred this visitor, on any page. */
  try {
    var refParam = new URLSearchParams(location.search).get("ref");
    if (refParam) localStorage.setItem("etc_referred_by", refParam.slice(0, 40));
  } catch (e) {}

  /* Points pill updater — called after a save awards pending points. */
  window.etcPoints = function (pts) {
    if (!pts) return;
    document.querySelectorAll("[data-elite-points]").forEach(function (n) {
      n.textContent = (pts.pointsVerified || 0) + " pts" +
        ((pts.pointsPending || 0) ? " · " + pts.pointsPending + " pending" : "");
    });
  };

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }



  /* Ghost walk-in loading screen.
     Home-screen app (standalone): plays on EVERY launch, on the start
     page, then fades into the Elite UI. Regular browser: homepage,
     once per session. Black background, Game Boy pixel sounds on tap
     (autoplay only if the browser allows), tap to skip. */
  function ghostIntro() {
    var standalone = window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    var path = location.pathname.replace(/\/$/, "") || "/";
    var isStart = path === "/" || path === "/inventory" || path === "/index.html" || path === "/inventory.html";
    if (!isStart) return;
    if (!standalone && path !== "/" && path !== "/index.html") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try {
      if (sessionStorage.getItem("etc_intro_done")) return;
      sessionStorage.setItem("etc_intro_done", "1");
    } catch (e) {}
    var muted = false;
    try { muted = localStorage.getItem("etc_intro_muted") === "1"; } catch (e) {}
    var overlay = el("div", "etc-intro");
    overlay.setAttribute("role", "presentation");
    overlay.innerHTML = '<div class="etc-intro-ghost"><img src="/img/ghost.png" alt=""></div>' +
      '<p class="etc-intro-name">Elite Trading Club</p>' +
      '<button type="button" class="etc-intro-sound" aria-label="Toggle intro sound">' +
      (muted ? "\u{1F507}" : "\u{1F50A}") + '</button>' +
      '<p class="etc-intro-skip">tap to skip</p>';
    document.body.appendChild(overlay);
    document.body.classList.add("etc-intro-lock");
    var done = false, timers = [], ctx = null, startedAt = Date.now();
    var notes = [[180,392],[414,440],[648,392],[882,440],[1116,494],[1404,587],[1924,784],[2054,1047]];
    function blip(freq, when, dur) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "square"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(0.045, when + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(when); o.stop(when + dur + 0.02);
    }
    function playRemaining() {
      if (muted || done || !ctx || ctx.state !== "running") return;
      var elapsed = Date.now() - startedAt;
      notes.forEach(function (n) {
        if (n[0] > elapsed) blip(n[1], ctx.currentTime + (n[0] - elapsed) / 1000, n[0] > 1800 ? 0.22 : 0.09);
      });
    }
    function armAudio() {
      if (muted) return;
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === "suspended") ctx.resume().then(playRemaining).catch(function () {});
        else playRemaining();
      } catch (e) {}
    }
    armAudio();
    document.addEventListener("pointerdown", armAudio);
    document.addEventListener("keydown", armAudio);
    var soundBtn = overlay.querySelector(".etc-intro-sound");
    soundBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      muted = !muted;
      try { localStorage.setItem("etc_intro_muted", muted ? "1" : "0"); } catch (e) {}
      soundBtn.textContent = muted ? "\u{1F507}" : "\u{1F50A}";
      if (!muted) armAudio();
      if (muted && ctx) ctx.suspend().catch(function () {});
    });
    function finish() {
      if (done) return; done = true;
      timers.forEach(clearTimeout);
      document.removeEventListener("pointerdown", armAudio);
      document.removeEventListener("keydown", armAudio);
      if (ctx) ctx.close().catch(function () {});
      overlay.classList.add("out");
      document.body.classList.remove("etc-intro-lock");
      setTimeout(function () { overlay.remove(); }, 420);
    }
    overlay.addEventListener("click", finish);
    timers.push(setTimeout(finish, 2750));
  }
  ghostIntro();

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
      if (u) window.etcPoints(u);
      else document.querySelectorAll("[data-elite-points]").forEach(function (n) {
        n.textContent = "Join free";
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

  setTheme();

  /* Purge any stale theme-toggle buttons cached from older builds. */
  document.querySelectorAll("#elite-btn,.elite-btn,#retro-btn,.retro-btn,.theme-btn").forEach(function(n){n.remove();});
  document.querySelectorAll("button").forEach(function(n){
    if (/^(modern|retro)$/i.test((n.textContent||"").trim())) n.remove();
  });

  /* Add to Home Screen: Android/Chrome prompt + iOS instructions.
     Hidden when already installed (standalone) or dismissed. */
  /* No service worker: a stale cached build kept showing a removed
     MODERN button. Unregister any existing worker and clear caches. */
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      regs.forEach(function (r) { r.unregister(); });
    }).catch(function () {});
  }
  if (window.caches) {
    caches.keys().then(function (keys) {
      keys.forEach(function (k) { caches.delete(k); });
    }).catch(function () {});
  }
  /* Belt and braces: kill any stale theme button that appears late. */
  var killStale = function () {
    document.querySelectorAll("#elite-btn,.elite-btn,#retro-btn,.retro-btn,.theme-btn").forEach(function(n){n.remove();});
    document.querySelectorAll("button").forEach(function(n){
      if (/^(modern|retro)$/i.test((n.textContent||"").trim())) n.remove();
    });
  };
  killStale();
  if (window.MutationObserver) {
    var mo = new MutationObserver(killStale);
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(function () { mo.disconnect(); }, 15000);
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
