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
    paidStatus: "paid",   // add-box: paid | unpaid | owned
    buySell: "buy",       // add-box: buy | sell
    invFilter: "all",     // all | binder id | unpaid
    invQuery: "",
    editId: null, editQty: 1, editPaid: "paid",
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
  // One saveId per save attempt, reused if the save is retried after an
  // error so points never double-count; cleared once the save lands.
  var saveIds = {};
  function saveIdFor(key) {
    if (!saveIds[key]) {
      saveIds[key] = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    }
    return saveIds[key];
  }
  function pointsNote(d) {
    var pts = d && d.points;
    if (!pts) return "";
    if (window.etcPoints) window.etcPoints(pts);
    if (state.user) {
      state.user.pointsPending = pts.pointsPending;
      state.user.pointsVerified = pts.pointsVerified;
    }
    return pts.awarded > 0 ? " +" + pts.awarded + " pts pending" : "";
  }
  function referredBy() {
    try { return localStorage.getItem("etc_referred_by") || ""; } catch (e) { return ""; }
  }
  function binderName(id) {
    if (id === "stash") return "Show stash";
    if (id === "hidden") return "Hidden";
    if (!id || id === "inventory") return "My inventory";
    var b = state.binders.find(function (x) { return x.id === id; });
    return b ? b.name : "My inventory";
  }
  function allBinders() {
    return [{ id: "inventory", name: "My inventory" },
            { id: "stash", name: "Show stash" },
            { id: "hidden", name: "Hidden" }].concat(state.binders);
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
  var SCREENS = ["home", "card", "deal", "done", "dash", "batch"];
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
        body: JSON.stringify({ email: email, password: password, name: name,
          referredBy: action === "register" ? referredBy() : "" }),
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
    buy: "Step 1: take a photo of the card. We find the price for you.",
    sell: "Step 1: take a photo, or pick a card from your inventory.",
    trade: "Scan what you get and what you give. We do the math.",
    collection: "Your cards and what they are worth.",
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
    var mt=$("modeTagline"); if(mt) mt.textContent = TAGLINES[mode];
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

  function downscale(file, maxPx, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var max = maxPx || 900;
        var scale = Math.min(1, max / Math.max(img.width, img.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality || 0.72));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Couldn't read that photo.")); };
      img.src = url;
    });
  }

  // Type-the-name fallback: photo couldn't find it -> type name (number optional),
  // then the exact same possibilities -> tap exact -> activity -> buy/sell flow.
  function openManual(focusIt) {
    $("manualBox").classList.remove("hidden");
    $("manualToggle").setAttribute("aria-expanded", "true");
    if (focusIt !== false) $("manualQuery").focus();
  }
  function typeNameHtml(heading, prefill) {
    return '<div class="type-name">' +
      "<h3>" + esc(heading || "Type the card name") + "</h3>" +
      "<p>Name is enough — add the card number if you know it.</p>" +
      '<div class="row">' +
      '<input class="tn-name" type="search" inputmode="search" autocomplete="off" ' +
      'placeholder="Card name" aria-label="Card name" enterkeyhint="search" value="' +
      esc(prefill || "") + '">' +
      '<input class="tn-num" type="search" inputmode="search" autocomplete="off" ' +
      'placeholder="Number?" aria-label="Card number (optional)" enterkeyhint="search">' +
      "</div>" +
      '<button type="button" class="go-btn tn-go">Find my card</button></div>';
  }
  function bindTypeName(root) {
    if (!root) return;
    var nameEl = root.querySelector(".tn-name");
    var numEl = root.querySelector(".tn-num");
    var goEl = root.querySelector(".tn-go");
    if (!nameEl || !goEl) return;
    function go() {
      var name = nameEl.value.trim();
      var num = numEl ? numEl.value.trim() : "";
      if (!name && !num) { nameEl.focus(); return; }
      state.identified = null;
      state.typedNumber = num || null;
      $("identifyNote").innerHTML = "";
      $("manualQuery").value = name;
      if ($("manualNumber")) $("manualNumber").value = num;
      searchMarket([name, num].filter(Boolean).join(" "));
    }
    goEl.addEventListener("click", go);
    [nameEl, numEl].forEach(function (el) {
      if (el) el.addEventListener("keydown", function (e) {
        if (e.key === "Enter") go();
      });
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
        state.typedNumber = null;
        $("manualQuery").value = d.card.name || "";
        if ($("manualNumber")) $("manualNumber").value = d.card.number || "";
        searchMarket(q, d.queries);
      } else {
        $("photoPreview").innerHTML = "";
        notice($("identifyMsg"),
          (d.error || "Couldn't find that card from the photo.") +
          " Type the card name below — same prices, same flow.", "err");
        openManual();
      }
    } catch (e) {
      $("photoPreview").innerHTML = "";
      notice($("identifyMsg"),
        e.message + " Type the card name below instead.", "err");
      openManual();
    }
  }
  $("photoInput").addEventListener("change", onPhoto);
  $("uploadInput").addEventListener("change", onPhoto);

  function manualSearch() {
    var name = $("manualQuery").value.trim();
    var num = $("manualNumber") ? $("manualNumber").value.trim() : "";
    if (!name && !num) {
      notice($("identifyMsg"), "Type the card name — number is optional.", "err");
      $("manualQuery").focus();
      return;
    }
    state.identified = null;
    state.typedNumber = num || null;
    $("identifyNote").innerHTML = "";
    searchMarket([name, num].filter(Boolean).join(" "));
  }
  $("manualToggle").addEventListener("click", function () {
    var open = $("manualBox").classList.toggle("hidden") === false;
    $("manualToggle").setAttribute("aria-expanded", open ? "true" : "false");
    if (open) $("manualQuery").focus();
  });
  $("manualBtn").addEventListener("click", manualSearch);
  $("manualQuery").addEventListener("keydown", function (e) {
    if (e.key === "Enter") manualSearch();
  });
  if ($("manualNumber")) $("manualNumber").addEventListener("keydown", function (e) {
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
      var num = (state.identified && state.identified.number) || state.typedNumber;
      merged.sort(function (a, b) {
        var an = num && a.number === num ? 0 : 1, bn = num && b.number === num ? 0 : 1;
        if (an !== bn) return an - bn;
        return (b.marketPrice != null) - (a.marketPrice != null);
      });
      state.matches = merged.slice(0, 24);
      if (!state.matches.length) {
        $("matchBox").classList.remove("hidden");
        $("matches").innerHTML =
          '<div class="notice err">Couldn\'t find “' + esc(query) + '”.</div>' +
          typeNameHtml("Type the card name", $("manualQuery").value.trim());
        bindTypeName($("matches").querySelector(".type-name"));
        var tn = $("matches").querySelector(".tn-name");
        if (tn) tn.focus();
        return;
      }
      state.selected = null;
      $("cardMarket").classList.add("hidden");
      $("matchBox").classList.remove("hidden");
      renderMatches();
      window.scrollTo(0, 0);
    } catch (e) {
      $("matchBox").classList.remove("hidden");
      $("matches").innerHTML =
        '<div class="notice err">' + esc(e.message) + "</div>" +
        typeNameHtml("Type the card name", $("manualQuery").value.trim());
      bindTypeName($("matches").querySelector(".type-name"));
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
    }).join("") +
      '<button type="button" class="type-name-link" id="typeNameLink" aria-expanded="false">' +
      "Not your card? Type the card name</button>" +
      '<div class="hidden" id="typeNameBox">' +
      typeNameHtml("Type the card name", "") + "</div>";
    Array.prototype.forEach.call($("matches").querySelectorAll(".match"), function (el) {
      el.addEventListener("click", function () { selectMatch(Number(el.dataset.i)); });
    });
    var tnLink = $("typeNameLink"), tnBox = $("typeNameBox");
    if (tnLink && tnBox) {
      bindTypeName(tnBox.querySelector(".type-name"));
      tnLink.addEventListener("click", function () {
        var open = tnBox.classList.toggle("hidden") === false;
        tnLink.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) {
          var n = tnBox.querySelector(".tn-name");
          if (n) n.focus();
          tnBox.scrollIntoView({ block: "nearest" });
        }
      });
    }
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
  function collectrUrl(query) {
    // Collectr search lives at the root (/?query=); /search 404s.
    // Grade/game words zero out results, so search name + number only.
    var q = String(query || "")
      .replace(/\b(PSA|BGS)\s*\d+(\.\d+)?\b/gi, "")
      .replace(/^\s*(one piece|pokemon)\s+/i, "")
      .replace(/\s+/g, " ").trim();
    return "https://app.getcollectr.com/?query=" + encodeURIComponent(q);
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
    setQty(1);

    var query = [p.name, p.number].filter(Boolean).join(" ");
    var pcQuery = [p.name, p.number, p.set].filter(Boolean).join(" ");
    var results = await Promise.allSettled([
      p.id ? api("/api/tcgplayer?id=" + encodeURIComponent(p.id) + "&game=" + encodeURIComponent(state.game) + "&q=" + encodeURIComponent(query))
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
    setBuySell(state.buySell);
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
      state.actNotes[src] = ebay.sales && ebay.sales.length ? ""
        : (ebay.blocked
          ? "eBay blocks cloud servers from reading " + grade +
            " sold prices in-app — tap through for the real sales."
          : "No " + grade + " eBay sales came back.");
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
      tcgplayer: p.url ? [{ label: "TCGplayer card page", url: p.url }, { label: "Collectr price check", url: collectrUrl(cardQuery(p)) }] : [{ label: "Collectr price check", url: collectrUrl(cardQuery(p)) }],
      ebay: [
        { label: "eBay sold", url: ebayUrl(cardQuery(p), true) },
        { label: "eBay active listings", url: ebayUrl(cardQuery(p), false) },
      ],
      psa: [
        { label: "TCGplayer PSA listings", url: "https://www.tcgplayer.com/search/all/product?q=" + encodeURIComponent(cardQuery(p, gradeSource(state.grade) === "psa" ? state.grade : "PSA 10")) },
        { label: "eBay PSA sold", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "psa" ? state.grade : "PSA 10"), true) },
        { label: "eBay PSA listings", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "psa" ? state.grade : "PSA 10"), false) },
        { label: "Collectr PSA price check", url: collectrUrl(cardQuery(p, gradeSource(state.grade) === "psa" ? state.grade : "PSA 10")) },
      ],
      beckett: [
        { label: "eBay Beckett sold", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5"), true) },
        { label: "eBay Beckett listings", url: ebayUrl(cardQuery(p, gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5"), false) },
        { label: "Collectr Beckett price check", url: collectrUrl(cardQuery(p, gradeSource(state.grade) === "beckett" ? state.grade : "BGS 9.5")) },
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
    // Fallback: related printing sales (labeled) + lowest listing, never empty.
    if (!sales.length && tcg && Array.isArray(tcg.related)) {
      tcg.related.forEach(function (rel) {
        (rel.sales || []).forEach(function (s) {
          state.activity.push({
            source: "tcgplayer", condition: s.condition || null,
            date: s.date || null, price: s.price,
            what: "Related printing: " + rel.product.name +
              (rel.product.set ? " · " + rel.product.set : "") +
              (s.condition ? " · " + s.condition : ""),
            type: "Sale", url: rel.product.url,
          });
        });
      });
      if (tcg.related.length) {
        tcgSub.push("No sales for this exact printing yet — showing related printing sales in Activity, labeled.");
      }
    }
    if (!sales.length && tcg && tcg.lowest && tcg.lowest.price != null) {
      state.activity.push({
        source: "tcgplayer", condition: null, date: null,
        price: tcg.lowest.price,
        what: "Lowest listing now" + (tcg.lowest.listings ? " · " + tcg.lowest.listings + " listings" : ""),
        type: "Listing", url: tcg.lowest.url,
      });
      tcgSub.push("Lowest listing " + money(tcg.lowest.price) + " in Activity.");
    }
    if (p.marketPrice == null && !sales.length &&
        !(tcg && ((tcg.related || []).length || tcg.lowest))) {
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
        "eBay blocks cloud servers from reading sold prices in-app — tap through for the real sales and listings.";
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
        sub.push(grade + " sold prices blocked in-app — tap through in Activity.");
        state.actNotes[key] = "eBay blocks cloud servers from reading " + grade +
          " sold prices in-app — tap through for the real " + label + " sales and listings.";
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
    return [60, 70, 80, 90, 100].map(function (pct) {
      return { pct: pct, label: pct + "%" };
    });
  }
  function renderPresets() {
    var getting = state.side === "get";
    $("offerTitle").textContent = state.mode === "trade"
      ? (getting ? "Value it at (you get)" : "Value it at (you give)")
      : getting ? "Your offer" : "Your price";
    $("fPriceLabel").textContent = state.buySell === "sell"
      ? "Sold for ($ per card)" : "Paid ($ per card)";
    $("presets").innerHTML = presetList().map(function (pr) {
      return '<button type="button" data-pct="' + pr.pct + '"' +
        (state.pct === pr.pct ? ' class="sel"' : "") + ">" + esc(pr.label) + "</button>";
    }).join("");
    Array.prototype.forEach.call($("presets").querySelectorAll("[data-pct]"), function (el) {
      el.addEventListener("click", function () { applyPct(Number(el.dataset.pct)); });
    });
    renderAskPresets();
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
  function renderAskPresets() {
    var box = $("askPresets"); if (!box) return;
    box.innerHTML = [80, 90, 100, 110].map(function (pct) {
      return '<button type="button" data-askpct="' + pct + '">' + pct + "%</button>";
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("[data-askpct]"), function (el) {
      el.addEventListener("click", function () {
        var m = state.estimate != null ? state.estimate
          : (state.selected && state.selected.marketPrice);
        if (m == null) { notice($("logMsg"), "No market price yet.", "err"); return; }
        $("fAsk").value = (m * Number(el.dataset.askpct) / 100).toFixed(2);
      });
    });
  }
  function setQty(n) {
    n = Math.max(1, Math.min(999, n));
    $("fQty").value = n; $("qtyVal").textContent = n;
  }
  $("qtyDec").addEventListener("click", function () { setQty(Number($("fQty").value) - 1); });
  $("qtyInc").addEventListener("click", function () { setQty(Number($("fQty").value) + 1); });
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

  function setPaidStatus(s) {
    state.paidStatus = s;
    Array.prototype.forEach.call(document.querySelectorAll("#paidSeg [data-paid]"),
      function (el) {
        var on = el.dataset.paid === s;
        el.classList.toggle("sel", on);
        el.setAttribute("aria-checked", on ? "true" : "false");
      });
    $("paidAmtBox").classList.toggle("hidden", s === "owned");
    $("fPriceLabel").textContent = s === "unpaid"
      ? "Owed ($ per card)" : "Paid ($ per card)";
  }
  Array.prototype.forEach.call(document.querySelectorAll("#paidSeg [data-paid]"),
    function (el) {
      el.addEventListener("click", function () { setPaidStatus(el.dataset.paid); });
    });
  function renderMarketLine() {
    var el = $("marketLine"); if (!el) return;
    var p = state.selected;
    var m = state.estimate != null ? state.estimate : (p && p.marketPrice);
    el.textContent = m != null
      ? "Market is going for " + money(m) + " — enter what you " +
        (state.buySell === "sell" ? "sold it for." : "paid.")
      : "No market price came back — enter your price.";
  }
  function setBuySell(v) {
    state.buySell = v;
    Array.prototype.forEach.call(document.querySelectorAll("#buySellSeg [data-buysell]"),
      function (el) {
        var on = el.dataset.buysell === v;
        el.classList.toggle("sel", on);
        el.setAttribute("aria-checked", on ? "true" : "false");
      });
    var sell = v === "sell";
    $("paidSeg").classList.toggle("hidden", sell);
    $("askBox").classList.toggle("hidden", sell);
    $("destChips").classList.toggle("hidden", sell);
    $("paidAmtBox").classList.remove("hidden");
    $("fPriceLabel").textContent = sell ? "Sold for ($ per card)" : "Paid ($ per card)";
    $("quickAddBtn").textContent = sell ? "Save sale" : "Save purchase";
    if (!sell) setPaidStatus(state.paidStatus);
    renderMarketLine();
  }
  Array.prototype.forEach.call(document.querySelectorAll("#buySellSeg [data-buysell]"),
    function (el) {
      el.addEventListener("click", function () { setBuySell(el.dataset.buysell); });
    });
  function askPriceVal() {
    var v = $("fAsk").value;
    if (v === "") return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 ? round2(n) : null;
  }
  function currentLine() {
    var p = state.selected;
    if (!p) return null;
    var price = (state.buySell !== "sell" && state.paidStatus === "owned") ? 0 : Number($("fPrice").value);
    if (!(state.buySell !== "sell" && state.paidStatus === "owned") &&
        ($("fPrice").value === "" || !isFinite(price) || price < 0)) return null;
    return {
      side: state.side,
      card: {
        productId: p.id, game: state.game, name: p.name, set: p.set,
        number: p.number, variant: $("fVariant").value.trim(),
        image: p.image, url: p.url,
        marketPrice: state.estimate != null ? state.estimate : p.marketPrice,
      },
      condition: $("fCondition").value,
      paidStatus: state.paidStatus,
      askPrice: askPriceVal(),
      quantity: Math.max(1, Math.floor(Number($("fQty").value) || 1)),
      hasPhoto: !!state.identified,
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
    if (dupe) { dupe.quantity += line.quantity; dupe.hasPhoto = dupe.hasPhoto || line.hasPhoto; }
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
    $("manualQuery").value = ""; if ($("manualNumber")) $("manualNumber").value = ""; state.typedNumber = null;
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
        notice($("logMsg"), state.buySell === "sell" ? "Enter what you sold it for." : "Enter what you paid — or tap Already owned.", "err");
        $("fPrice").focus();
        return;
      }
      $("fPrice").value = Number(price).toFixed(2);
      line = currentLine();
    }
    var btn = $("quickAddBtn");
    var selling = state.buySell === "sell";
    btn.disabled = true;
    loading($("logMsg"), selling ? "Saving sale…" :
      "Adding to your " + binderName(state.dest).toLowerCase() + "…");
    try {
      var d = await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: "deal", mode: selling ? "sell" : "buy",
          saveId: saveIdFor("quick"),
          lines: [{
            side: selling ? "give" : "get", card: line.card, quantity: line.quantity,
            condition: line.condition, pricePer: line.pricePer,
            hasPhoto: !!line.hasPhoto,
            paidStatus: line.paidStatus, askPrice: line.askPrice,
            collection: state.dest,
          }],
          cashToYou: 0, fees: 0, shipping: 0, date: today(),
          note: selling ? "Sold from inventory (scan)" : "Added from search/scan",
        }),
      });
      applyDashboard(d);
      saveIds.quick = null;
      var ptsNote = pointsNote(d);
      var addedName = line.card.name;
      state.selected = null; state.matches = []; state.identified = null;
      $("manualQuery").value = ""; if ($("manualNumber")) $("manualNumber").value = ""; state.typedNumber = null;
      $("photoPreview").innerHTML = "";
      $("identifyNote").innerHTML = "";
      notice($("logMsg"), "");
      state.invFilter = state.dest;
      renderDashboard();
      show("dash");
      $("invHint").textContent = (selling
        ? "Sold " + addedName + " — dashboard updated with your profit/markdown."
        : "Added " + addedName + " to " + binderName(state.dest) +
          ". Tap it to edit paid, condition or your selling price.") + ptsNote;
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

  function binderChips(boxId, selected, onPick) {
    var box = $(boxId); if (!box) return;
    box.innerHTML = allBinders().map(function (b) {
      return '<button type="button" data-binder="' + esc(b.id) + '"' +
        (b.id === selected ? ' class="sel"' : "") + ">" + esc(b.name) + "</button>";
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("[data-binder]"), function (el) {
      el.addEventListener("click", function () { onPick(el.dataset.binder); renderDeal(); });
    });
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
    $("destSelect").value = state.dest;
    $("sourceSelect").value = state.source;
    binderChips("destChipsDeal", state.dest, function (v) { state.dest = v; });
    binderChips("sourceChipsDeal", state.source, function (v) { state.source = v; });
    $("checkoutBtn").textContent = state.mode === "trade" ? "Finish trade"
      : state.mode === "sell" ? "Finish sale" : "Finish buy";
    renderWho();
  }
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
          saveId: saveIdFor("deal"),
          lines: state.deal.map(function (l) {
            return {
              side: l.side, card: l.card, quantity: l.quantity,
              condition: l.condition, pricePer: l.pricePer,
              hasPhoto: !!l.hasPhoto,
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
      saveIds.deal = null;
      renderDone(d.deal, d);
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
  function renderDone(deal, resp) {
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
    var ptsNote = pointsNote(resp);
    $("doneRecap").innerHTML = '<div class="recap">' + lines + cashLine +
      (ptsNote ? '<div style="margin-top:6px"><strong>' + esc(ptsNote.trim()) +
        '</strong> — pending club verification</div>' : "") +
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

  function isGraded(c) { return /^(PSA|BGS)\b/.test(String(c || "")); }
  // Graded cards: only the owner's graded value counts as their value.
  // Raw TCGplayer market is shown labeled "Raw", never as the slab market.
  function effValue(it) {
    return isGraded(it.condition)
      ? (it.gradedValue != null ? it.gradedValue : null)
      : it.marketPrice;
  }
  function tcgSearch(it) {
    var q = [it.name, it.number, it.condition].filter(Boolean).join(" ");
    return "https://www.tcgplayer.com/search/all/product?q=" + encodeURIComponent(q);
  }
  function collectrSearch(it) {
    // Root search path; grade in the query returns zero Collectr results.
    var q = [String(it.name || "").replace(/\s*\([^)]*\)\s*$/, ""), it.number]
      .filter(Boolean).join(" ");
    return "https://app.getcollectr.com/?query=" + encodeURIComponent(q);
  }
  function ebaySearch(it, sold) {
    var q = [it.name, it.number, it.condition].filter(Boolean).join(" ");
    return "https://www.ebay.com/sch/i.html?_nkw=" + encodeURIComponent(q) +
      (sold ? "&LH_Sold=1&LH_Complete=1" : "&LH_BIN=1");
  }
  function paidLabel(it) {
    if (it.paidStatus === "unpaid") {
      return '<span class="badge-unpaid">Not paid' +
        (it.owedPer ? " · owe " + money(it.owedPer) : "") + "</span>";
    }
    if (it.paidStatus === "owned" || !(it.costBasisPer > 0)) return "Already owned";
    return "Paid " + money(it.costBasisPer);
  }
  function askLabel(it) {
    if (it.askPrice == null) return "";
    var v = effValue(it);
    var pct = v > 0 ? Math.round((it.askPrice / v - 1) * 100) : null;
    var vs = isGraded(it.condition) ? " vs " + it.condition + " value" : " vs market";
    var tag = pct == null ? "" : pct < 0 ? " · markdown " + pct + "%" + vs
      : pct > 0 ? " · markup +" + pct + "%" + vs : " · at" + vs.replace(" vs", "");
    return '<span class="badge-ask">Selling ' + money(it.askPrice) + tag + "</span>";
  }
  function itemHtml(it) {
    var v = effValue(it);
    var pl = it.paidStatus === "paid" && v != null
      ? (v - (it.costBasisPer || 0)) * it.quantity : null;
    var graded = isGraded(it.condition);
    var rightMain = v != null ? money(v * it.quantity) : "—";
    var rightSub = graded
      ? (v != null ? it.condition + " value (yours)" : it.condition + " value not set — tap to add")
        + (it.marketPrice != null ? "<br>Raw market " + money(it.marketPrice) : "")
      : "market";
    return '<button type="button" class="inv-row" data-edit="' + esc(it.id) + '">' +
      (it.image ? '<img alt="" src="' + esc(it.image) + '">' : "<span></span>") +
      '<span><span class="nm">' + esc(it.name) +
      (it.quantity > 1 ? " ×" + esc(it.quantity) : "") + "</span>" +
      '<span class="meta" style="display:block">' + esc(it.condition) +
      " · " + esc(binderName(it.collection)) +
      (it.number ? " · " + esc(it.number) : "") + "<br>" +
      paidLabel(it) + (askLabel(it) ? "<br>" + askLabel(it) : "") +
      (it.notes ? "<br>" + esc(it.notes) : "") + "</span></span>" +
      '<span class="right"><span class="mkt">' + rightMain + "</span>" +
      '<span class="sub" style="display:block">' + rightSub +
      (pl != null ? '<br><span class="' + cls(pl) + '">' + signed(pl) + "</span>" : "") +
      "</span></span></button>";
  }

  // Paid vs market vs my selling price, rolled up: are we priced to move?
  function markdownLine() {
    var ask = 0, mkt = 0, n = 0;
    state.items.forEach(function (it) {
      var v = effValue(it);
      if (it.askPrice != null && v > 0) {
        ask += it.askPrice * it.quantity; mkt += v * it.quantity; n++;
      }
    });
    if (!n || !mkt) return '<p class="hint">Set your selling price on a card to see your markdown vs market here.</p>';
    var pct = Math.round((ask / mkt - 1) * 100);
    return '<p class="hint">Your prices: ' + money(ask) + " vs market " + money(mkt) +
      " — " + (pct < 0 ? "markdown " + pct + "% to move them"
        : pct > 0 ? "markup +" + pct + "% over market" : "priced at market") +
      " (" + n + " priced)</p>";
  }
  function renderDashboard() {
    var s = state.summary;
    if (s && state.user) {
      $("tiles").innerHTML = '<div class="totals3">' +
        '<div class="t"><b>' + money(s.marketValue) + "</b><span>Market value</span></div>" +
        '<div class="t"><b>' + money(s.costBasis) + "</b><span>Paid</span></div>" +
        '<div class="t"><b class="' + cls(s.unrealizedProfit) + '">' +
          signed(s.unrealizedProfit) + "</b><span>Profit · " + esc(s.units) +
          " cards</span></div></div>" + markdownLine();
      var movers = (s.topMovers || []).filter(function (m) { return m.pl !== 0; });
      $("movers").innerHTML = movers.length
        ? '<section class="block"><h2 class="block-title">Top movers</h2>' +
          movers.map(function (m) {
            return '<div class="tile"><div class="k">' + esc(m.name) +
              (m.quantity > 1 ? " ×" + esc(m.quantity) : "") +
              ' <span class="muted">paid ' + money(m.costBasisPer) +
              " → " + money(m.marketPrice) +
              (m.graded ? " (" + esc(m.condition) + " value)" : "") + '</span></div>' +
              '<div class="v ' + cls(m.pl) + '">' + signed(m.pl) + "</div></div>";
          }).join("") + "</section>"
        : "";
    } else {
      $("tiles").innerHTML = "";
      $("movers").innerHTML = "";
    }

    $("invTools").classList.toggle("hidden", !state.user);
    var filters = [{ id: "all", name: "All" }].concat(allBinders(),
      [{ id: "unpaid", name: "Not paid" }]);
    if (!filters.some(function (f) { return f.id === state.invFilter; })) {
      state.invFilter = "all";
    }
    $("invFilters").innerHTML = filters.map(function (f) {
      return '<button type="button" data-filter="' + esc(f.id) + '" role="radio" ' +
        'aria-checked="' + (state.invFilter === f.id) + '"' +
        (state.invFilter === f.id ? ' class="sel"' : "") + ">" +
        esc(f.name) + "</button>";
    }).join("");
    Array.prototype.forEach.call($("invFilters").querySelectorAll("[data-filter]"),
      function (el) {
        el.addEventListener("click", function () {
          state.invFilter = el.dataset.filter;
          renderDashboard();
        });
      });

    var q = state.invQuery.trim().toLowerCase();
    var items = !state.user ? [] : state.items.filter(function (it) {
      if (state.invFilter === "unpaid" && it.paidStatus !== "unpaid") return false;
      if (state.invFilter !== "all" && state.invFilter !== "unpaid" &&
          (it.collection || "inventory") !== state.invFilter) return false;
      if (q && (it.name + " " + (it.set || "") + " " + (it.number || "") +
          " " + it.condition).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    $("binderSections").innerHTML = !state.user ? ""
      : items.length
        ? '<div class="inv">' + items.map(itemHtml).join("") + "</div>"
        : '<div class="notice">' + (state.items.length
            ? "No cards match that search/filter."
            : "No cards yet. Scan one and tap Add to inventory.") + "</div>";
    Array.prototype.forEach.call(
      $("binderSections").querySelectorAll("[data-edit]"), function (el) {
        el.addEventListener("click", function () { openEdit(el.dataset.edit); });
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

  $("invSearch").addEventListener("input", function () {
    state.invQuery = $("invSearch").value;
    renderDashboard();
    var s = $("invSearch");
    s.focus();
    try { s.setSelectionRange(s.value.length, s.value.length); } catch (e) {}
  });
  var rab=$("refreshAllBtn"); if(rab) rab.addEventListener("click", function () { refreshAllPrices(); });

  // ---------- edit sheet ----------
  function setEditPaid(s) {
    state.editPaid = s;
    Array.prototype.forEach.call(document.querySelectorAll("#ePaidSeg [data-epaid]"),
      function (el) {
        var on = el.dataset.epaid === s;
        el.classList.toggle("sel", on);
        el.setAttribute("aria-checked", on ? "true" : "false");
      });
    $("ePaidBox").classList.toggle("hidden", s === "owned");
    $("ePaidLabel").textContent = s === "unpaid"
      ? "Owed ($ per card)" : "Paid ($ per card)";
  }
  Array.prototype.forEach.call(document.querySelectorAll("#ePaidSeg [data-epaid]"),
    function (el) {
      el.addEventListener("click", function () { setEditPaid(el.dataset.epaid); });
    });
  function editEff(it) {
    if (!it) return null;
    if (isGraded($("eCondition").value)) {
      var gv = $("eGradedValue").value;
      return gv === "" ? null : Number(gv);
    }
    return it.marketPrice;
  }
  function syncGradedBox(it) {
    var cond = $("eCondition").value;
    var graded = isGraded(cond);
    $("eGradedBox").classList.toggle("hidden", !graded);
    if (graded && it) {
      $("eGradedLabel").textContent = cond + " value ($) — your number";
      $("eGradedHint").textContent =
        "No free " + cond.split(" ")[0] + " price feed exists, so this is your number — " +
        "check eBay / TCGplayer / Collectr, then type it. " +
        (it.marketPrice != null ? "Raw (ungraded) market is " + money(it.marketPrice) + "." : "");
      var q = Object.assign({}, it, { condition: cond });
      $("eEbaySold").href = ebaySearch(q, true);
      $("eEbaySold").textContent = "▶ eBay " + cond + " SOLD prices";
      $("eEbayList").href = ebaySearch(q, false);
      $("eEbayList").textContent = "▶ eBay " + cond + " listings";
      $("eTcgGraded").href = tcgSearch(q);
      $("eTcgGraded").textContent = "▶ TCGplayer " + cond + " listings";
      var ec = $("eCollectr");
      if (ec) { ec.href = collectrSearch(q); ec.textContent = "▶ Collectr " + cond + " price check"; }
    }
  }
  function askHint(it) {
    var v = $("eAsk").value;
    var base = editEff(it);
    var label = isGraded($("eCondition").value)
      ? $("eCondition").value + " value" : "Market";
    if (!it || base == null) {
      $("eAskHint").textContent = it && isGraded($("eCondition").value)
        ? "Set your " + label + " below and markup/profit use it." : "";
      return;
    }
    if (v === "") {
      $("eAskHint").textContent = label + " is " + money(base) + " right now.";
      return;
    }
    var pct = Math.round((Number(v) / base - 1) * 100);
    $("eAskHint").textContent = label + " " + money(base) + " · your price is " +
      (pct === 0 ? "at it" : Math.abs(pct) + "% " + (pct > 0 ? "above" : "below") + " it") + ".";
  }
  function openEdit(id) {
    var it = state.items.find(function (x) { return x.id === id; });
    if (!it) return;
    state.editId = id;
    state.editQty = it.quantity;
    $("eImg").src = it.image || "";
    $("eImg").style.visibility = it.image ? "visible" : "hidden";
    $("eName").textContent = it.name;
    $("eMeta").textContent = [it.set, it.number,
      it.marketPrice != null
        ? (isGraded(it.condition) ? "Raw market " : "Market ") + money(it.marketPrice) : "",
      isGraded(it.condition) && it.gradedValue != null
        ? it.condition + " value " + money(it.gradedValue) : ""]
      .filter(Boolean).join(" · ");
    $("eCondition").value = it.condition;
    setEditPaid(it.paidStatus || (it.costBasisPer > 0 ? "paid" : "owned"));
    $("ePaidPer").value = it.paidStatus === "unpaid"
      ? (it.owedPer != null ? it.owedPer : "")
      : (it.costBasisPer ? it.costBasisPer : "");
    $("eAsk").value = it.askPrice != null ? it.askPrice : "";
    $("eGradedValue").value = it.gradedValue != null ? it.gradedValue : "";
    syncGradedBox(it);
    askHint(it);
    $("eQty").textContent = state.editQty;
    $("eBinder").value = it.collection || "inventory";
    $("eBinderChips").innerHTML = allBinders().map(function (b) {
      return '<button type="button" data-ebinder="' + esc(b.id) + '"' +
        ((it.collection || "inventory") === b.id ? ' class="sel"' : "") + ">" +
        esc(b.name) + "</button>";
    }).join("");
    Array.prototype.forEach.call($("eBinderChips").querySelectorAll("[data-ebinder]"),
      function (el) { el.addEventListener("click", function () {
        $("eBinder").value = el.dataset.ebinder;
        Array.prototype.forEach.call($("eBinderChips").children, function (c) {
          c.classList.toggle("sel", c === el);
        });
      }); });
    $("eCondChips").innerHTML = GRADES.map(function (g) {
      return '<button type="button" data-econd="' + esc(g) + '"' +
        (it.condition === g ? ' class="sel"' : "") + ">" + esc(g) + "</button>";
    }).join("");
    Array.prototype.forEach.call($("eCondChips").querySelectorAll("[data-econd]"),
      function (el) { el.addEventListener("click", function () {
        $("eCondition").value = el.dataset.econd;
        syncGradedBox(it); askHint(it);
        Array.prototype.forEach.call($("eCondChips").children, function (c) {
          c.classList.toggle("sel", c === el);
        });
      }); });
    $("eNotes").value = it.notes || "";
    notice($("editMsg"), "");
    $("editSheet").classList.remove("hidden");
  }
  function closeEdit() {
    $("editSheet").classList.add("hidden");
    state.editId = null;
  }
  $("editClose").addEventListener("click", closeEdit);
  $("editBack").addEventListener("click", closeEdit);
  $("editBackBtn").addEventListener("click", closeEdit);
  $("eQtyDec").addEventListener("click", function () {
    state.editQty = Math.max(1, state.editQty - 1);
    $("eQty").textContent = state.editQty;
  });
  $("eQtyInc").addEventListener("click", function () {
    state.editQty += 1;
    $("eQty").textContent = state.editQty;
  });
  $("eAsk").addEventListener("input", function () {
    askHint(state.items.find(function (x) { return x.id === state.editId; }));
  });
  $("eGradedValue").addEventListener("input", function () {
    askHint(state.items.find(function (x) { return x.id === state.editId; }));
  });
  $("editSave").addEventListener("click", async function () {
    if (!state.editId) return;
    var btn = $("editSave");
    btn.disabled = true;
    try {
      applyDashboard(await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: "edit-item", itemId: state.editId,
          condition: $("eCondition").value,
          quantity: state.editQty,
          collection: $("eBinder").value,
          paidStatus: state.editPaid,
          paidPer: $("ePaidPer").value === "" ? 0 : Number($("ePaidPer").value),
          askPrice: $("eAsk").value === "" ? null : Number($("eAsk").value),
          gradedValue: $("eGradedValue").value === "" ? null : Number($("eGradedValue").value),
          notes: $("eNotes").value.trim(),
        }),
      }));
      closeEdit();
      $("invHint").textContent = "Saved. Tap a card to edit it again.";
    } catch (e) {
      notice($("editMsg"), e.message, "err");
    } finally { btn.disabled = false; }
  });
  $("eSell").addEventListener("click", function () {
    var id = state.editId; closeEdit(); itemAction("sell", id);
  });
  $("eTrade").addEventListener("click", function () {
    var id = state.editId; closeEdit(); itemAction("trade", id);
  });
  $("eRefresh").addEventListener("click", function () {
    itemAction("refresh", state.editId);
  });
  $("eDelete").addEventListener("click", function () {
    var id = state.editId; closeEdit(); itemAction("delete", id);
  });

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
    if (btn) { btn.disabled = false; btn.textContent = "Refresh all market prices"; }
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
      var mt2=$("modeTagline"); if(mt2) mt2.textContent = TAGLINES[act];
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

  // ---------- batch scan: many cards, one photo / keep scanning ----------
  // Step 1 photo(s) -> Step 2 check cards -> Step 3 bought/sold + where
  // they go -> Step 4 save all. Buttons only; typing is just prices.
  var batch = { photos: [], items: [], busy: false, buySell: "buy",
    dest: "inventory", pct: 80, seq: 0 };
  var COND_CYCLE = ["Near Mint", "Lightly Played", "Moderately Played",
    "Heavily Played", "Damaged", "Raw", "PSA 10", "PSA 9", "BGS 9.5"];

  function batchTotalsCalc() {
    var mkt = 0, paid = 0, n = 0;
    batch.items.forEach(function (it) {
      if (!it.checked || !it.selected) return;
      n++;
      if (it.selected.marketPrice != null) mkt += it.selected.marketPrice;
      paid += Number(it.price) || 0;
    });
    return { n: n, mkt: round2(mkt), paid: round2(paid) };
  }
  function renderBatchQueue() {
    var html = batch.photos.map(function (ph) {
      return '<div class="q"><img alt="" src="' + ph.thumb + '">' +
        esc(ph.status) + "</div>";
    }).join("");
    $("batchQueue").innerHTML = html;
    $("camQueue").innerHTML = html;
    var reading = batch.photos.filter(function (p) { return p.status === "Reading…"; }).length;
    $("camCount").textContent = batch.photos.length
      ? batch.photos.length + " photo" + (batch.photos.length === 1 ? "" : "s") +
        (reading ? " · reading " + reading + "…" : " · done reading")
      : "";
    if (reading) loading($("batchMsg"),
      "Reading your photos… cards pop in below as we find them.");
    else if (batch.items.length) notice($("batchMsg"),
      "Found " + batch.items.length + " card" + (batch.items.length === 1 ? "" : "s") +
      ". Check them, then Step 3 below.", "ok");
  }
  function renderBatch() {
    renderBatchQueue();
    // Step 3 controls
    Array.prototype.forEach.call($("batchBuySell").querySelectorAll("[data-bbs]"),
      function (el) {
        var on = el.dataset.bbs === batch.buySell;
        el.classList.toggle("sel", on);
        el.setAttribute("aria-checked", on ? "true" : "false");
      });
    Array.prototype.forEach.call($("batchDest").querySelectorAll("[data-bdest]"),
      function (el) {
        var on = el.dataset.bdest === batch.dest;
        el.classList.toggle("sel", on);
        el.setAttribute("aria-checked", on ? "true" : "false");
      });
    $("batchDestLabel").textContent = batch.buySell === "sell"
      ? "Where are they coming from?" : "Where do they go?";
    $("batchPct").innerHTML = [60, 70, 80, 90, 100].map(function (pc) {
      return '<button type="button" data-bpct="' + pc + '"' +
        (batch.pct === pc ? ' class="sel"' : "") + ">" + pc + "%</button>";
    }).join("");
    Array.prototype.forEach.call($("batchPct").querySelectorAll("[data-bpct]"),
      function (el) { el.addEventListener("click", function () {
        batch.pct = Number(el.dataset.bpct);
        batch.items.forEach(function (it) {
          if (it.checked && it.selected && it.selected.marketPrice != null)
            it.price = round2(it.selected.marketPrice * batch.pct / 100);
        });
        renderBatch();
      }); });
    $("batchList").innerHTML = batch.items.length ? batch.items.map(function (it) {
      var p = it.selected;
      var head = p
        ? '<div class="nm">' + esc(p.name) + "</div>" +
          '<div class="meta">' + esc(p.set || "") +
          (p.number ? " · " + esc(p.number) : "") +
          (it.identified.position ? " · " + esc(it.identified.position) : "") +
          "<br>Market " + (p.marketPrice != null ? money(p.marketPrice) : "—") +
          " · " + esc(it.condition) + "</div>"
        : '<div class="nm">' + esc(it.identified.name) + "</div>" +
          '<div class="meta">No price found — tap Fix, or untick it.</div>';
      var fix = it.fixOpen ? '<div class="fix">' +
        (it.matches.length ? it.matches.slice(0, 8).map(function (m, mi) {
          return '<button type="button" data-bfix="' + it.id + ":" + mi + '"' +
            (p && m.id === p.id ? ' class="sel"' : "") + ">" +
            (m.image ? '<img alt="" src="' + esc(m.image) + '">' : "") +
            "<span>" + esc(m.name) + '<span class="meta" style="display:block">' +
            esc(m.set || "") + (m.number ? " · " + esc(m.number) : "") +
            " · " + (m.marketPrice != null ? money(m.marketPrice) : "no price") +
            "</span></span></button>";
        }).join("") : '<div class="meta">No matches found for this one.</div>') +
        "</div>" : "";
      return '<div class="batch-row' + (it.checked ? "" : " off") + '">' +
        '<button type="button" class="chk' + (it.checked ? " on" : "") +
        '" data-bchk="' + it.id + '" aria-label="Include this card">✓</button>' +
        (p && p.image ? '<img alt="" src="' + esc(p.image) + '">' : "<span></span>") +
        "<div>" + head +
        '<div class="row-btns">' +
        '<button type="button" class="btn ghost" data-bfixbtn="' + it.id + '">' +
        (it.fixOpen ? "Close" : "Fix — wrong card?") + "</button>" +
        '<button type="button" class="btn ghost" data-bcond="' + it.id +
        '">Condition: ' + esc(it.condition) + "</button>" +
        '<button type="button" class="btn ghost danger" data-brm="' + it.id +
        '">Remove</button></div></div>' +
        '<input class="price" type="number" min="0" step="0.01" inputmode="decimal" ' +
        'aria-label="Price for this card" data-bprice="' + it.id + '" value="' +
        (it.price != null ? it.price : "") + '">' + fix + "</div>";
    }).join("")
      : '<div class="notice">No cards yet. Add a photo above — lay out up to 10 cards and snap once.</div>';
    function on(sel, fn) {
      Array.prototype.forEach.call($("batchList").querySelectorAll(sel), fn);
    }
    function find(id) { return batch.items.find(function (x) { return x.id === id; }); }
    on("[data-bchk]", function (el) { el.addEventListener("click", function () {
      var it = find(el.dataset.bchk); it.checked = !it.checked; renderBatch(); }); });
    on("[data-brm]", function (el) { el.addEventListener("click", function () {
      batch.items = batch.items.filter(function (x) { return x.id !== el.dataset.brm; });
      renderBatch(); }); });
    on("[data-bfixbtn]", function (el) { el.addEventListener("click", function () {
      var it = find(el.dataset.bfixbtn); it.fixOpen = !it.fixOpen; renderBatch(); }); });
    on("[data-bcond]", function (el) { el.addEventListener("click", function () {
      var it = find(el.dataset.bcond);
      var i = COND_CYCLE.indexOf(it.condition);
      it.condition = COND_CYCLE[(i + 1) % COND_CYCLE.length];
      renderBatch(); }); });
    on("[data-bfix]", function (el) { el.addEventListener("click", function () {
      var parts = el.dataset.bfix.split(":");
      var it = find(parts[0]); var m = it.matches[Number(parts[1])];
      if (!m) return;
      it.selected = m; it.fixOpen = false; it.checked = true;
      it.price = m.marketPrice != null
        ? round2(m.marketPrice * batch.pct / 100) : it.price;
      renderBatch(); }); });
    on("[data-bprice]", function (el) { el.addEventListener("input", function () {
      var it = find(el.dataset.bprice);
      it.price = el.value === "" ? null : Number(el.value);
      renderBatchTotalsOnly(); }); });
    renderBatchTotalsOnly();
  }
  function renderBatchTotalsOnly() {
    var t = batchTotalsCalc();
    var diff = t.mkt ? Math.round((t.paid / t.mkt - 1) * 100) : null;
    $("batchTotals").innerHTML =
      '<div class="tile"><div class="k">' + t.n + " card" + (t.n === 1 ? "" : "s") +
      ' ticked · market total</div><div class="v">' + money(t.mkt) + "</div></div>" +
      '<div class="tile"><div class="k">' +
      (batch.buySell === "sell" ? "You get" : batch.buySell === "owned"
        ? "Value you already own" : "You pay") +
      '</div><div class="v">' + money(t.paid) +
      (diff != null ? ' <span class="muted">(' +
        (diff < 0 ? "markdown " + diff + "%" : diff > 0 ? "markup +" + diff + "%" : "at market") +
        ")</span>" : "") + "</div></div>";
    $("batchSaveBtn").disabled = !t.n;
    $("batchSaveBtn").textContent = t.n
      ? "Save " + t.n + " card" + (t.n === 1 ? "" : "s") + " · " + money(t.paid)
      : "Save all cards";
  }
  async function batchFindMatches(card) {
    var game = card.game === "onepiece" ? "onepiece" : "pokemon";
    var qs = (card.queries && card.queries.length ? card.queries
      : [[card.name, card.number].filter(Boolean).join(" ")]).slice(0, 2);
    var settled = await Promise.allSettled(qs.map(function (q) {
      return api("/api/tcgplayer?game=" + game + "&q=" + encodeURIComponent(q));
    }));
    var seen = {}, merged = [];
    settled.forEach(function (r) {
      if (r.status !== "fulfilled") return;
      (r.value.products || []).forEach(function (p) {
        var k = p.id || (p.name + "|" + p.set + "|" + p.number);
        if (!seen[k]) { seen[k] = 1; merged.push(p); }
      });
    });
    merged.sort(function (a, b) {
      var an = card.number && a.number === card.number ? 0 : 1;
      var bn = card.number && b.number === card.number ? 0 : 1;
      if (an !== bn) return an - bn;
      return (b.marketPrice != null) - (a.marketPrice != null);
    });
    return merged.slice(0, 12);
  }
  async function processBatchQueue() {
    if (batch.busy) return;
    var ph = batch.photos.find(function (p) { return p.status === "Reading…"; });
    if (!ph) return;
    batch.busy = true;
    try {
      var d = await api("/api/identify", { method: "POST",
        body: JSON.stringify({ image: ph.dataUrl, multi: true }) });
      var cards = d.cards || (d.card ? [d.card] : []);
      if (!cards.length) {
        ph.status = "No cards found";
        notice($("batchMsg"),
          "Couldn't find cards in one photo. Try closer, less glare.", "err");
      } else {
        ph.status = cards.length + " found";
        for (var i = 0; i < cards.length; i++) {
          var card = cards[i];
          var matches = await batchFindMatches(card).catch(function () { return []; });
          var sel = matches[0] || null;
          var slab = card.graded ? String(card.graded).toUpperCase()
            .replace(/^BECKETT/, "BGS").replace(/\s+/g, " ").trim() : null;
          batch.items.push({
            id: "b" + (++batch.seq), identified: card, matches: matches,
            selected: sel, checked: !!sel, fixOpen: !sel,
            condition: GRADES.indexOf(slab) >= 0 ? slab : "Near Mint",
            price: sel && sel.marketPrice != null
              ? round2(sel.marketPrice * batch.pct / 100) : null,
          });
          renderBatch();
        }
      }
    } catch (e) {
      ph.status = "Try again";
      notice($("batchMsg"), e.message, "err");
    } finally {
      batch.busy = false;
      renderBatch();
      processBatchQueue();
    }
  }
  function queueBatchPhoto(dataUrl) {
    batch.photos.push({ dataUrl: dataUrl, thumb: dataUrl, status: "Reading…" });
    renderBatch();
    processBatchQueue();
  }
  async function onBatchFiles(ev) {
    var files = Array.prototype.slice.call(ev.target.files || []);
    ev.target.value = "";
    if (!files.length) return;
    if (requireProfile()) return;
    show("batch"); renderBatch();
    for (var i = 0; i < files.length; i++) {
      try { queueBatchPhoto(await downscale(files[i], 1400, 0.8)); }
      catch (e) { notice($("batchMsg"), e.message, "err"); }
    }
  }
  $("batchInput").addEventListener("change", onBatchFiles);
  $("batchCamInput").addEventListener("change", onBatchFiles);
  $("batchMoreBtn").addEventListener("click", function () { $("batchInput").click(); });
  $("batchBackBtn").addEventListener("click", function () { show("home"); });
  $("batchAllBtn").addEventListener("click", function () {
    batch.items.forEach(function (it) { it.checked = !!it.selected; }); renderBatch(); });
  $("batchNoneBtn").addEventListener("click", function () {
    batch.items.forEach(function (it) { it.checked = false; }); renderBatch(); });
  Array.prototype.forEach.call($("batchBuySell").querySelectorAll("[data-bbs]"),
    function (el) { el.addEventListener("click", function () {
      batch.buySell = el.dataset.bbs;
      batch.pct = batch.buySell === "buy" ? 80 : 100;
      batch.items.forEach(function (it) {
        if (it.selected && it.selected.marketPrice != null)
          it.price = round2(it.selected.marketPrice * batch.pct / 100);
      });
      renderBatch(); }); });
  Array.prototype.forEach.call($("batchDest").querySelectorAll("[data-bdest]"),
    function (el) { el.addEventListener("click", function () {
      batch.dest = el.dataset.bdest; renderBatch(); }); });
  $("batchSaveBtn").addEventListener("click", async function () {
    var chosen = batch.items.filter(function (it) { return it.checked && it.selected; });
    if (!chosen.length) return;
    if (!state.user) {
      notice($("batchSaveMsg"),
        "Create your profile first — your cards save to your profile.", "err");
      show("home"); requireProfile(); return;
    }
    var btn = $("batchSaveBtn"); btn.disabled = true; btn.textContent = "Saving…";
    try {
      var mode = batch.buySell === "sell" ? "sell" : "buy";
      var d = await api("/api/inventory", { method: "POST", body: JSON.stringify({
        action: "deal", mode: mode, date: today(), saveId: saveIdFor("batch"),
        lines: chosen.map(function (it) {
          var p = it.selected;
          return { side: mode === "sell" ? "give" : "get",
            card: { productId: p.id, game: it.identified.game, name: p.name,
              set: p.set, number: p.number, variant: p.variant || "",
              image: p.image, url: p.url, marketPrice: p.marketPrice },
            quantity: 1, condition: it.condition, hasPhoto: true,
            pricePer: Number(it.price) || 0,
            paidStatus: batch.buySell === "owned" ? "owned" : "paid",
            collection: batch.dest };
        }),
      }) });
      applyDashboard(d);
      saveIds.batch = null;
      var batchPts = pointsNote(d);
      var batchCount = chosen.length;
      batch.items = []; batch.photos = [];
      state.invFilter = batch.dest;
      renderDashboard();
      setMode("collection");
      $("invHint").textContent = "Saved " + batchCount +
        (batchCount === 1 ? " card" : " cards") + " to " +
        binderName(batch.dest) + "." + batchPts;
      notice($("batchSaveMsg"), "", "");
    } catch (e) {
      notice($("batchSaveMsg"), e.message, "err");
    } finally { btn.disabled = false; renderBatchTotalsOnly(); }
  });

  // Continuous camera: stays open, snap as many as you want.
  var camStream = null;
  async function openCamera() {
    if (requireProfile()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $("batchCamInput").click(); return;
    }
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" }, audio: false });
      $("camVideo").srcObject = camStream;
      $("camWrap").classList.remove("hidden");
      renderBatchQueue();
    } catch (e) {
      // No camera permission here — the normal camera picker still works.
      $("batchCamInput").click();
    }
  }
  function closeCamera() {
    if (camStream) camStream.getTracks().forEach(function (t) { t.stop(); });
    camStream = null;
    $("camWrap").classList.add("hidden");
  }
  $("contScanBtn").addEventListener("click", openCamera);
  $("camSnapBtn").addEventListener("click", function () {
    var v = $("camVideo");
    if (!v.videoWidth) return;
    var max = 1400;
    var scale = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
    queueBatchPhoto(canvas.toDataURL("image/jpeg", 0.8));
    $("camSnapBtn").textContent = "✓ Got it — snap next";
    setTimeout(function () { $("camSnapBtn").textContent = "📸 Snap"; }, 900);
  });
  $("camDoneBtn").addEventListener("click", function () {
    closeCamera(); show("batch"); renderBatch();
  });
  var refreshTop = $("refreshPricesTopBtn");
  if (refreshTop) refreshTop.addEventListener("click", function () { refreshAllPrices(); });


  setPaidStatus("paid");
  $("dDate").value = today();
  setSide("get");
  show("home");
  checkAuth().then(function () {
    // Deep link from Search: /inventory?game=onepiece&q=Dracule+Mihawk+ST12-003
    try {
      var params = new URLSearchParams(location.search);
      var editId = params.get("edit");
      if (editId && state.user) {
        renderDashboard(); show("dash"); openEdit(editId);
      }
      var q = params.get("q");
      if (q) {
        setGame(params.get("game") || "pokemon");
        $("manualQuery").value = q;
        if (state.user) searchMarket(q);
        else { openManual(false); notice($("identifyMsg"),
          "Create your profile, then tap Find my card — " + q + " is ready to add.", "ok"); }
      }
    } catch (e) {}
  });
})();
