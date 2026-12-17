// Elite Trading Club — DeckTradr-style vendor POS + collection.
// Buy / Sell / Trade modes -> scan or search cards into one deal ->
// review match, condition, % offer -> checkout saves the whole deal.
// Collection: binders (Inventory, Stash, custom), wishlist, portfolio.
// Profile is the gateway to inventory: create a profile first, then Add inventory.
// All API/user text is escaped before it touches innerHTML.
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    user: null,
    game: "pokemon",
    mode: "buy",          // buy | sell | trade | collection
    side: "get",          // trade: which side the next scan joins
    identified: null,
    matches: [],
    selected: null,
    estimate: null,
    grade: "Near Mint",   // condition/grade chip on the detail screen
    actTab: "all",        // all | tcgplayer | ebay | pricecharting | psa | beckett
    activity: [],         // merged sales/activity rows for the open card
    actNotes: {},         // per-source honest status (blocked, needs token…)
    actLinks: {},         // per-source tap-through links
    marketRaw: null,      // last source payloads, for re-render on grade change
    pct: null,            // active offer % preset, null = manual price
    deal: [],             // lines: {side, card, condition, quantity, pricePer, market}
    dest: "inventory",
    source: "inventory",
    items: [],
    transactions: [],
    binders: [],
    wishlist: [],
    summary: null,
  };

  // ---------- helpers ----------
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(v) {
    if (v == null || !isFinite(Number(v))) return "—";
    var n = Number(v);
    return (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", {
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    });
  }
  function signed(v) {
    if (v == null || !isFinite(Number(v))) return "—";
    return (Number(v) > 0 ? "+" : "") + money(v);
  }
  function cls(v) { return Number(v) > 0 ? "pos" : Number(v) < 0 ? "neg" : ""; }
  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
  function median(arr) {
    var a = arr.filter(function (n) { return isFinite(n) && n > 0; })
      .sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function notice(el, text, kind) {
    el.innerHTML = text
      ? '<div class="notice ' + (kind || "") + '">' + esc(text) + "</div>" : "";
  }
  function loading(el, text) {
    el.innerHTML = '<div class="notice"><span class="spin"></span>' + esc(text) + "</div>";
  }
  async function api(path, opts) {
    var r = await fetch(path, Object.assign(
      { headers: { "Content-Type": "application/json" } }, opts || {}));
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(data.error || ("Request failed (" + r.status + ")"));
    return data;
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function binderName(id) {
    if (id === "stash") return "Show stash";
    if (!id || id === "inventory") return "My inventory";
    var b = state.binders.find(function (x) { return x.id === id; });
    return b ? b.name : "My inventory";
  }
  function allBinders() {
    return [{ id: "inventory", name: "My inventory" },
            { id: "stash", name: "Show stash" }].concat(state.binders);
  }
  // Offer math: % of market, then the chosen rounding.
  function offerPrice(market, pct, rounding) {
    if (market == null || pct == null) return null;
    var v = market * pct / 100;
    if (rounding === "dollar") v = Math.round(v);
    else if (rounding === "five") v = Math.round(v / 5) * 5;
    else if (rounding === "down") v = Math.floor(v);
    return round2(Math.max(0, v));
  }
  function dealTotals() {
    var get = 0, give = 0, getMarket = 0, giveMarket = 0, cards = 0;
    state.deal.forEach(function (l) {
      cards += l.quantity;
      if (l.side === "get") {
        get += l.quantity * l.pricePer;
        if (l.market != null) getMarket += l.quantity * l.market;
      } else {
        give += l.quantity * l.pricePer;
        if (l.market != null) giveMarket += l.quantity * l.market;
      }
    });
    return {
      get: round2(get), give: round2(give), cards: cards,
      getMarket: round2(getMarket), giveMarket: round2(giveMarket),
      // Trade cash that makes both sides even: positive = they pay you.
      cashEven: round2(give - get),
    };
  }

  // ---------- screens ----------
  var SCREENS = ["home", "card", "deal", "done", "dash"];
  var current = "home";
  function show(name) {
    current = name;
    SCREENS.forEach(function (k) {
      $("screen-" + k).classList.toggle("hidden", k !== name);
    });
    renderDealBar();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function renderDealBar() {
    var bar = $("dealBar");
    var showBar = state.deal.length > 0 &&
      (current === "home" || current === "card" || current === "dash");
    bar.classList.toggle("hidden", !showBar);
    if (!showBar) return;
    var t = dealTotals();
    var label = state.mode === "trade" ? "Trade deal"
      : state.mode === "sell" ? "Sell deal" : "Buy deal";
    $("dealBarTitle").textContent = label + " · " + t.cards +
      (t.cards === 1 ? " card" : " cards");
    $("dealBarSub").textContent = state.mode === "trade"
      ? "You get " + money(t.get) + " · you give " + money(t.give)
      : "Market " + money(state.mode === "sell" ? t.giveMarket : t.getMarket);
    $("dealBarTotal").textContent =
      money(state.mode === "sell" ? t.give : t.get);
  }
  $("dealBar").addEventListener("click", function () { renderDeal(); show("deal"); });

  // ---------- auth (never blocks scanning) ----------
  async function checkAuth() {
    try { state.user = (await api("/api/auth")).user; }
    catch (e) { state.user = null; }
    renderWho();
    if (state.user) loadDashboard();
  }
  function renderWho() {
    if (state.user) {
      $("who").innerHTML =
        "<span>" + esc(state.user.name || state.user.email) + "</span>" +
        '<button class="btn ghost" id="viewInvBtn" type="button">My collection ›</button>';
      $("viewInvBtn").addEventListener("click", function () { setMode("collection"); });
      $("dashWho").innerHTML =
        "<span>" + esc(state.user.name || state.user.email) + "</span>" +
        '<button class="btn ghost" id="logoutBtn" type="button">Log out</button>';
      $("logoutBtn").addEventListener("click", async function () {
        await api("/api/auth?action=logout", { method: "POST", body: "{}" }).catch(function () {});
        state.user = null; state.items = []; state.transactions = [];
        state.binders = []; state.wishlist = []; state.summary = null;
        renderWho(); renderDashboard(); renderSellFrom(); show("home");
      });
    } else {
      $("who").innerHTML = "";
      $("dashWho").innerHTML = "";
    }
    $("profileGate").classList.toggle("hidden", !!state.user);
    $("addInventoryBtn").classList.toggle("hidden", !state.user);
    $("authBox").classList.toggle("hidden", !!state.user);
    $("checkoutBtn").classList.toggle("hidden", !state.user);
    $("dashAuth").classList.toggle("hidden", !!state.user);
  }
  async function authSubmit(action) {
    var email = $("authEmail").value.trim();
    var password = $("authPass").value;
    var name = $("authName").value.trim();
    if (!email || !password) {
      notice($("authMsg"), "Enter your email and password.", "err"); return;
    }
    loading($("authMsg"), action === "register" ? "Creating your profile…" : "Logging in…");
    try {
      var d = await api("/api/auth?action=" + action, {
        method: "POST",
        body: JSON.stringify({ email: email, password: password, name: name }),
      });
      state.user = d.user;
      notice($("authMsg"), "");
      renderWho();
      await loadDashboard();
      if (state.deal.length) checkout(); // finish the deal they came to make
    } catch (e) {
      notice($("authMsg"), e.message, "err");
    }
  }
  $("loginBtn").addEventListener("click", function () { authSubmit("login"); });
  $("registerBtn").addEventListener("click", function () { authSubmit("register"); });
  function requireProfile(e) {
    if (state.user) return false;
    if (e) { e.preventDefault(); e.stopPropagation(); }
    $("profileGate").classList.remove("hidden");
    $("profileGate").scrollIntoView({ behavior: "smooth", block: "center" });
    return true;
  }
  document.querySelectorAll('label[for="photoInput"], label[for="uploadInput"]').forEach(function (l) {
    l.addEventListener("click", function (e) { requireProfile(e); });
  });
  $("manualBtn").addEventListener("click", function (e) { requireProfile(e); }, true);
  $("addInventoryBtn").addEventListener("click", function () {
    if (requireProfile()) return;
    setMode("buy"); show("home");
    document.querySelector(".snap").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  $("dashLoginBtn").addEventListener("click", function () {
    renderDeal(); show("deal");
    $("authEmail").focus();
  });

  // ---------- mode picker ----------
  var TAGLINES = {
    buy: "Buying? Scan their cards, offer a % of market, done.",
    sell: "Selling? Scan it or pick from your stock, set your price.",
    trade: "Trading? Scan what you get and what you give — cash evens it out.",
    collection: "Your binders, wishlist and what it's all worth.",
  };
  function setMode(mode) {
    if (mode !== state.mode && state.deal.length &&
        mode !== "collection" && state.mode !== "collection") {
      if (!window.confirm("Switching modes clears the current deal. OK?")) return;
      state.deal = [];
    }
    state.mode = mode;
    Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (el) {
      var on = el.dataset.mode === mode;
      el.classList.toggle("sel", on);
      el.setAttribute("aria-checked", on ? "true" : "false");
    });
    $("modeTagline").textContent = TAGLINES[mode];
    $("sideToggle").classList.toggle("hidden", mode !== "trade");
    if (mode === "sell") state.side = "give";
    if (mode === "buy") state.side = "get";
    renderSellFrom();
    renderDealBar();
    if (mode === "collection") { renderDashboard(); show("dash"); }
    else if (current === "dash") show("home");
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (el) {
    el.addEventListener("click", function () { setMode(el.dataset.mode); });
  });
  function setSide(side) {
    state.side = side === "give" ? "give" : "get";
    Array.prototype.forEach.call(document.querySelectorAll("[data-side]"), function (el) {
      var on = el.dataset.side === state.side;
      el.classList.toggle("sel", on);
      el.setAttribute("aria-checked", on ? "true" : "false");
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-side]"), function (el) {
    el.addEventListener("click", function () { setSide(el.dataset.side); });
  });

  // ---------- scan / search ----------
  function setGame(game) {
    state.game = game === "onepiece" ? "onepiece" : "pokemon";
    Array.prototype.forEach.call(document.querySelectorAll("[data-game]"), function (el) {
      el.setAttribute("aria-checked", el.dataset.game === state.game ? "true" : "false");
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-game]"), function (el) {
    el.addEventListener("click", function () { setGame(el.dataset.game); });
  });

  function downscale(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var max = 900;
        var scale = Math.min(1, max / Math.max(img.width, img.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Couldn't read that photo.")); };
      img.src = url;
    });
  }

  async function onPhoto(ev) {
    var file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    try {
      loading($("identifyMsg"), "Reading your card…");
      var dataUrl = await downscale(file);
      $("photoPreview").innerHTML =
        '<div class="preview"><img alt="Your card photo" src="' + dataUrl + '">' +
        '<div class="muted small">Got it. Identifying the card…</div></div>';
      var t0 = Date.now();
      var tick = setInterval(function () {
        var s = Math.round((Date.now() - t0) / 1000);
        loading($("identifyMsg"), "Reading your card… " + s + "s" +
          (s > 8 ? " — almost there, or type name/number below" : ""));
      }, 1000);
      var ctrl = new AbortController();
      var abortT = setTimeout(function () { ctrl.abort(); }, 30000);
      var d;
      try {
        d = await api("/api/identify", {
          method: "POST", body: JSON.stringify({ image: dataUrl }),
          signal: ctrl.signal,
        });
      } finally { clearInterval(tick); clearTimeout(abortT); }
      if (d.card && d.card.name) {
        state.identified = d.card;
        setGame(d.card.game);
        var conf = d.card.confidence != null
          ? " · " + Math.round(d.card.confidence * 100) + "% sure" : "";
        $("identifyNote").innerHTML =
          '<div class="notice ok">Looks like ' + esc(d.card.name) +
          (d.card.number ? " " + esc(d.card.number) : "") +
          (d.card.set ? " (" + esc(d.card.set) + ")" : "") + esc(conf) +
          ". Confirm the exact match.</div>";
        notice($("identifyMsg"), "");
        var q = d.query || [d.card.name, d.card.number].filter(Boolean).join(" ");
        $("manualQuery").value = q;
        searchMarket(q, d.queries);
      } else {
        $("photoPreview").innerHTML = "";
        notice($("identifyMsg"),
          (d.error || "Couldn't read that one.") +
          " Type the name and number below and search — same market, same flow.", "err");
        $("manualQuery").focus();
      }
    } catch (e) {
      $("photoPreview").innerHTML = "";
      notice($("identifyMsg"), e.message + " Type the name and number below instead.", "err");
    }
  }
  $("photoInput").addEventListener("change", onPhoto);
  $("uploadInput").addEventListener("change", onPhoto);

  function manualSearch() {
    var q = $("manualQuery").value.trim();
    if (!q) { notice($("identifyMsg"), "Type a card name (number helps a lot).", "err"); return; }
    state.identified = null;
    $("identifyNote").innerHTML = "";
    searchMarket(q);
  }
  $("manualBtn").addEventListener("click", manualSearch);
  $("manualQuery").addEventListener("keydown", function (e) {
    if (e.key === "Enter") manualSearch();
  });
  $("backToHome").addEventListener("click", function () { show("home"); });

  // Sell straight from stock: tap an owned card, it joins the deal at market.
  function renderSellFrom() {
    var box = $("sellFromBox");
    var showBox = state.mode === "sell" && state.user && state.items.length > 0;
    box.classList.toggle("hidden", !showBox);
    if (!showBox) return;
    $("sellFromList").innerHTML = '<div class="inv">' + state.items.map(function (it) {
      return '<div class="item">' +
        (it.image ? '<img alt="" src="' + esc(it.image) + '">' : "") +
        '<div><div class="nm">' + esc(it.name) + "</div>" +
        '<div class="meta">' + esc(it.set || "") + (it.number ? " · " + esc(it.number) : "") +
        "<br>" + esc(it.condition) + " · qty " + esc(it.quantity) +
        " · " + esc(binderName(it.collection)) + "</div>" +
        '<div class="nums">Cost ' + money(it.costBasisPer) +
        (it.marketPrice != null ? " · Market " + money(it.marketPrice) : "") + "</div>" +
        '<div class="acts"><button type="button" class="btn ghost" data-sell-item="' +
        esc(it.id) + '">Add to sell deal</button></div></div></div>';
    }).join("") + "</div>";
    Array.prototype.forEach.call(
      $("sellFromList").querySelectorAll("[data-sell-item]"), function (el) {
        el.addEventListener("click", function () { addOwnedToDeal(el.dataset.sellItem); });
      });
  }
  function addOwnedToDeal(itemId) {
    var it = state.items.find(function (x) { return x.id === itemId; });
    if (!it) return;
    state.source = it.collection || "inventory";
    pushLine({
      side: "give",
      card: {
        productId: it.productId, game: it.game, name: it.name, set: it.set,
        number: it.number, variant: it.variant || "", image: it.image,
        url: it.url, marketPrice: it.marketPrice,
      },
      condition: it.condition, quantity: 1,
      pricePer: it.marketPrice != null ? it.marketPrice : (it.costBasisPer || 0),
      market: it.marketPrice,
    });
    renderDeal(); show("deal");
  }

  // ---------- review: matches, recent solds, offer ----------
  async function searchMarket(query, queries) {
    show("card");
    $("matchBox").classList.remove("hidden");
    $("matches").innerHTML = '<div class="notice"><span class="spin"></span>Searching TCGplayer…</div>';
    $("cardMarket").classList.add("hidden");
    try {
      var qs = (queries && queries.length ? queries : [query]).slice(0, 5);
      $("matches").innerHTML = '<div class="notice"><span class="spin"></span>Loading all possibilities (' + qs.length + ' searches)…</div>';
      var settled = await Promise.allSettled(qs.map(function (q) {
        return api("/api/tcgplayer?game=" + encodeURIComponent(state.game) +
          "&q=" + encodeURIComponent(q));
      }));
      var seen = {}, merged = [];
      settled.forEach(function (r) {
        if (r.status !== "fulfilled") return;
        (r.value.products || []).forEach(function (p) {
          var k = p.id || (p.name + "|" + p.set + "|" + p.number);
          if (!seen[k]) { seen[k] = 1; merged.push(p); }
        });
      });
      // Exact number matches first, then priced, then the rest.
      var num = state.identified && state.identified.number;
      merged.sort(function (a, b) {
        var an = num && a.number === num ? 0 : 1, bn = num && b.number === num ? 0 : 1;
        if (an !== bn) return an - bn;
        return (b.marketPrice != null) - (a.marketPrice != null);
      });
      state.matches = merged.slice(0, 24);
      if (!state.matches.length) {
        $("matches").innerHTML =
          '<div class="notice err">No TCGplayer matches for “' + esc(query) +
          '”. Go back and check the spelling, or add the card number.</div>';
        return;
      }
      state.selected = null;
      $("cardMarket").classList.add("hidden");
      $("matchBox").classList.remove("hidden");
      renderMatches();
      window.scrollTo(0, 0);
    } catch (e) {
      $("matches").innerHTML = '<div class="notice err">' + esc(e.message) + "</div>";
    }
  }

  function renderMatches() {
    $("matchBox").classList.toggle("hidden", !state.matches.length);
    $("matches").innerHTML = state.matches.map(function (p, i) {
      return '<button type="button" class="match' +
        (state.selected && state.selected.id === p.id ? " sel" : "") +
        '" data-i="' + i + '" aria-label="See prices and activity for ' + esc(p.name) + '">' +
        (p.image ? '<img alt="" src="' + esc(p.image) + '">' : "") +
        '<div class="nm">' + esc(p.name) + "</div>" +
        '<div class="st">' + esc(p.set || "") + (p.number ? " · " + esc(p.number) : "") +
        '<div class="tap-hint">Tap for prices &amp; activity ›</div></div>' +
        '<div class="pr">' + (p.marketPrice != null ? money(p.marketPrice) + " market" : "No market price") + "</div>" +
        "</button>";
    }).join("");
    Array.prototype.forEach.call($("matches").querySelectorAll(".match"), function (el) {
      el.addEventListener("click", function () { selectMatch(Number(el.dataset.i)); });
    });
  }

  // ---------- detail: tap a possibility -> prices + activity by place ----------
  var GRADES = ["Raw", "Near Mint", "Lightly Played", "Moderately Played",
    "Heavily Played", "Damaged",
    "PSA 10", "PSA 9", "PSA 8", "BGS 10", "BGS 9.5", "BGS 9"];
  function isGraded(g) { return /^(PSA|BGS) /.test(g || ""); }
  function gradeSource(g) {
    if (/^PSA /.test(g || "")) return "psa";
    if (/^BGS /.test(g || "")) return "beckett";
    return null;
  }
  function ebayUrl(query, sold) {
    return "https://www.ebay.com/sch/i.html?_nkw=" + encodeURIComponent(query) +
      (sold ? "&LH_Sold=1&LH_Complete=1" : "&LH_BIN=1") + "&_sop=13&_ipg=60";
  }
  function cardQuery(p, extra) {
    var gameWord = state.game === "onepiece" ? "one piece" : "pokemon";
    return [gameWord, p.name.replace(/\s*\([^)]*\)\s*$/, ""), p.number, extra]
      .filter(Boolean).join(" ");
  }
  function renderGradeChips() {
    $("gradeChips").innerHTML = GRADES.map(function (g) {
      return '<button type="button" data-grade="' + esc(g) + '"' +
        (state.grade === g ? ' class="sel"' : "") + ">" + esc(g) + "</button>";
    }).join("");
    Array.prototype.forEach.call($("gradeChips").querySelectorAll("[data-grade]"),
      function (el) {
        el.addEventListener("click", function () { setGrade(el.dataset.grade); });
      });
  }
  function setGrade(g) {
    state.grade = g;
    $("fCondition").value = g;
    renderGradeChips();
    var src = gradeSource(g);
    // No extra clicks: tapping a grade opens its Activity right below.
    // Graded -> PSA/Beckett tab; Raw/condition -> TCGplayer sales.
    state.actTab = src || "tcgplayer";
    if (state.selected && state.marketRaw) {
      renderMarket(state.selected, state.marketRaw);
      renderPresets();
      applyDefaultOffer();
      if (src) {
        // Show loading in the panel now; exact-grade sales replace it.
        state.actNotes[src] = "Loading " + g + " sales…";
        renderActivity();
        loadGradedActivity(state.selected, g);
      }
    } else {
      renderActivity();
    }
    var panel = $("actPanel");
    if (panel) {
      var r = panel.getBoundingClientRect();
      if (r.top > window.innerHeight - 120) {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }
  $("fCondition").addEventListener("change", function () {
    if (GRADES.indexOf($("fCondition").value) >= 0) setGrade($("fCondition").value);
  });
  $("backToMatches").addEventListener("click", function () {
    $("cardMarket").classList.add("hidden");
    $("matchBox").classList.remove("hidden");
    renderMatches();
    window.scrollTo(0, 0);
  });

  async function selectMatch(i) {
    var p = state.matches[i];
    if (!p) return;
    state.selected = p;
    state.estimate = null;
    state.pct = null;
    state.actTab = "all";
    state.activity = [];
    state.actNotes = {};
    state.actLinks = {};
    state.marketRaw = null;
    // A scanned slab starts on its grade; anything else starts Near Mint.
    var slab = state.identified && state.identified.graded
      ? String(state.identified.graded).toUpperCase()
          .replace(/^BECKETT/, "BGS").replace(/\s+/g, " ").trim()
      : null;
    state.grade = GRADES.indexOf(slab) >= 0 ? slab : "Near Mint";
    state.actTab = gradeSource(state.grade) || "tcgplayer";
    $("fCondition").value = state.grade;
    // One obvious path: possibilities list -> this detail screen.
    $("matchBox").classList.add("hidden");
    $("cardMarket").classList.remove("hidden");
    window.scrollTo(0, 0);
    $("marketCard").innerHTML =
      '<div class="card-head">' +
      (p.image ? '<img alt="" src="' + esc(p.image) + '">' : "") +
      '<div><div class="nm">' + esc(p.name) + "</div>" +
      '<div class="muted small">' + esc(p.set || "") +
      (p.number ? " · " + esc(p.number) : "") +
      (p.rarity ? " · " + esc(p.rarity) : "") + "</div>" +
      (p.marketPrice != null
        ? '<div class="muted small">TCGplayer market ' + money(p.marketPrice) +
          (p.lowestPrice != null ? " · lowest " + money(p.lowestPrice) : "") +
          (p.listings != null ? " · " + esc(p.listings) + " listings" : "") + "</div>"
        : "") +
      "</div></div>";
    renderGradeChips();
    renderDestChips();
    renderActTabs();
    $("actTitle").textContent = "Activity · " + state.grade;
    $("actSummary").textContent = "";
    $("salesChart").innerHTML = "";
    $("activityList").innerHTML =
      '<div class="notice"><span class="spin"></span>Loading activity…</div>';
    $("sources").innerHTML =
      '<div class="notice"><span class="spin"></span>Pulling TCGplayer, eBay, PriceCharting, PSA and Beckett…</div>';
    $("estimate").innerHTML = "";
    notice($("logMsg"), "");
    $("fVariant").value =
      (state.identified && state.identified.variant) || p.variant || "";
    $("fQty").value = 1;

    var query = [p.name, p.number].filter(Boolean).join(" ");
    var pcQuery = [p.name, p.number, p.set].filter(Boolean).join(" ");
    var results = await Promise.allSettled([
      p.id ? api("/api/tcgplayer?id=" + encodeURIComponent(p.id))
           : Promise.reject(new Error("no product id")),
      api("/api/ebay?game=" + encodeURIComponent(state.game) + "&q=" + encodeURIComponent(query)),
      api("/api/inventory?action=pricecharting&q=" + encodeURIComponent(pcQuery)),
      api("/api/ebay?game=" + encodeURIComponent(state.game) + "&q=" +
        encodeURIComponent(query + " " + (gradeSource(state.grade) === "psa" ? state.grade : "PSA 10"))),
      api("/api/ebay?game=" + encodeURIComponent(state.game) + "&q=" +
        encodeURIComponent(query + " " + (gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5"))),
    ]);
    if (state.selected !== p) return;
    state.marketRaw = results;
    renderMarket(p, results);
    renderPresets();
    applyDefaultOffer();
  }

  // Extra eBay pull when the exact grade changes (PSA 9, BGS 10…).
  async function loadGradedActivity(p, grade) {
    var src = gradeSource(grade);
    if (!src) return;
    var query = [p.name, p.number, grade].filter(Boolean).join(" ");
    try {
      var ebay = await api("/api/ebay?game=" + encodeURIComponent(state.game) +
        "&q=" + encodeURIComponent(query));
      if (state.selected !== p || state.grade !== grade) return;
      state.activity = state.activity.filter(function (a) { return a.source !== src; });
      (ebay.sales || []).forEach(function (s) {
        state.activity.push({
          source: src, grade: grade, date: s.date || null, price: s.price,
          what: grade + " · eBay sold", type: "Sale", url: s.url || ebay.url,
        });
      });
      (ebay.listings || []).forEach(function (s) {
        state.activity.push({
          source: src, grade: grade, date: s.endDate || null, price: s.price,
          what: s.title || grade, type: "For sale on eBay", url: s.url || ebay.activeUrl,
        });
      });
      state.actNotes[src] = ebay.sales && ebay.sales.length ? ""
        : ("eBay won't let apps read " + grade + " SOLD prices free — tap the big eBay SOLD button below for exact sales." +
           ((ebay.listings || []).length
             ? " Live listings for sale are in the list."
             : ebay.configured
               ? " No live listings came back."
               : " Add a free eBay developer key (EBAY_CLIENT_ID / EBAY_CLIENT_SECRET in Vercel) and live listings show here automatically."));
      renderActivity();
    } catch (e) { /* links below still work */ }
  }

  function sourceRow(title, amt, sub) {
    return '<div class="source"><div><h3>' + esc(title) + "</h3>" +
      (sub ? '<div class="sub">' + sub + "</div>" : "") + "</div>" +
      (amt != null ? '<div class="amt">' + money(amt) + "</div>" : "") + "</div>";
  }

  var ACT_TABS = [
    ["all", "All"], ["tcgplayer", "TCGplayer"], ["ebay", "eBay"],
    ["pricecharting", "PriceCharting"], ["psa", "PSA"], ["beckett", "Beckett"],
  ];
  function renderActTabs() {
    $("actTabs").innerHTML = ACT_TABS.map(function (t) {
      return '<button type="button" data-tab="' + t[0] + '"' +
        (state.actTab === t[0] ? ' class="sel"' : "") + ">" + t[1] + "</button>";
    }).join("");
    Array.prototype.forEach.call($("actTabs").querySelectorAll("[data-tab]"),
      function (el) {
        el.addEventListener("click", function () {
          state.actTab = el.dataset.tab;
          renderActTabs();
          renderActivity();
        });
      });
  }
  function fmtDate(d) {
    if (!d) return "Current";
    var s = String(d).slice(0, 10);
    var dt = new Date(s + "T12:00:00");
    return isNaN(dt) ? s : dt.toLocaleDateString("en-US",
      { month: "short", day: "numeric", year: "numeric" });
  }
  // Rows for the open tab, filtered to the tapped grade where data allows.
  function activityRows() {
    var tab = state.actTab, g = state.grade;
    var rows = state.activity.filter(function (a) {
      return tab === "all" || a.source === tab;
    });
    if ((tab === "psa" || tab === "beckett") && isGraded(g)) {
      // Only sales for the exact tapped grade (PSA 9 ≠ PSA 10 rows).
      rows = rows.filter(function (a) { return a.grade === g; });
    }
    if (tab === "tcgplayer" && g !== "Raw" && !isGraded(g)) {
      var match = rows.filter(function (a) { return a.condition === g; });
      if (match.length) rows = match;
    }
    return rows.slice().sort(function (a, b) {
      return String(b.date || "9999").localeCompare(String(a.date || "9999"));
    });
  }
  // Compact last-sales chart (real dated sales only; no invented points).
  function renderSalesChart(rows) {
    var box = $("salesChart"), sum = $("actSummary");
    if (!box) return;
    var pts = rows.filter(function (a) {
      return a.date && a.price != null && isFinite(a.price);
    }).slice().sort(function (a, b) {
      return String(a.date).localeCompare(String(b.date));
    });
    var tabName = { all: "all places", tcgplayer: "TCGplayer", ebay: "eBay",
      pricecharting: "PriceCharting", psa: "PSA", beckett: "Beckett" }[state.actTab];
    $("actTitle").textContent = "Activity · " + state.grade;
    if (!pts.length) {
      box.innerHTML = '<div class="chart-note">No dated ' + esc(state.grade) +
        " sales came back from " + esc(tabName) +
        " to chart — see the notes and links below.</div>";
      sum.textContent = "";
      return;
    }
    var prices = pts.map(function (a) { return Number(a.price); });
    var last = pts[pts.length - 1];
    var med = median(prices);
    sum.innerHTML = "Last " + money(last.price) + " · " + esc(fmtDate(last.date)) +
      "<br>" + pts.length + " sales · median " + money(med);
    var W = 340, H = 118, L = 44, R = 8, T = 10, B = 20;
    var min = Math.min.apply(null, prices), max = Math.max.apply(null, prices);
    if (min === max) { min *= 0.9; max *= 1.1; }
    var pad = (max - min) * 0.12; min -= pad; max += pad;
    var t0 = new Date(String(pts[0].date).slice(0, 10) + "T12:00:00").getTime();
    var t1 = new Date(String(last.date).slice(0, 10) + "T12:00:00").getTime();
    function X(a) {
      var t = new Date(String(a.date).slice(0, 10) + "T12:00:00").getTime();
      return t1 > t0 ? L + (t - t0) / (t1 - t0) * (W - L - R) : (L + W - R) / 2;
    }
    function Y(v) { return T + (1 - (v - min) / (max - min)) * (H - T - B); }
    var coords = pts.map(function (a) {
      return X(a).toFixed(1) + "," + Y(Number(a.price)).toFixed(1);
    });
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Last ' +
      esc(state.grade) + " sales chart, " + pts.length + ' sales">';
    svg += '<text class="axis" x="0" y="' + (Y(max - pad) + 3) + '">' + money(max - pad) + "</text>";
    svg += '<text class="axis" x="0" y="' + (Y(min + pad) + 3) + '">' + money(min + pad) + "</text>";
    if (pts.length > 1) {
      svg += '<polygon class="ar" points="' + L + "," + (H - B) + " " +
        coords.join(" ") + " " + (W - R) + "," + (H - B) + '"/>';
      svg += '<polyline class="ln" points="' + coords.join(" ") + '"/>';
    }
    pts.forEach(function (a) {
      svg += '<circle class="pt" r="3" cx="' + X(a).toFixed(1) + '" cy="' +
        Y(Number(a.price)).toFixed(1) + '"><title>' + esc(fmtDate(a.date)) +
        " · " + money(a.price) + "</title></circle>";
    });
    svg += '<text class="axis" x="' + L + '" y="' + (H - 5) + '">' +
      esc(fmtDate(pts[0].date)) + "</text>";
    svg += '<text class="axis" text-anchor="end" x="' + (W - R) + '" y="' +
      (H - 5) + '">' + esc(fmtDate(last.date)) + "</text></svg>";
    box.innerHTML = svg;
  }
  function renderActivity() {
    renderActTabs();
    var tab = state.actTab;
    var rows = activityRows();
    renderSalesChart(rows);
    var html = "";
    if (tab !== "all" && state.actNotes[tab] && !rows.length) {
      html += '<div class="notice">' + esc(state.actNotes[tab]) + "</div>";
    }
    if (tab === "all") {
      ["ebay", "pricecharting", "psa", "beckett"].forEach(function (k) {
        if (state.actNotes[k] &&
            !state.activity.some(function (a) { return a.source === k; })) {
          html += '<div class="notice">' + esc(state.actNotes[k]) + "</div>";
        }
      });
    }
    html += rows.map(function (a) {
      var srcName = { tcgplayer: "TCGplayer", ebay: "eBay",
        pricecharting: "PriceCharting", psa: "PSA", beckett: "Beckett" }[a.source];
      return '<div class="act-row"><div>' +
        '<div class="what">' + esc(srcName) + " · " + esc(a.type || "Sale") +
        (a.what ? " · " + esc(a.what) : "") + "</div>" +
        '<div class="when">' + esc(fmtDate(a.date)) +
        (a.url ? ' · <a href="' + esc(a.url) + '" target="_blank" rel="noopener">View ›</a>' : "") +
        "</div></div>" +
        '<div class="amt">' + money(a.price) + "</div></div>";
    }).join("");
    if (!rows.length && tab === "all") {
      html += '<div class="notice">No sales came back from any place yet — use the links below.</div>';
    }
    var links = tab === "all"
      ? [].concat(state.actLinks.ebay || [], state.actLinks.pricecharting || [],
          state.actLinks.psa || [], state.actLinks.beckett || [],
          state.actLinks.tcgplayer || [])
      : (state.actLinks[tab] || []);
    if (links.length) {
      html += '<div class="src-links">' + links.map(function (l) {
        return '<a href="' + esc(l.url) + '" target="_blank" rel="noopener">' +
          esc(l.label) + " ›</a>";
      }).join("") + "</div>";
    }
    $("activityList").innerHTML = html;
  }

  function renderMarket(p, results) {
    var tcgR = results[0], ebayR = results[1], pcR = results[2];
    var psaR = results[3], bgsR = results[4];
    var values = [];
    var html = "";
    state.activity = [];
    state.actNotes = {};
    state.actLinks = {
      tcgplayer: p.url ? [{ label: "TCGplayer card page", url: p.url }] : [],
      ebay: [
        { label: "▶ eBay SOLD prices", url: ebayUrl(cardQuery(p), true) },
        { label: "▶ eBay listings for sale", url: ebayUrl(cardQuery(p), false) },
      ],
      psa: [
        { label: "▶ eBay " + (gradeSource(state.grade) === "psa" ? state.grade : "PSA 10") + " SOLD prices", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "psa" ? state.grade : "PSA 10"), true) },
        { label: "▶ eBay " + (gradeSource(state.grade) === "psa" ? state.grade : "PSA 10") + " listings for sale", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "psa" ? state.grade : "PSA 10"), false) },
      ],
      beckett: [
        { label: "eBay Beckett sold", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5"), true) },
        { label: "eBay Beckett listings", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5"), false) },
      ],
      pricecharting: [],
    };

    // TCGplayer: market + every recent sale returned.
    var tcg = tcgR.status === "fulfilled" ? tcgR.value : null;
    var sales = (tcg && tcg.sales) || [];
    var nmMedian = tcg && tcg.history ? tcg.history.nearMint30dMedian : null;
    sales.forEach(function (s) {
      state.activity.push({
        source: "tcgplayer", condition: s.condition || null,
        date: s.date || null, price: s.price,
        what: [s.condition, s.variant, s.quantity > 1 ? "qty " + s.quantity : "",
          s.shipping ? "+ " + money(s.shipping) + " ship" : ""]
          .filter(Boolean).join(" · "),
        type: "Sale", url: p.url,
      });
    });
    var tcgSub = [];
    if (p.marketPrice != null) {
      tcgSub.push("Market price" +
        (p.lowestPrice != null ? " · lowest listing " + money(p.lowestPrice) : ""));
      if (!isGraded(state.grade)) {
        values.push({ label: "TCGplayer market", value: p.marketPrice });
      }
    }
    if (sales.length) {
      tcgSub.push(sales.length + " recent sales in Activity below");
    }
    if (nmMedian != null) {
      tcgSub.push("30-day Near Mint median " + money(nmMedian) +
        " (" + esc(tcg.history.nearMint30dCount) + " sales)");
    }
    if (p.marketPrice == null && !sales.length) {
      tcgSub.push("No TCGplayer price came back.");
      state.actNotes.tcgplayer = "No TCGplayer sales came back for this card.";
    }
    html += sourceRow("TCGplayer", p.marketPrice, tcgSub.join("<br>"));

    // eBay raw sold.
    var ebay = ebayR.status === "fulfilled" ? ebayR.value : null;
    var ebayAmt = null, ebaySub = [];
    if (ebay && ebay.sales && ebay.sales.length) {
      var ebayMedian = median(ebay.sales.map(function (s) { return s.price; }));
      ebayAmt = ebay.sales[0].price;
      ebay.sales.forEach(function (s) {
        state.activity.push({
          source: "ebay", grade: "Raw", date: s.date || null, price: s.price,
          what: s.title || "Raw", type: "Sold", url: s.url || ebay.url,
        });
      });
      ebaySub.push(ebay.sales.length + " recent sales in Activity below");
      if (ebayMedian != null) {
        ebaySub.push("Median of " + ebay.sales.length + " recent sales: " + money(ebayMedian));
        if (!isGraded(state.grade)) {
          values.push({ label: "eBay sold median", value: ebayMedian });
        }
      }
    } else if (ebay && ebay.blocked) {
      ebaySub.push("Sold prices blocked in-app — tap eBay sold in Activity.");
      state.actNotes.ebay =
        "eBay won't let apps read SOLD prices free — tap the big eBay SOLD button below. Raw prices/chart above are TCGplayer.";
    } else {
      ebaySub.push("No eBay sold listings came back.");
      state.actNotes.ebay = "No eBay sold listings came back.";
    }
    html += sourceRow("eBay sold", ebayAmt, ebaySub.join("<br>"));

    // PriceCharting.
    var pc = pcR.status === "fulfilled" ? pcR.value : null;
    var pcAmt = null, pcSub = [];
    if (pc && pc.searchUrl) {
      state.actLinks.pricecharting = [{ label: "PriceCharting", url: pc.searchUrl }];
    }
    if (pc && pc.product && (pc.product.ungraded != null || pc.product.graded != null)) {
      pcAmt = isGraded(state.grade) && pc.product.graded != null
        ? pc.product.graded : pc.product.ungraded;
      if (pc.product.ungraded != null) {
        pcSub.push("Ungraded " + money(pc.product.ungraded));
        state.activity.push({ source: "pricecharting", date: null,
          price: pc.product.ungraded, what: "Ungraded price", type: "Price",
          url: pc.searchUrl });
        if (!isGraded(state.grade)) {
          values.push({ label: "PriceCharting ungraded", value: pc.product.ungraded });
        }
      }
      if (pc.product.graded != null) {
        pcSub.push("Graded " + money(pc.product.graded));
        state.activity.push({ source: "pricecharting", date: null,
          price: pc.product.graded, what: "Graded price", type: "Price",
          url: pc.searchUrl });
        if (isGraded(state.grade)) {
          values.push({ label: "PriceCharting graded", value: pc.product.graded });
        }
      }
      if (pc.product.bgs10 != null) {
        pcSub.push("BGS 10 " + money(pc.product.bgs10));
        state.activity.push({ source: "beckett", date: null,
          price: pc.product.bgs10, what: "PriceCharting BGS 10 price",
          type: "Price", url: pc.searchUrl });
      }
      if (pc.product.salesVolume != null) {
        pcSub.push(esc(pc.product.salesVolume) + " sales/yr on PriceCharting");
      }
    } else if (pc && pc.needsToken) {
      pcSub.push("Live prices need a paid PriceCharting token — tap through for now.");
      state.actNotes.pricecharting =
        "PriceCharting live prices need a paid subscription token — tap through to see its prices and sales.";
    } else {
      pcSub.push(esc((pc && pc.message) || "No PriceCharting price came back."));
      state.actNotes.pricecharting =
        (pc && pc.message) || "No PriceCharting price came back.";
    }
    html += sourceRow("PriceCharting", pcAmt, pcSub.join("<br>"));

    // PSA / Beckett graded activity (real eBay graded sales when returned).
    [["psa", psaR, "PSA", gradeSource(state.grade) === "psa" ? state.grade : "PSA 10"],
     ["beckett", bgsR, "Beckett", gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5"]]
    .forEach(function (cfg) {
      var key = cfg[0], r = cfg[1], label = cfg[2], grade = cfg[3];
      var d = r && r.status === "fulfilled" ? r.value : null;
      var amt = null, sub = [];
      if (d && d.sales && d.sales.length) {
        amt = d.sales[0].price;
        d.sales.forEach(function (s) {
          state.activity.push({
            source: key, grade: grade, date: s.date || null, price: s.price,
            what: s.title || grade, type: "Sold", url: s.url || d.url,
          });
        });
        var med = median(d.sales.map(function (s) { return s.price; }));
        sub.push(d.sales.length + " " + grade + " sales in Activity below");
        if (med != null) {
          sub.push("Median " + money(med));
          if (state.grade === grade) {
            values.push({ label: label + " eBay sold median", value: med });
          }
        }
      } else if (d && d.blocked) {
        (d.listings || []).forEach(function (s) {
          state.activity.push({
            source: key, grade: grade, date: s.endDate || null, price: s.price,
            what: s.title || grade, type: "For sale on eBay", url: s.url || d.activeUrl,
          });
        });
        if ((d.listings || []).length) {
          amt = Math.min.apply(null, d.listings.map(function (s) { return s.price; }));
          sub.push(d.listings.length + " live eBay listings in Activity · lowest " + money(amt));
        }
        sub.push(grade + " SOLD prices: tap the big eBay SOLD button in Activity.");
        state.actNotes[key] = "eBay won't let apps read " + grade +
          " SOLD prices free — tap the big eBay SOLD button below for exact sales." +
          ((d.listings || []).length ? " Live listings for sale are in the list."
            : d.configured ? "" : " Free eBay developer key in Vercel (EBAY_CLIENT_ID / EBAY_CLIENT_SECRET) turns on live listings here.");
      } else {
        sub.push("No " + grade + " sales came back.");
        state.actNotes[key] = "No " + grade + " eBay sales came back.";
      }
      html += sourceRow(label + " (" + grade + ")", amt, sub.join("<br>"));
    });

    $("sources").innerHTML = html;
    state.estimate = median(values.map(function (v) { return v.value; }));
    $("estimate").innerHTML = state.estimate != null
      ? '<div class="estimate"><div><div class="muted small">Market estimate · ' +
        esc(state.grade) + "</div>" +
        '<div class="muted small">Median of ' +
        esc(values.map(function (v) { return v.label; }).join(", ")) + "</div></div>" +
        '<div class="amt">' + money(state.estimate) + "</div></div>"
      : '<div class="notice">No ' + esc(state.grade) +
        ' price came back from any place, so no estimate — check Activity links and enter the real number yourself.</div>';
    renderActivity();
  }

  // % offer presets depend on which side of the deal this card joins.
  function presetList() {
    if (state.side === "get") {
      return state.mode === "trade"
        ? [{ pct: 80, label: "80% trade" }, { pct: 70, label: "70% cash" },
           { pct: 90, label: "90%" }, { pct: 100, label: "100%" }]
        : [{ pct: 70, label: "70% cash" }, { pct: 80, label: "80% trade" },
           { pct: 60, label: "60%" }, { pct: 90, label: "90%" },
           { pct: 100, label: "100%" }];
    }
    return [{ pct: 100, label: "100% market" }, { pct: 90, label: "90%" },
            { pct: 110, label: "110%" }, { pct: 80, label: "80% trade" }];
  }
  function renderPresets() {
    var getting = state.side === "get";
    $("offerTitle").textContent = state.mode === "trade"
      ? (getting ? "Value it at (you get)" : "Value it at (you give)")
      : getting ? "Your offer" : "Your price";
    $("fPriceLabel").textContent = getting
      ? "Offer ($ per card you pay)" : "Price ($ per card you get)";
    $("presets").innerHTML = presetList().map(function (pr) {
      return '<button type="button" data-pct="' + pr.pct + '"' +
        (state.pct === pr.pct ? ' class="sel"' : "") + ">" + esc(pr.label) + "</button>";
    }).join("") +
      '<span class="pct-custom"><input id="pctCustom" type="number" min="0" step="1" ' +
      'inputmode="numeric" placeholder="Custom"> %</span>';
    Array.prototype.forEach.call($("presets").querySelectorAll("[data-pct]"), function (el) {
      el.addEventListener("click", function () { applyPct(Number(el.dataset.pct)); });
    });
    $("pctCustom").addEventListener("change", function () {
      var v = Number($("pctCustom").value);
      if (isFinite(v) && v >= 0) applyPct(v);
    });
  }
  function applyPct(pct) {
    state.pct = pct;
    renderPresets();
    var price = offerPrice(state.estimate, pct, $("fRound").value);
    if (price == null) {
      notice($("logMsg"), "No market estimate to take a % of — type the price.", "err");
      return;
    }
    notice($("logMsg"), "");
    $("fPrice").value = price.toFixed(2);
  }
  function applyDefaultOffer() {
    // Vendor defaults: buy at 70% cash, trade-get at 80%, sell/give at market.
    var pct = state.side === "get" ? (state.mode === "trade" ? 80 : 70) : 100;
    if (state.estimate != null) applyPct(pct);
    else { state.pct = null; $("fPrice").value = ""; }
  }
  $("fRound").addEventListener("change", function () {
    if (state.pct != null) applyPct(state.pct);
  });
  $("fPrice").addEventListener("input", function () {
    state.pct = null;
    Array.prototype.forEach.call($("presets").querySelectorAll("[data-pct]"), function (el) {
      el.classList.remove("sel");
    });
  });

  function currentLine() {
    var p = state.selected;
    if (!p) return null;
    var price = Number($("fPrice").value);
    if ($("fPrice").value === "" || !isFinite(price) || price < 0) return null;
    return {
      side: state.side,
      card: {
        productId: p.id, game: state.game, name: p.name, set: p.set,
        number: p.number, variant: $("fVariant").value.trim(),
        image: p.image, url: p.url,
        marketPrice: state.estimate != null ? state.estimate : p.marketPrice,
      },
      condition: $("fCondition").value,
      quantity: Math.max(1, Math.floor(Number($("fQty").value) || 1)),
      pricePer: round2(price),
      market: state.estimate != null ? state.estimate : p.marketPrice,
    };
  }
  function pushLine(line) {
    var dupe = state.deal.find(function (l) {
      return l.side === line.side &&
        l.card.productId && l.card.productId === line.card.productId &&
        l.condition === line.condition &&
        (l.card.variant || "") === (line.card.variant || "") &&
        l.pricePer === line.pricePer;
    });
    if (dupe) dupe.quantity += line.quantity;
    else state.deal.push(line);
    renderDealBar();
  }
  function addCurrent(scanNext) {
    if (!state.selected) { notice($("logMsg"), "Pick the exact card first.", "err"); return; }
    var line = currentLine();
    if (!line) {
      notice($("logMsg"), "Enter the price — that's what the deal math runs on.", "err");
      $("fPrice").focus();
      return;
    }
    pushLine(line);
    notice($("logMsg"), "");
    state.selected = null; state.matches = []; state.identified = null;
    $("manualQuery").value = "";
    $("photoPreview").innerHTML = "";
    $("identifyNote").innerHTML = "";
    if (scanNext) show("home");
    else { renderDeal(); show("deal"); }
  }
  $("addToDealBtn").addEventListener("click", function () { addCurrent(false); });
  $("addScanNextBtn").addEventListener("click", function () { addCurrent(true); });

  // Vendor quick-add: search/scan -> detail -> straight into profile
  // inventory, show stash, or a binder. No deal checkout needed.
  function renderDestChips() {
    var box = $("destChips");
    if (!box) return;
    box.innerHTML = allBinders().map(function (b) {
      return '<button type="button" data-dest="' + esc(b.id) + '"' +
        (state.dest === b.id ? ' class="sel"' : "") + ">" + esc(b.name) + "</button>";
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("[data-dest]"), function (el) {
      el.addEventListener("click", function () {
        state.dest = el.dataset.dest;
        renderDestChips();
      });
    });
  }
  async function quickAdd() {
    if (!state.selected) { notice($("logMsg"), "Pick the exact card first.", "err"); return; }
    if (!state.user) {
      notice($("logMsg"), "Create your profile first — then this saves to your inventory.", "err");
      show("home");
      var gate = $("profileGate");
      if (gate) { gate.classList.remove("hidden"); gate.scrollIntoView({ behavior: "smooth", block: "center" }); }
      return;
    }
    var line = currentLine();
    if (!line) {
      // No price typed: use market estimate so vendors can track show cards fast.
      var p = state.selected;
      var price = state.estimate != null ? state.estimate : p.marketPrice;
      if (price == null) {
        notice($("logMsg"), "Enter the price — no market price came back for this one.", "err");
        $("fPrice").focus();
        return;
      }
      $("fPrice").value = Number(price).toFixed(2);
      line = currentLine();
    }
    var btn = $("quickAddBtn");
    btn.disabled = true;
    loading($("logMsg"), "Adding to your " + binderName(state.dest).toLowerCase() + "…");
    try {
      var d = await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: "deal", mode: "buy",
          lines: [{
            side: "get", card: line.card, quantity: line.quantity,
            condition: line.condition, pricePer: line.pricePer,
            collection: state.dest,
          }],
          cashToYou: 0, fees: 0, shipping: 0, date: today(),
          note: "Added from search/scan",
        }),
      });
      applyDashboard(d);
      renderDone(d.deal);
      state.selected = null; state.matches = []; state.identified = null;
      $("manualQuery").value = "";
      $("photoPreview").innerHTML = "";
      $("identifyNote").innerHTML = "";
      notice($("logMsg"), "");
      show("done");
    } catch (e) {
      notice($("logMsg"), e.message, "err");
    } finally {
      btn.disabled = false;
    }
  }
  $("quickAddBtn").addEventListener("click", quickAdd);

  $("wishBtn").addEventListener("click", async function () {
    var line = currentLine();
    if (!line) { notice($("logMsg"), "Set a target price first.", "err"); return; }
    if (!state.user) {
      notice($("logMsg"), "Log in at checkout first — wishlist lives on your profile.", "err");
      return;
    }
    try {
      applyDashboard(await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: "wishlist-add", card: line.card, targetPrice: line.pricePer,
        }),
      }));
      notice($("logMsg"), "On your wishlist at " + money(line.pricePer) + ".", "ok");
    } catch (e) { notice($("logMsg"), e.message, "err"); }
  });

  // ---------- deal cart + checkout ----------
  function lineHtml(l, i) {
    var pct = l.market ? Math.round(l.pricePer / l.market * 100) : null;
    return '<div class="line">' +
      (l.card.image ? '<img alt="" src="' + esc(l.card.image) + '">' : "") +
      '<div><div class="nm">' + esc(l.card.name) + "</div>" +
      '<div class="meta">' + esc(l.card.set || "") +
      (l.card.number ? " · " + esc(l.card.number) : "") +
      "<br>" + esc(l.condition) +
      (l.card.variant ? " · " + esc(l.card.variant) : "") + "</div>" +
      '<div class="nums">Market ' + money(l.market) + " · " +
      '<span class="offer">' + money(l.pricePer) + " ea</span>" +
      (pct != null ? ' <span class="muted">(' + pct + "%)</span>" : "") +
      " = <strong>" + money(l.pricePer * l.quantity) + "</strong></div>" +
      '<div class="qty-ctl"><button type="button" data-dec="' + i + '" aria-label="One less">−</button>' +
      "<span>qty " + esc(l.quantity) + "</span>" +
      '<button type="button" data-inc="' + i + '" aria-label="One more">+</button></div>' +
      '</div><button type="button" class="btn ghost danger rm" data-rm="' + i + '">Remove</button></div>';
  }

  function binderOptions(selected) {
    return allBinders().map(function (b) {
      return '<option value="' + esc(b.id) + '"' +
        (b.id === selected ? " selected" : "") + ">" + esc(b.name) + "</option>";
    }).join("");
  }

  function renderDeal() {
    var t = dealTotals();
    $("dealTitle").textContent = state.mode === "trade" ? "The trade"
      : state.mode === "sell" ? "The sale" : "The buy";
    if (!state.deal.length) {
      $("dealLines").innerHTML =
        '<div class="notice">No cards yet. Scan one and add it to the deal.</div>';
      $("dealTotals").innerHTML = "";
    } else if (state.mode === "trade") {
      var getLines = state.deal.map(function (l, i) { return { l: l, i: i }; })
        .filter(function (x) { return x.l.side === "get"; });
      var giveLines = state.deal.map(function (l, i) { return { l: l, i: i }; })
        .filter(function (x) { return x.l.side === "give"; });
      $("dealLines").innerHTML =
        '<h2 class="block-title">You get · ' + money(t.get) +
        ' <span class="muted small">(market ' + money(t.getMarket) + ")</span></h2>" +
        (getLines.length ? getLines.map(function (x) { return lineHtml(x.l, x.i); }).join("")
                         : '<div class="notice">Scan the cards you\'re getting.</div>') +
        '<h2 class="block-title" style="margin-top:18px">You give · ' + money(t.give) +
        ' <span class="muted small">(market ' + money(t.giveMarket) + ")</span></h2>" +
        (giveLines.length ? giveLines.map(function (x) { return lineHtml(x.l, x.i); }).join("")
                          : '<div class="notice">Scan the cards you\'re giving.</div>');
      $("cashInput").value = t.cashEven.toFixed(2);
      $("cashHint").textContent = t.cashEven > 0
        ? "Even trade: they pay you " + money(t.cashEven) + " cash on top."
        : t.cashEven < 0
          ? "Even trade: you pay them " + money(Math.abs(t.cashEven)) + " cash on top."
          : "Dead even — no cash needed.";
      $("dealTotals").innerHTML = '<div class="totals">' +
        tile("You get", money(t.get) + " of cards") +
        tile("You give", money(t.give) + " of cards") +
        tile("Cash to even it", t.cashEven === 0 ? "$0.00"
          : t.cashEven > 0 ? money(t.cashEven) + " to you"
          : money(Math.abs(t.cashEven)) + " from you") + "</div>";
    } else {
      var isSell = state.mode === "sell";
      $("dealLines").innerHTML = state.deal.map(lineHtml).join("");
      var total = isSell ? t.give : t.get;
      var market = isSell ? t.giveMarket : t.getMarket;
      $("dealTotals").innerHTML = '<div class="totals">' +
        tile("Market value", money(market)) +
        tile(isSell ? "You receive" : "You pay", money(total)) +
        (market > 0 ? tile("Blended % of market",
          Math.round(total / market * 100) + "%") : "") + "</div>";
    }
    Array.prototype.forEach.call($("dealLines").querySelectorAll("[data-inc]"), function (el) {
      el.addEventListener("click", function () {
        state.deal[Number(el.dataset.inc)].quantity++; renderDeal(); renderDealBar();
      });
    });
    Array.prototype.forEach.call($("dealLines").querySelectorAll("[data-dec]"), function (el) {
      el.addEventListener("click", function () {
        var l = state.deal[Number(el.dataset.dec)];
        l.quantity = Math.max(1, l.quantity - 1); renderDeal(); renderDealBar();
      });
    });
    Array.prototype.forEach.call($("dealLines").querySelectorAll("[data-rm]"), function (el) {
      el.addEventListener("click", function () {
        state.deal.splice(Number(el.dataset.rm), 1); renderDeal(); renderDealBar();
      });
    });
    $("destBox").classList.toggle("hidden", state.mode === "sell");
    $("sourceBox").classList.toggle("hidden", state.mode === "buy");
    $("cashBox").classList.toggle("hidden", state.mode !== "trade");
    $("destSelect").innerHTML = binderOptions(state.dest);
    $("sourceSelect").innerHTML = binderOptions(state.source);
    $("checkoutBtn").textContent = state.mode === "trade" ? "Finish trade"
      : state.mode === "sell" ? "Finish sale" : "Finish buy";
    renderWho();
  }
  $("destSelect").addEventListener("change", function () { state.dest = $("destSelect").value; });
  $("sourceSelect").addEventListener("change", function () { state.source = $("sourceSelect").value; });
  $("dealBackBtn").addEventListener("click", function () { show("home"); });
  $("dealMoreToggle").addEventListener("click", function () {
    var open = $("dealMore").classList.toggle("hidden") === false;
    $("dealMoreToggle").setAttribute("aria-expanded", open ? "true" : "false");
  });
  $("clearDealBtn").addEventListener("click", function () {
    if (!state.deal.length || window.confirm("Clear the whole deal?")) {
      state.deal = []; renderDeal(); renderDealBar(); show("home");
    }
  });
  $("checkoutBtn").addEventListener("click", checkout);

  async function checkout() {
    if (!state.deal.length) {
      notice($("dealMsg"), "Add at least one card first.", "err"); return;
    }
    if (state.mode === "trade" &&
        (!state.deal.some(function (l) { return l.side === "get"; }) ||
         !state.deal.some(function (l) { return l.side === "give"; }))) {
      notice($("dealMsg"), "A trade needs cards on both sides.", "err"); return;
    }
    if (!state.user) {
      notice($("dealMsg"), "Log in above so it saves to your profile.", "err");
      return;
    }
    var btn = $("checkoutBtn");
    btn.disabled = true;
    loading($("dealMsg"), "Saving the deal…");
    try {
      var d = await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: "deal",
          mode: state.mode === "collection" ? "buy" : state.mode,
          lines: state.deal.map(function (l) {
            return {
              side: l.side, card: l.card, quantity: l.quantity,
              condition: l.condition, pricePer: l.pricePer,
              collection: l.side === "get" ? state.dest : state.source,
            };
          }),
          cashToYou: state.mode === "trade" ? Number($("cashInput").value) || 0 : 0,
          fees: Number($("dFees").value) || 0,
          shipping: Number($("dShip").value) || 0,
          date: $("dDate").value || today(),
          note: $("dNote").value.trim(),
        }),
      });
      applyDashboard(d);
      renderDone(d.deal);
      state.deal = [];
      $("dFees").value = 0; $("dShip").value = 0; $("dNote").value = "";
      notice($("dealMsg"), "");
      show("done");
    } catch (e) {
      notice($("dealMsg"), e.message, "err");
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- done ----------
  function tile(label, value, klass) {
    return '<div class="tile"><div class="k">' + esc(label) + '</div><div class="v ' +
      (klass || "") + '">' + esc(value) + "</div></div>";
  }
  function totalsHtml(s) {
    if (!s) return "";
    return tile("Collection value", money(s.marketValue)) +
      tile("Money in", money(s.moneyIn)) +
      tile("Money out", money(s.moneyOut)) +
      tile("Realized profit", signed(s.realizedProfit), cls(s.realizedProfit)) +
      tile("ROI", s.roiPct == null ? "—" : (s.roiPct > 0 ? "+" : "") + s.roiPct.toFixed(1) + "%", cls(s.roiPct));
  }
  function renderDone(deal) {
    var profit = 0, profitKnown = false;
    (deal.transactions || []).forEach(function (t) {
      if (typeof t.profit === "number") { profit += t.profit; profitKnown = true; }
    });
    $("doneTitle").textContent = deal.mode === "trade" ? "Trade done"
      : deal.mode === "sell" ? "Sale recorded" : "Added to your " +
        binderName(state.dest).toLowerCase();
    var lines = (deal.transactions || []).filter(function (t) { return t.type !== "cash"; })
      .map(function (t) {
        return (t.type === "buy" ? "Got " : "Gave ") + esc(t.quantity) + " × " +
          "<strong>" + esc(t.card.name) + "</strong> at " + money(t.pricePer) +
          (t.profit != null ? ' <span class="' + cls(t.profit) + '">(' +
            signed(t.profit) + " profit)</span>" : "");
      }).join("<br>");
    var cashLine = deal.cashToYou
      ? "<br>Cash " + (deal.cashToYou > 0
          ? money(deal.cashToYou) + " to you"
          : money(Math.abs(deal.cashToYou)) + " from you")
      : "";
    $("doneRecap").innerHTML = '<div class="recap">' + lines + cashLine +
      (profitKnown && deal.mode !== "buy"
        ? '<div style="margin-top:6px">Deal profit <strong class="' + cls(profit) +
          '">' + signed(round2(profit)) + "</strong></div>" : "") + "</div>";
    $("doneTotals").innerHTML = totalsHtml(state.summary);
  }
  $("scanAnotherBtn").addEventListener("click", function () { show("home"); });
  $("doneViewBtn").addEventListener("click", function () { setMode("collection"); });
  $("dashBackBtn").addEventListener("click", function () {
    setMode(state.mode === "collection" ? "buy" : state.mode);
    show("home");
  });

  // ---------- collection ----------
  async function loadDashboard() {
    try {
      applyDashboard(await api("/api/inventory"));
    } catch (e) {
      $("binderSections").innerHTML = '<div class="notice err">' + esc(e.message) + "</div>";
    }
  }
  function applyDashboard(d) {
    state.items = d.items || [];
    state.transactions = d.transactions || [];
    state.binders = d.binders || [];
    state.wishlist = d.wishlist || [];
    state.summary = d.summary || null;
    renderDashboard();
    renderSellFrom();
    renderDestChips();
  }

  function itemHtml(it) {
    var pl = it.marketPrice != null
      ? (it.marketPrice - (it.costBasisPer || 0)) * it.quantity : null;
    var moveOpts = allBinders()
      .filter(function (b) { return b.id !== (it.collection || "inventory"); })
      .map(function (b) {
        return '<option value="' + esc(b.id) + '">Move to ' + esc(b.name) + "</option>";
      }).join("");
    return '<div class="item">' +
      (it.image ? '<img alt="" src="' + esc(it.image) + '">' : "") +
      '<div><div class="nm">' + esc(it.name) + "</div>" +
      '<div class="meta">' + esc(it.set || "") + (it.number ? " · " + esc(it.number) : "") +
      "<br>" + esc(it.condition) + (it.variant ? " · " + esc(it.variant) : "") +
      " · qty " + esc(it.quantity) + "</div>" +
      '<div class="nums">Cost ' + money(it.costBasisPer) + " ea" +
      (it.marketPrice != null ? " · Market " + money(it.marketPrice) + " ea" : " · Market —") +
      (pl != null ? '<br><span class="' + cls(pl) + '">' + signed(pl) + " unrealized</span>" : "") +
      "</div>" +
      '<div class="acts">' +
      '<button type="button" class="btn ghost" data-act="sell" data-id="' + esc(it.id) + '">Sell</button>' +
      '<button type="button" class="btn ghost" data-act="trade" data-id="' + esc(it.id) + '">Trade</button>' +
      '<button type="button" class="btn ghost" data-act="refresh" data-id="' + esc(it.id) + '">Refresh market</button>' +
      '<select data-move="' + esc(it.id) + '" aria-label="Move to binder">' +
      '<option value="">Move…</option>' + moveOpts + "</select>" +
      '<button type="button" class="btn ghost danger" data-act="delete" data-id="' + esc(it.id) + '">Remove</button>' +
      "</div></div></div>";
  }

  function renderDashboard() {
    var s = state.summary;
    if (s && state.user) {
      $("tiles").innerHTML =
        tile("Portfolio value", money(s.marketValue) +
          (s.marketCoverage < s.distinctItems
            ? " (" + s.marketCoverage + "/" + s.distinctItems + " priced)" : "")) +
        tile("Cost basis", money(s.costBasis)) +
        tile("Unrealized profit", signed(s.unrealizedProfit), cls(s.unrealizedProfit)) +
        tile("Realized profit", signed(s.realizedProfit), cls(s.realizedProfit)) +
        tile("ROI", s.roiPct == null ? "—" : (s.roiPct > 0 ? "+" : "") + s.roiPct.toFixed(1) + "%", cls(s.roiPct)) +
        tile("Money in", money(s.moneyIn)) +
        tile("Money out", money(s.moneyOut)) +
        tile("Cards owned", s.units + (s.distinctItems ? " (" + s.distinctItems + " kinds)" : ""));
      var movers = (s.topMovers || []).filter(function (m) { return m.pl !== 0; });
      $("movers").innerHTML = movers.length
        ? '<section class="block"><h2 class="block-title">Top movers</h2>' +
          movers.map(function (m) {
            return '<div class="tile"><div class="k">' + esc(m.name) +
              (m.quantity > 1 ? " ×" + esc(m.quantity) : "") +
              ' <span class="muted">cost ' + money(m.costBasisPer) +
              " → " + money(m.marketPrice) + '</span></div>' +
              '<div class="v ' + cls(m.pl) + '">' + signed(m.pl) +
              (m.plPct != null ? " (" + (m.plPct > 0 ? "+" : "") + m.plPct.toFixed(0) + "%)" : "") +
              "</div></div>";
          }).join("") + "</section>"
        : "";
    } else {
      $("tiles").innerHTML = "";
      $("movers").innerHTML = "";
    }

    $("binderSections").innerHTML = !state.user ? "" : allBinders().map(function (b) {
      var items = state.items.filter(function (it) {
        return (it.collection || "inventory") === b.id;
      });
      var bucket = s && s.byCollection ? s.byCollection[b.id] : null;
      return '<section class="block"><div class="dash-head">' +
        '<h2 class="block-title">' + esc(b.name) +
        (bucket ? ' <span class="muted small">· ' + money(bucket.marketValue) +
          " · " + esc(bucket.units) + " cards</span>" : "") + "</h2>" +
        (b.id === "inventory"
          ? '<button type="button" class="text-btn" id="refreshAllBtn" style="border:0;background:transparent;font:inherit;font-weight:600">Refresh prices</button>'
          : "") +
        "</div>" +
        (items.length
          ? '<div class="inv">' + items.map(itemHtml).join("") + "</div>"
          : '<div class="notice">Empty for now.</div>') +
        "</section>";
    }).join("");
    var refreshAll = $("refreshAllBtn");
    if (refreshAll) refreshAll.addEventListener("click", refreshAllPrices);
    Array.prototype.forEach.call(
      $("binderSections").querySelectorAll("[data-act]"), function (el) {
        el.addEventListener("click", function () { itemAction(el.dataset.act, el.dataset.id); });
      });
    Array.prototype.forEach.call(
      $("binderSections").querySelectorAll("[data-move]"), function (el) {
        el.addEventListener("change", async function () {
          if (!el.value) return;
          try {
            applyDashboard(await api("/api/inventory", {
              method: "POST",
              body: JSON.stringify({
                action: "move-item", itemId: el.dataset.move, collection: el.value,
              }),
            }));
          } catch (e) { window.alert(e.message); }
        });
      });

    $("wishlistList").innerHTML = state.wishlist.length
      ? '<div class="inv">' + state.wishlist.map(function (w) {
          return '<div class="item">' +
            (w.card.image ? '<img alt="" src="' + esc(w.card.image) + '">' : "") +
            '<div><div class="nm">☆ ' + esc(w.card.name) + "</div>" +
            '<div class="meta">' + esc(w.card.set || "") +
            (w.card.number ? " · " + esc(w.card.number) : "") + "</div>" +
            '<div class="nums">Target ' + money(w.targetPrice) +
            (w.card.marketPrice != null
              ? " · Market was " + money(w.card.marketPrice) : "") + "</div>" +
            '<div class="acts"><button type="button" class="btn ghost danger" data-wish-rm="' +
            esc(w.id) + '">Remove</button></div></div></div>';
        }).join("") + "</div>" +
        (s && s.wishlistTargetTotal
          ? '<p class="hint">Total target spend: ' + money(s.wishlistTargetTotal) + "</p>" : "")
      : '<div class="notice">Nothing yet. Scan a card you want and tap “Add to wishlist”.</div>';
    Array.prototype.forEach.call(
      $("wishlistList").querySelectorAll("[data-wish-rm]"), function (el) {
        el.addEventListener("click", async function () {
          try {
            applyDashboard(await api("/api/inventory", {
              method: "POST",
              body: JSON.stringify({ action: "wishlist-remove", wishId: el.dataset.wishRm }),
            }));
          } catch (e) { window.alert(e.message); }
        });
      });

    $("transactions").innerHTML = state.transactions.length
      ? state.transactions.slice(0, 60).map(function (t) {
          var pill = t.type === "cash" ? "cash"
            : t.dealMode === "trade" ? "trade" : t.type;
          var label = t.type === "cash" ? "CASH"
            : t.dealMode === "trade" ? (t.type === "buy" ? "TRADE IN" : "TRADE OUT")
            : t.type === "buy" ? "BOUGHT" : "SOLD";
          return '<div class="txn"><div><span class="pill ' + pill + '">' + label +
            "</span> <strong>" + esc(t.card.name) + "</strong>" +
            '<span class="muted"> · ' + esc(t.quantity) + " × " + money(t.pricePer) +
            (t.condition ? " · " + esc(t.condition) : "") +
            (t.collection ? " · " + esc(binderName(t.collection)) : "") +
            " · " + esc(t.date) + "</span>" +
            (t.note ? '<div class="muted small">' + esc(t.note) + "</div>" : "") +
            '</div><div style="text-align:right"><strong>' +
            (t.type === "buy" ? "-" : t.total < 0 ? "-" : "+") +
            money(Math.abs(t.total)) + "</strong>" +
            (t.type === "sell" && t.profit != null
              ? '<div class="small ' + cls(t.profit) + '">' + signed(t.profit) + " profit</div>"
              : "") +
            "</div></div>";
        }).join("")
      : '<div class="muted small">No deals logged yet.</div>';
    renderWho();
  }

  async function refreshItemMarket(item) {
    var q = [item.name, item.number].filter(Boolean).join(" ");
    var d = await api("/api/tcgplayer?game=" + encodeURIComponent(item.game || "pokemon") +
      "&q=" + encodeURIComponent(q));
    var products = d.products || [];
    var match = products.find(function (p) { return p.id === item.productId; }) || products[0];
    if (!match || match.marketPrice == null) return false;
    applyDashboard(await api("/api/inventory", {
      method: "POST",
      body: JSON.stringify({ action: "update-market", itemId: item.id, marketPrice: match.marketPrice }),
    }));
    return true;
  }
  async function refreshAllPrices() {
    var btn = $("refreshAllBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Refreshing…"; }
    var done = 0;
    var items = state.items.slice();
    for (var i = 0; i < items.length; i++) {
      try { if (await refreshItemMarket(items[i])) done++; } catch (e) { /* keep going */ }
    }
    if (!done && items.length) {
      window.alert("No fresh market prices came back. TCGplayer may be busy — try again in a bit.");
    }
  }

  async function itemAction(act, id) {
    var item = state.items.find(function (it) { return it.id === id; });
    if (!item) return;
    if (act === "delete") {
      if (!window.confirm("Remove " + item.name + " from " +
          binderName(item.collection) + "? Past deals stay in your ledger.")) return;
      try {
        applyDashboard(await api("/api/inventory", {
          method: "POST",
          body: JSON.stringify({ action: "delete-item", itemId: id }),
        }));
      } catch (e) { window.alert(e.message); }
    } else if (act === "refresh") {
      try {
        if (!await refreshItemMarket(item)) {
          window.alert("No fresh TCGplayer market price came back for " + item.name + ".");
        }
      } catch (e) { window.alert(e.message); }
    } else if (act === "sell" || act === "trade") {
      if (state.deal.length && state.mode !== act && state.mode !== "collection") {
        if (!window.confirm("Switching modes clears the current deal. OK?")) return;
        state.deal = [];
      }
      state.mode = act;
      Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (el) {
        var on = el.dataset.mode === act;
        el.classList.toggle("sel", on);
        el.setAttribute("aria-checked", on ? "true" : "false");
      });
      $("modeTagline").textContent = TAGLINES[act];
      $("sideToggle").classList.toggle("hidden", act !== "trade");
      setSide(act === "trade" ? "get" : "give");
      addOwnedToDeal(id);
    }
  }

  $("newBinderBtn").addEventListener("click", async function () {
    var name = $("newBinderName").value.trim();
    if (!name) { notice($("binderMsg"), "Name the binder first.", "err"); return; }
    if (!state.user) { notice($("binderMsg"), "Log in first.", "err"); return; }
    try {
      applyDashboard(await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({ action: "binder-create", name: name }),
      }));
      $("newBinderName").value = "";
      notice($("binderMsg"), "Binder “" + name + "” is ready.", "ok");
    } catch (e) { notice($("binderMsg"), e.message, "err"); }
  });

  $("dDate").value = today();
  setSide("get");
  show("home");
  checkAuth().then(function () {
    // Deep link from Search: /inventory?game=onepiece&q=Dracule+Mihawk+ST12-003
    try {
      var params = new URLSearchParams(location.search);
      var q = params.get("q");
      if (q) {
        setGame(params.get("game") || "pokemon");
        $("manualQuery").value = q;
        if (state.user) searchMarket(q);
        else notice($("identifyMsg"),
          "Create your profile, then tap Search — " + q + " is ready to add.", "ok");
      }
    } catch (e) {}
  });
})();
