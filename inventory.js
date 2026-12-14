// Elite Trading Club — seamless step-by-step inventory flow.
// 1 Scan -> 2 card + market + "did you buy or sell it, for how much?"
// -> 3 "inventory or separate stash?" -> Done. Dashboard is its own screen.
// Scanning works logged out; login is only asked at the save step.
// All API/user text is escaped before it touches innerHTML.
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    user: null,
    game: "pokemon",
    identified: null,
    matches: [],
    selected: null,
    estimate: null,
    mode: "buy",              // "buy" | "sell"
    collection: "inventory",  // "inventory" | "stash"
    items: [],
    transactions: [],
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
  function collectionOf(v) { return v === "stash" ? "stash" : "inventory"; }

  // ---------- screens ----------
  var SCREENS = { scan: 1, card: 2, where: 3, done: 4, dash: 0 };
  function show(name) {
    Object.keys(SCREENS).forEach(function (k) {
      $("screen-" + k).classList.toggle("hidden", k !== name);
    });
    var step = SCREENS[name];
    $("steps").style.display = step ? "" : "none";
    Array.prototype.forEach.call($("steps").children, function (el) {
      var n = Number(el.dataset.step);
      el.classList.toggle("on", n === step);
      el.classList.toggle("done", step > 0 && n < step);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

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
        '<button class="btn ghost" id="viewInvBtn" type="button">View my inventory ›</button>';
      $("viewInvBtn").addEventListener("click", function () { show("dash"); });
      $("dashWho").innerHTML =
        "<span>" + esc(state.user.name || state.user.email) + "</span>" +
        '<button class="btn ghost" id="logoutBtn" type="button">Log out</button>';
      $("logoutBtn").addEventListener("click", async function () {
        await api("/api/auth?action=logout", { method: "POST", body: "{}" }).catch(function () {});
        state.user = null; state.items = []; state.transactions = []; state.summary = null;
        renderWho(); renderDashboard(); show("scan");
      });
    } else {
      $("who").innerHTML = "";
      $("dashWho").innerHTML = "";
    }
    $("authBox").classList.toggle("hidden", !!state.user);
    $("confirmBtn").classList.toggle("hidden", !state.user);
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
      submitLog(); // seamless: finish the save they came here to make
    } catch (e) {
      notice($("authMsg"), e.message, "err");
    }
  }
  $("loginBtn").addEventListener("click", function () { authSubmit("login"); });
  $("registerBtn").addEventListener("click", function () { authSubmit("register"); });

  // ---------- step 1: scan / search ----------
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
        var max = 1280;
        var scale = Math.min(1, max / Math.max(img.width, img.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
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
      var d = await api("/api/identify", {
        method: "POST", body: JSON.stringify({ image: dataUrl }),
      });
      if (d.card && d.card.name) {
        state.identified = d.card;
        setGame(d.card.game);
        var conf = d.card.confidence != null
          ? " · " + Math.round(d.card.confidence * 100) + "% sure" : "";
        $("identifyNote").innerHTML =
          '<div class="notice ok">Looks like ' + esc(d.card.name) +
          (d.card.number ? " " + esc(d.card.number) : "") +
          (d.card.set ? " (" + esc(d.card.set) + ")" : "") + esc(conf) +
          ". Pick the exact match.</div>";
        notice($("identifyMsg"), "");
        var q = d.query || [d.card.name, d.card.number].filter(Boolean).join(" ");
        $("manualQuery").value = q;
        searchMarket(q);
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

  // ---------- step 2: matches, market, buy/sell ----------
  async function searchMarket(query) {
    show("card");
    $("matchBox").classList.remove("hidden");
    $("matches").innerHTML = '<div class="notice"><span class="spin"></span>Searching TCGplayer…</div>';
    $("cardMarket").classList.add("hidden");
    try {
      var d = await api("/api/tcgplayer?game=" + encodeURIComponent(state.game) +
        "&q=" + encodeURIComponent(query));
      state.matches = (d.products || []).slice(0, 8);
      if (!state.matches.length) {
        $("matches").innerHTML =
          '<div class="notice err">No TCGplayer matches for “' + esc(query) +
          '”. Go back and check the spelling, or add the card number.</div>';
        return;
      }
      renderMatches();
      selectMatch(0);
    } catch (e) {
      $("matches").innerHTML = '<div class="notice err">' + esc(e.message) + "</div>";
    }
  }

  function renderMatches() {
    $("matchBox").classList.toggle("hidden", state.matches.length < 2);
    $("matches").innerHTML = state.matches.map(function (p, i) {
      return '<button type="button" class="match' +
        (state.selected && state.selected.id === p.id ? " sel" : "") +
        '" data-i="' + i + '">' +
        (p.image ? '<img alt="" src="' + esc(p.image) + '">' : "") +
        '<div class="nm">' + esc(p.name) + "</div>" +
        '<div class="st">' + esc(p.set || "") + (p.number ? " · " + esc(p.number) : "") + "</div>" +
        '<div class="pr">' + (p.marketPrice != null ? money(p.marketPrice) + " market" : "No market price") + "</div>" +
        "</button>";
    }).join("");
    Array.prototype.forEach.call($("matches").querySelectorAll(".match"), function (el) {
      el.addEventListener("click", function () { selectMatch(Number(el.dataset.i)); });
    });
  }

  async function selectMatch(i) {
    var p = state.matches[i];
    if (!p) return;
    state.selected = p;
    state.estimate = null;
    renderMatches();
    $("cardMarket").classList.remove("hidden");
    $("marketCard").innerHTML =
      '<div class="card-head">' +
      (p.image ? '<img alt="" src="' + esc(p.image) + '">' : "") +
      '<div><div class="nm">' + esc(p.name) + "</div>" +
      '<div class="muted small">' + esc(p.set || "") +
      (p.number ? " · " + esc(p.number) : "") +
      (p.rarity ? " · " + esc(p.rarity) : "") + "</div></div></div>";
    $("sources").innerHTML =
      '<div class="notice"><span class="spin"></span>Pulling TCGplayer, eBay and PriceCharting…</div>';
    $("estimate").innerHTML = "";
    notice($("logMsg"), "");

    var query = [p.name, p.number].filter(Boolean).join(" ");
    var pcQuery = [p.name, p.number, p.set].filter(Boolean).join(" ");
    var results = await Promise.allSettled([
      p.id ? api("/api/tcgplayer?id=" + encodeURIComponent(p.id))
           : Promise.reject(new Error("no product id")),
      api("/api/ebay?game=" + encodeURIComponent(state.game) + "&q=" + encodeURIComponent(query)),
      api("/api/inventory?action=pricecharting&q=" + encodeURIComponent(pcQuery)),
    ]);
    if (state.selected !== p) return; // user picked another match meanwhile
    renderMarket(p, results[0], results[1], results[2]);
    if (state.estimate != null) $("fPrice").value = state.estimate.toFixed(2);
  }

  function sourceRow(title, amt, sub) {
    return '<div class="source"><div><h3>' + esc(title) + "</h3>" +
      (sub ? '<div class="sub">' + sub + "</div>" : "") + "</div>" +
      (amt != null ? '<div class="amt">' + money(amt) + "</div>" : "") + "</div>";
  }

  function renderMarket(p, tcgR, ebayR, pcR) {
    var values = [];
    var html = "";

    var tcg = tcgR.status === "fulfilled" ? tcgR.value : null;
    var lastSale = tcg && tcg.sales && tcg.sales[0];
    var nmMedian = tcg && tcg.history ? tcg.history.nearMint30dMedian : null;
    var tcgSub = [];
    if (p.marketPrice != null) {
      tcgSub.push("Market price");
      values.push({ label: "TCGplayer market", value: p.marketPrice });
    }
    if (lastSale) {
      tcgSub.push("Last sold " + money(lastSale.price) +
        (lastSale.condition ? " · " + esc(lastSale.condition) : "") +
        (lastSale.date ? " · " + esc(String(lastSale.date).slice(0, 10)) : ""));
    }
    if (nmMedian != null) {
      tcgSub.push("30-day Near Mint median " + money(nmMedian) +
        " (" + esc(tcg.history.nearMint30dCount) + " sales)");
    }
    if (p.marketPrice == null && !lastSale) tcgSub.push("No TCGplayer price came back.");
    if (p.url) tcgSub.push('<a href="' + esc(p.url) + '" target="_blank" rel="noopener">TCGplayer ›</a>');
    html += sourceRow("TCGplayer", p.marketPrice, tcgSub.join("<br>"));

    var ebay = ebayR.status === "fulfilled" ? ebayR.value : null;
    var ebayAmt = null, ebaySub = [];
    if (ebay && ebay.sales && ebay.sales.length) {
      var ebayMedian = median(ebay.sales.map(function (s) { return s.price; }));
      ebayAmt = ebay.sales[0].price;
      ebaySub.push("Last sold" + (ebay.sales[0].date ? " · " + esc(ebay.sales[0].date) : ""));
      if (ebayMedian != null) {
        ebaySub.push("Median of " + ebay.sales.length + " recent sales: " + money(ebayMedian));
        values.push({ label: "eBay sold median", value: ebayMedian });
      }
    } else if (ebay && ebay.blocked) {
      ebaySub.push("eBay blocks cloud servers from reading sold prices — tap through for the real listings.");
    } else {
      ebaySub.push("No eBay sold listings came back.");
    }
    if (ebay && ebay.url) {
      ebaySub.push('<a href="' + esc(ebay.url) + '" target="_blank" rel="noopener">eBay sold listings ›</a>');
    }
    html += sourceRow("eBay sold", ebayAmt, ebaySub.join("<br>"));

    var pc = pcR.status === "fulfilled" ? pcR.value : null;
    var pcAmt = null, pcSub = [];
    if (pc && pc.product && pc.product.ungraded != null) {
      pcAmt = pc.product.ungraded;
      pcSub.push("Ungraded" + (pc.product.name ? " · " + esc(pc.product.name) : ""));
      if (pc.product.graded != null) pcSub.push("Graded: " + money(pc.product.graded));
      values.push({ label: "PriceCharting ungraded", value: pc.product.ungraded });
    } else if (pc && pc.needsToken) {
      pcSub.push("Live prices need a paid PriceCharting token — tap through for now.");
    } else {
      pcSub.push(esc((pc && pc.message) || "No PriceCharting price came back."));
    }
    if (pc && pc.searchUrl) {
      pcSub.push('<a href="' + esc(pc.searchUrl) + '" target="_blank" rel="noopener">PriceCharting ›</a>');
    }
    html += sourceRow("PriceCharting", pcAmt, pcSub.join("<br>"));

    $("sources").innerHTML = html;
    state.estimate = median(values.map(function (v) { return v.value; }));
    $("estimate").innerHTML = state.estimate != null
      ? '<div class="estimate"><div><div class="muted small">Market estimate</div>' +
        '<div class="muted small">Median of ' +
        esc(values.map(function (v) { return v.label; }).join(", ")) + "</div></div>" +
        '<div class="amt">' + money(state.estimate) + "</div></div>"
      : '<div class="notice">No source returned a price, so no estimate — enter what you actually paid or got.</div>';
  }

  function setMode(mode) {
    state.mode = mode;
    $("buyBtn").classList.toggle("sel", mode === "buy");
    $("sellBtn").classList.toggle("sel", mode === "sell");
    $("fPriceLabel").textContent = mode === "buy"
      ? "For how much? ($ per card you paid)"
      : "For how much? ($ per card you got)";
  }
  $("buyBtn").addEventListener("click", function () { setMode("buy"); });
  $("sellBtn").addEventListener("click", function () { setMode("sell"); });
  $("moreToggle").addEventListener("click", function () {
    var open = $("moreDetails").classList.toggle("hidden") === false;
    $("moreToggle").setAttribute("aria-expanded", open ? "true" : "false");
  });
  $("backToScan").addEventListener("click", function () { show("scan"); });

  $("toWhereBtn").addEventListener("click", function () {
    if (!state.selected) { notice($("logMsg"), "Pick the exact card first.", "err"); return; }
    var price = Number($("fPrice").value);
    if ($("fPrice").value === "" || !isFinite(price) || price < 0) {
      notice($("logMsg"), "Enter how much — that's what your profit math runs on.", "err");
      $("fPrice").focus();
      return;
    }
    notice($("logMsg"), "");
    renderWhere();
    show("where");
  });

  // ---------- step 3: inventory or stash ----------
  function setCollection(c) {
    state.collection = collectionOf(c);
    $("colInventoryBtn").classList.toggle("sel", state.collection === "inventory");
    $("colStashBtn").classList.toggle("sel", state.collection === "stash");
    $("confirmBtn").textContent = state.mode === "sell"
      ? "Record sale"
      : state.collection === "stash" ? "Add to stash" : "Add to inventory";
  }
  $("colInventoryBtn").addEventListener("click", function () { setCollection("inventory"); });
  $("colStashBtn").addEventListener("click", function () { setCollection("stash"); });
  $("backToCard").addEventListener("click", function () { show("card"); });

  function renderWhere() {
    var p = state.selected;
    var qty = Number($("fQty").value) || 1;
    var price = Number($("fPrice").value) || 0;
    $("whereTitle").textContent = state.mode === "sell"
      ? "Selling from inventory or stash?"
      : "Inventory or stash?";
    $("whereRecap").innerHTML =
      '<div class="recap"><strong>' + esc(p.name) + "</strong>" +
      '<span class="muted"> · ' + esc(p.set || "") +
      (p.number ? " · " + esc(p.number) : "") + "</span>" +
      '<div class="muted small" style="margin-top:4px">' +
      (state.mode === "buy" ? "Bought" : "Sold") + " " + esc(qty) + " × " + money(price) +
      " · " + esc($("fCondition").value) +
      (state.estimate != null ? " · market est. " + money(state.estimate) : "") +
      "</div></div>";
    setCollection(state.collection);
    renderWho();
  }

  $("confirmBtn").addEventListener("click", submitLog);

  async function submitLog() {
    var p = state.selected;
    if (!p) return;
    if (!state.user) {
      notice($("confirmMsg"), "Log in above so it saves to your profile.", "err");
      return;
    }
    var btn = $("confirmBtn");
    btn.disabled = true;
    loading($("confirmMsg"),
      state.mode === "buy"
        ? "Adding to your " + (state.collection === "stash" ? "stash" : "inventory") + "…"
        : "Recording the sale…");
    try {
      var d = await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: state.mode,
          collection: state.collection,
          card: {
            productId: p.id, game: state.game, name: p.name, set: p.set,
            number: p.number,
            variant: (state.identified && state.identified.variant) || p.variant || "",
            image: p.image, url: p.url,
            marketPrice: state.estimate != null ? state.estimate : p.marketPrice,
          },
          quantity: Number($("fQty").value) || 1,
          condition: $("fCondition").value,
          pricePer: Number($("fPrice").value),
          fees: Number($("fFees").value) || 0,
          shipping: Number($("fShip").value) || 0,
          date: $("fDate").value || today(),
          note: $("fNote").value.trim(),
        }),
      });
      applyDashboard(d);
      renderDone(d.transaction);
      notice($("confirmMsg"), "");
      show("done");
    } catch (e) {
      notice($("confirmMsg"), e.message, "err");
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- step 4: done ----------
  function tile(label, value, klass) {
    return '<div class="tile"><div class="k">' + esc(label) + '</div><div class="v ' +
      (klass || "") + '">' + esc(value) + "</div></div>";
  }
  function totalsHtml(s) {
    if (!s) return "";
    var inv = (s.byCollection && s.byCollection.inventory) || {};
    var stash = (s.byCollection && s.byCollection.stash) || {};
    return tile("Inventory value", money(inv.marketValue != null ? inv.marketValue : s.marketValue)) +
      tile("Stash value", money(stash.marketValue || 0)) +
      tile("Money in", money(s.moneyIn)) +
      tile("Money out", money(s.moneyOut)) +
      tile("Realized profit", signed(s.realizedProfit), cls(s.realizedProfit)) +
      tile("ROI", s.roiPct == null ? "—" : (s.roiPct > 0 ? "+" : "") + s.roiPct.toFixed(1) + "%", cls(s.roiPct));
  }
  function renderDone(t) {
    var where = t.collection === "stash" ? "stash" : "inventory";
    $("doneTitle").textContent = t.type === "buy"
      ? "Added to your " + where
      : "Sale recorded";
    $("doneRecap").innerHTML =
      '<div class="recap"><strong>' + esc(t.card.name) + "</strong>" +
      '<div class="muted small" style="margin-top:4px">' +
      (t.type === "buy" ? "Bought" : "Sold") + " " + esc(t.quantity) + " × " + money(t.pricePer) +
      " · " + esc(t.condition) + " · " + esc(where) + "<br>" +
      (t.type === "buy"
        ? money(t.total) + " out — the card and the money are in your " + where + "."
        : money(t.total) + " in" +
          (t.profit != null
            ? " · profit " + signed(t.profit) + "."
            : ". Cost wasn't tracked, so profit is unknown.")) +
      "</div></div>";
    $("doneTotals").innerHTML = totalsHtml(state.summary);
  }
  function resetFlow() {
    state.identified = null;
    state.matches = [];
    state.selected = null;
    state.estimate = null;
    setMode("buy");
    setCollection("inventory");
    $("manualQuery").value = "";
    $("photoPreview").innerHTML = "";
    notice($("identifyMsg"), "");
    $("identifyNote").innerHTML = "";
    $("fPrice").value = "";
    $("fQty").value = 1;
    $("fFees").value = 0;
    $("fShip").value = 0;
    $("fNote").value = "";
    $("fDate").value = today();
    show("scan");
  }
  $("scanAnotherBtn").addEventListener("click", resetFlow);
  $("doneViewBtn").addEventListener("click", function () { show("dash"); });
  $("dashBackBtn").addEventListener("click", function () { show("scan"); });

  // ---------- dashboard ----------
  async function loadDashboard() {
    try {
      applyDashboard(await api("/api/inventory"));
    } catch (e) {
      $("inventoryList").innerHTML = '<div class="notice err">' + esc(e.message) + "</div>";
    }
  }
  function applyDashboard(d) {
    state.items = d.items || [];
    state.transactions = d.transactions || [];
    state.summary = d.summary || null;
    renderDashboard();
  }

  function itemHtml(it) {
    var pl = it.marketPrice != null
      ? (it.marketPrice - (it.costBasisPer || 0)) * it.quantity : null;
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
      '<button type="button" class="btn ghost" data-act="refresh" data-id="' + esc(it.id) + '">Refresh market</button>' +
      '<button type="button" class="btn ghost danger" data-act="delete" data-id="' + esc(it.id) + '">Remove</button>' +
      "</div></div></div>";
  }

  function renderDashboard() {
    var s = state.summary;
    if (s) {
      var inv = (s.byCollection && s.byCollection.inventory) || {};
      var stash = (s.byCollection && s.byCollection.stash) || {};
      $("tiles").innerHTML =
        tile("Inventory value", money(inv.marketValue != null ? inv.marketValue : s.marketValue)) +
        tile("Stash value", money(stash.marketValue || 0)) +
        tile("Cost basis", money(s.costBasis)) +
        tile("Unrealized profit", signed(s.unrealizedProfit), cls(s.unrealizedProfit)) +
        tile("Realized profit", signed(s.realizedProfit), cls(s.realizedProfit)) +
        tile("ROI", s.roiPct == null ? "—" : (s.roiPct > 0 ? "+" : "") + s.roiPct.toFixed(1) + "%", cls(s.roiPct)) +
        tile("Money in", money(s.moneyIn)) +
        tile("Money out", money(s.moneyOut)) +
        tile("Cards owned", s.units + (s.distinctItems ? " (" + s.distinctItems + " kinds)" : ""));
    }

    var invItems = state.items.filter(function (it) { return collectionOf(it.collection) === "inventory"; });
    var stashItems = state.items.filter(function (it) { return collectionOf(it.collection) === "stash"; });
    $("inventoryList").innerHTML = invItems.length
      ? '<div class="inv">' + invItems.map(itemHtml).join("") + "</div>"
      : '<div class="notice">Nothing here yet. Scan a card, tap “I bought it”, and put it in your inventory.</div>';
    $("stashList").innerHTML = stashItems.length
      ? '<div class="inv">' + stashItems.map(itemHtml).join("") + "</div>"
      : '<div class="notice">Your stash is empty. Personal collection cards land here.</div>';
    Array.prototype.forEach.call(
      document.querySelectorAll("#inventoryList [data-act], #stashList [data-act]"),
      function (el) {
        el.addEventListener("click", function () {
          itemAction(el.dataset.act, el.dataset.id);
        });
      });

    $("transactions").innerHTML = state.transactions.length
      ? state.transactions.slice(0, 50).map(function (t) {
          return '<div class="txn"><div><span class="pill ' + esc(t.type) + '">' +
            (t.type === "buy" ? "BOUGHT" : "SOLD") + "</span> " +
            "<strong>" + esc(t.card.name) + "</strong>" +
            '<span class="muted"> · ' + esc(t.quantity) + " × " + money(t.pricePer) +
            " · " + esc(t.condition) + " · " + esc(collectionOf(t.collection)) +
            " · " + esc(t.date) + "</span>" +
            (t.note ? '<div class="muted small">' + esc(t.note) + "</div>" : "") +
            '</div><div style="text-align:right"><strong>' +
            (t.type === "buy" ? "-" : "+") + money(Math.abs(t.total)) + "</strong>" +
            (t.type === "sell" && t.profit != null
              ? '<div class="small ' + cls(t.profit) + '">' + signed(t.profit) + " profit</div>"
              : "") +
            "</div></div>";
        }).join("")
      : '<div class="muted small">No buys or sells logged yet.</div>';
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

  async function itemAction(act, id) {
    var item = state.items.find(function (it) { return it.id === id; });
    if (!item) return;
    if (act === "delete") {
      if (!window.confirm("Remove " + item.name + " from your " +
          collectionOf(item.collection) + "? Past buys/sells stay in your ledger.")) return;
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
    } else if (act === "sell") {
      // Jump into step 2/3 prefilled from this item.
      setGame(item.game);
      state.identified = { variant: item.variant || "" };
      state.matches = [{
        id: item.productId, name: item.name, set: item.set, number: item.number,
        rarity: "", marketPrice: item.marketPrice, image: item.image, url: item.url,
        variant: item.variant || "",
      }];
      setMode("sell");
      setCollection(item.collection);
      $("fQty").value = 1;
      $("fCondition").value = item.condition;
      $("fPrice").value = item.marketPrice != null ? Number(item.marketPrice).toFixed(2) : "";
      $("identifyNote").innerHTML = "";
      show("card");
      await selectMatch(0);
      setMode("sell");
      $("fCondition").value = item.condition;
      if (item.marketPrice != null && state.estimate == null) {
        $("fPrice").value = Number(item.marketPrice).toFixed(2);
      }
    }
  }

  $("refreshAllBtn").addEventListener("click", async function () {
    var btn = $("refreshAllBtn");
    btn.disabled = true;
    btn.textContent = "Refreshing…";
    var done = 0;
    var items = state.items.slice();
    for (var i = 0; i < items.length; i++) {
      try { if (await refreshItemMarket(items[i])) done++; } catch (e) { /* keep going */ }
    }
    btn.disabled = false;
    btn.textContent = "Refresh prices";
    if (!done && items.length) {
      window.alert("No fresh market prices came back. TCGplayer may be busy — try again in a bit.");
    }
  });

  $("fDate").value = today();
  setMode("buy");
  setCollection("inventory");
  show("scan");
  checkAuth();
})();
