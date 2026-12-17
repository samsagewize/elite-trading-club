// Elite Trading Club ghost characters + profile button.
// Picked ghost is saved locally right away and, once signed in, to the
// account via /api/profile-ghost (Blob today, Supabase when configured).
(function () {
  "use strict";
  var VARIANTS = [
    // Christian's original crowned ETC ghost — the default everywhere.
    // Procedural variants below only appear if he explicitly picks one.
    { id: "original", name: "Original ETC Ghost", img: "/img/ghost.png" },
    { id: "classic", name: "Classic Crown", body: "#f3f1ea", shade: "#d8d2c2", accent: "#d4a017", accessory: "crown", eyes: "happy" },
    { id: "gold", name: "Gold Rush", body: "#f6c945", shade: "#d4a017", accent: "#1a1200", accessory: "shades", eyes: "cool" },
    { id: "mint", name: "Minty", body: "#b8f1d4", shade: "#6fd3a3", accent: "#0e5c3a", accessory: "leaf", eyes: "happy" },
    { id: "violet", name: "Violet Vibe", body: "#d9c7ff", shade: "#a884f5", accent: "#3b1d7a", accessory: "star", eyes: "wink" },
    { id: "rose", name: "Rosie", body: "#ffd3e0", shade: "#f28bb0", accent: "#7a1038", accessory: "bow", eyes: "happy" },
    { id: "cyan", name: "Cyan Surge", body: "#bdeaff", shade: "#3bb8f0", accent: "#064a6b", accessory: "bolt", eyes: "cool" },
    { id: "shadow", name: "Shadow", body: "#3a3a46", shade: "#17171f", accent: "#d4a017", accessory: "crown", eyes: "glow" },
    { id: "pumpkin", name: "Pumpkin", body: "#ffcf9e", shade: "#f08c2e", accent: "#6b3403", accessory: "cap", eyes: "wink" }
  ];
  var KEY = "etc_ghost_variant_v2"; // v2: original ghost is default again
  function byId(id) { return VARIANTS.find(function (v) { return v.id === id; }) || VARIANTS[0]; }
  function current() { try { return byId(localStorage.getItem(KEY)); } catch (e) { return VARIANTS[0]; } }

  function accessory(v) {
    if (v.accessory === "crown") return '<path d="M32 16 L38 6 L46 14 L50 4 L54 14 L62 6 L68 16 L66 22 L34 22 Z" fill="#d4a017" stroke="#8a6508" stroke-width="1.5" stroke-linejoin="round"/>';
    if (v.accessory === "shades") return '<rect x="28" y="38" width="18" height="10" rx="4" fill="#14141a"/><rect x="54" y="38" width="18" height="10" rx="4" fill="#14141a"/><rect x="45" y="41" width="10" height="3" fill="#14141a"/>';
    if (v.accessory === "leaf") return '<path d="M52 14 Q66 2 74 8 Q70 22 54 20 Z" fill="#2fae6e"/><path d="M54 19 Q64 12 72 9" stroke="#0e5c3a" fill="none" stroke-width="1.6"/>';
    if (v.accessory === "star") return '<path d="M68 8 l3 7 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1 Z" fill="#d4a017"/>';
    if (v.accessory === "bow") return '<path d="M62 16 L48 8 Q44 18 52 22 Z M62 16 L76 8 Q80 18 72 22 Z" fill="#e0447c"/><circle cx="62" cy="17" r="4" fill="#b81f57"/>';
    if (v.accessory === "bolt") return '<path d="M56 2 L40 24 L50 24 L44 38 L64 14 L53 14 Z" fill="#ffd83d" stroke="#d4a017" stroke-width="1.2" stroke-linejoin="round"/>';
    if (v.accessory === "cap") return '<path d="M30 24 Q50 6 70 24 L78 26 Q50 32 22 26 Z" fill="#14141a"/><rect x="44" y="10" width="12" height="6" rx="3" fill="#d4a017"/>';
    return "";
  }
  function eyes(v) {
    var c = v.eyes === "glow" ? "#ffd83d" : "#14141a";
    if (v.accessory === "shades") return "";
    if (v.eyes === "wink") return '<circle cx="40" cy="44" r="3.4" fill="' + c + '"/><path d="M55 44 Q60 41 65 44" stroke="' + c + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
    if (v.eyes === "cool") return '<path d="M35 44 Q40 41 45 44 M55 44 Q60 41 65 44" stroke="' + c + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
    return '<circle cx="40" cy="44" r="3.4" fill="' + c + '"/><circle cx="60" cy="44" r="3.4" fill="' + c + '"/>';
  }
  function svg(v, label) {
    if (v.img) return '<img src="' + v.img + '" alt="' + (label || v.name) + '">';
    return '<svg viewBox="0 0 100 104" role="img" aria-label="' + (label || v.name) + '" focusable="false">' +
      '<path d="M22 92 L22 48 Q22 20 50 20 Q78 20 78 48 L78 92 L68 82 L59 92 L50 82 L41 92 L32 82 Z" fill="' + v.body + '" stroke="' + v.shade + '" stroke-width="2.5" stroke-linejoin="round"/>' +
      '<ellipse cx="34" cy="56" rx="5" ry="3.2" fill="' + v.shade + '" opacity=".55"/><ellipse cx="66" cy="56" rx="5" ry="3.2" fill="' + v.shade + '" opacity=".55"/>' +
      eyes(v) +
      '<path d="M44 56 Q50 61 56 56" stroke="' + (v.eyes === "glow" ? "#ffd83d" : "#14141a") + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
      '<rect x="40" y="68" width="20" height="11" rx="3" fill="none" stroke="' + v.accent + '" stroke-width="2"/>' +
      accessory(v) + "</svg>";
  }

  function paint() {
    var v = current();
    document.querySelectorAll("[data-ghost-slot]").forEach(function (el) { el.innerHTML = svg(v); });
    document.querySelectorAll("[data-float-ghost]").forEach(function (el) {
      el.innerHTML = svg(byId(el.getAttribute("data-float-ghost")));
    });
    var name = document.getElementById("ghostPickName");
    if (name) name.textContent = "Your ghost: " + v.name;
    document.querySelectorAll(".ghost-option").forEach(function (b) {
      var on = b.getAttribute("data-ghost") === v.id;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
  }

  function saveRemote() {
    return fetch("/api/profile-ghost", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ghostVariant: current().id })
    }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function pick(id) {
    try { localStorage.setItem(KEY, byId(id).id); } catch (e) {}
    paint();
    saveRemote(); // no-op (401) until signed in; signup handler retries
  }

  function buildPicker() {
    var grid = document.getElementById("ghostGrid");
    if (!grid) return;
    grid.innerHTML = VARIANTS.map(function (v) {
      return '<button type="button" class="ghost-option" role="radio" aria-checked="false" data-ghost="' + v.id + '" aria-label="' + v.name + '">' +
        svg(v) + "<span>" + v.name + "</span></button>";
    }).join("");
    grid.addEventListener("click", function (e) {
      var b = e.target.closest("[data-ghost]");
      if (b) pick(b.getAttribute("data-ghost"));
    });
  }

  function syncProfile() {
    fetch("/api/auth").then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      var user = d && d.user;
      document.querySelectorAll("[data-profile-label]").forEach(function (el) {
        el.textContent = user ? (user.name || "My profile") : "Create profile";
      });
      var picked = null;
      try { picked = localStorage.getItem(KEY); } catch (e) {}
      if (picked && byId(picked).id === picked) {
        // Explicit pick on this device wins and persists to the account.
        if (user && user.ghostVariant !== picked) saveRemote();
        paint();
      } else if (user && user.ghostVariant && user.ghostVariant !== "classic" &&
                 byId(user.ghostVariant).id === user.ghostVariant) {
        // Account pick from another device. ("classic" is ignored: it was
        // auto-saved as the old default, not an explicit pick.)
        try { localStorage.setItem(KEY, user.ghostVariant); } catch (e) {}
        paint();
      }
      // No explicit pick: original ETC ghost stays, nothing auto-saved.
    }).catch(function () {});
  }

  function reveal() {
    if (!("IntersectionObserver" in window)) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
    }, { threshold: 0.2 });
    document.querySelectorAll(".features li").forEach(function (el) { el.classList.add("reveal"); io.observe(el); });
  }


  function intro() {
    if (!document.querySelector(".home-page")) return; // homepage only
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try { if (sessionStorage.getItem("etc_intro_seen")) return; sessionStorage.setItem("etc_intro_seen", "1"); } catch (e) {}
    var muted = false;
    try { muted = localStorage.getItem("etc_intro_muted") === "1"; } catch (e) {}
    var el = document.createElement("div");
    el.className = "etc-intro";
    el.setAttribute("role", "presentation");
    el.innerHTML = '<div class="etc-intro-ghost"><img src="/img/ghost.png" alt=""></div>' +
      '<p class="etc-intro-name">Elite Trading Club</p>' +
      '<button type="button" class="etc-intro-sound" aria-label="Toggle intro sound">' + (muted ? "\u{1F507}" : "\u{1F50A}") + '</button>' +
      '<p class="etc-intro-skip">tap to skip</p>';
    document.body.appendChild(el);
    document.body.classList.add("etc-intro-lock");
    var done = false, timers = [], ctx = null, startedAt = Date.now();
    // Game Boy-style pixel blips: square-wave steps while he walks,
    // a little two-note chime when he sits and the name lands.
    var notes = [
      [180, 392], [414, 440], [648, 392], [882, 440], [1116, 494], [1404, 587], // steps
      [1924, 784], [2054, 1047] // sit + name chime
    ];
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
    armAudio(); // plays if the browser allows; otherwise first tap/key unlocks it
    function unlock() { armAudio(); }
    document.addEventListener("pointerdown", unlock);
    document.addEventListener("keydown", unlock);
    var soundBtn = el.querySelector(".etc-intro-sound");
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
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
      if (ctx) ctx.close().catch(function () {});
      el.classList.add("out");
      document.body.classList.remove("etc-intro-lock");
      setTimeout(function () { el.remove(); }, 420);
    }
    el.addEventListener("click", finish);
    timers.push(setTimeout(finish, 2750));
  }

  document.addEventListener("DOMContentLoaded", function () {
    buildPicker(); // intro now lives in elite.js (standalone launch) paint(); syncProfile(); reveal();
    var form = document.getElementById("registerForm");
    if (form) form.addEventListener("submit", function () {
      // Existing profile.js handles signup; once the session exists, save ghost.
      var tries = 0;
      var t = setInterval(function () {
        tries++;
        saveRemote().then(function (d) { if (d || tries > 10) { clearInterval(t); if (d) syncProfile(); } });
      }, 700);
    });
  });
  window.ETC_GHOSTS = { variants: VARIANTS, svg: svg, current: current, pick: pick };
})();
