// Elite Trading Club — photo-to-inventory flow.
// Snap a card -> identify it -> see TCGplayer / eBay / PriceCharting market
// -> "Did you buy it or sell it?" -> it lands in your dashboard.
// All API/user text is escaped before it touches innerHTML.
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    user: null,
    game: "pokemon",
    identified: null,      // {game,name,number,set,variant,confidence}
    matches: [],
    selected: null,        // chosen TCGplayer product
    estimate: null,        // median of available source values
    mode: "buy",           // "buy" | "sell"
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
    var sign = n < 0 ? "-" : "";
    return sign + "$" + Math.abs(n).toLocaleString("en-US", {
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
      ? '<div class="notice ' + (kind || "") + '">' + esc(text) + "</div>"
      : "";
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

  // ---------- auth ----------
  async function checkAuth() {
    try {
      var d = await api("/api/auth");
      state.user = d.user;
    } catch (e) { state.user = null; }
    renderAuth();
    if (state.user) loadDashboard();
  }
  function renderAuth() {
    if (state.user) {
      $("authBox").classList.add("hidden");
      $("app").classList.remove("hidden");
      $("who").innerHTML =
        "<span>" + esc(state.user.name || state.user.email) + "</span>" +
        '<button class="btn ghost" id="logoutBtn" type="button">Log out</button>';
      $("logoutBtn").addEventListener("click", async function () {
        await api("/api/auth?action=logout", { method: "POST", body: "{}" }).catch(function () {});
        state.user = null; state.items = []; state.transactions = []; state.summary = null;
        renderAuth();
      });
    } else {
      $("authBox").classList.remove("hidden");
      $("app").classList.add("hidden");
      $("who").innerHTML = "";
    }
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
      renderAuth();
      loadDashboard();
    } catch (e) {
      notice($("authMsg"), e.message, "err");
    }
  }
  $("loginBtn").addEventListener("click", function () { authSubmit("login"); });
  $("registerBtn").addEventListener("click", function () { authSubmit("register"); });

  // ---------- photo -> identify ----------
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

  $("photoInput").addEventListener("change", async function (ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      loading($("identifyMsg"), "Reading your card…");
      var dataUrl = await downscale(file);
      $("photoPreview").innerHTML =
        '<div class="preview"><img alt="Your card photo" src="' + dataUrl + '">' +
        '<div class="muted small">Got it. Identifying the card and pulling the market…</div></div>';
      var d = await api("/api/identify", {
        method: "POST", body: JSON.stringify({ image: dataUrl }),
      });
      if (d.card && d.card.name) {
        state.identified = d.card;
        state.game = d.card.game === "onepiece" ? "onepiece" : "pokemon";
        $("gameSel").value = state.game;
        var conf = d.card.confidence != null
          ? " · " + Math.round(d.card.confidence * 100) + "% sure" : "";
        notice($("identifyMsg"),
          "Looks like " + d.card.name +
          (d.card.number ? " " + d.card.number : "") +
          (d.card.set ? " (" + d.card.set + ")" : "") + conf +
          ". Pick the exact match below.", "ok");
        var q = d.query || [d.card.name, d.card.number].filter(Boolean).join(" ");
        $("manualQuery").value = q;
        searchMarket(q);
      } else {
        notice($("identifyMsg"),
          (d.error || "Couldn't read that one.") +
          " Type the name and number below and search — same market, same flow.", "err");
        $("manualQuery").focus();
      }
    } catch (e) {
      notice($("identifyMsg"), e.message + " Type the name and number below instead.", "err");
    } finally {
      ev.target.value = "";
    }
  });

  $("manualBtn").addEventListener("click", function () {
    var q = $("manualQuery").value.trim();
    if (!q) { notice($("identifyMsg"), "Type a card name (number helps a lot).", "err"); return; }
    state.game = $("gameSel").value;
    state.identified = null;
    searchMarket(q);
  });

  // ---------- matches -> market ----------
  async function searchMarket(query) {
    $("matchBox").classList.remove("hidden");
    $("matches").innerHTML = '<div class="notice"><span class="spin"></span>Searching TCGplayer…</div>';
    $("marketBox").classList.add("hidden");
    $("logBox").classList.add("hidden");
    try {
      var d = await api("/api/tcgplayer?game=" + encodeURIComponent(state.game) +
        "&q=" + encodeURIComponent(query));
      state.matches = (d.products || []).slice(0, 8);
      if (!state.matches.length) {
        $("matches").innerHTML =
          '<div class="notice err">No TCGplayer matches for “' + esc(query) +
          '”. Check the spelling or add the card number.</div>';
        return;
      }
      renderMatches();
      selectMatch(0);
    } catch (e) {
      $("matches").innerHTML = '<div class="notice err">' + esc(e.message) + "</div>";
    }
  }

  function renderMatches() {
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
    $("marketBox").classList.remove("hidden");
    $("marketCard").innerHTML =
      '<div class="card"><strong>' + esc(p.name) + "</strong>" +
      '<span class="muted"> · ' + esc(p.set || "") +
      (p.number ? " · " + esc(p.number) : "") +
      (p.rarity ? " · " + esc(p.rarity) : "") + "</span></div>";
    $("sources").innerHTML =
      '<div class="notice"><span class="spin"></span>Pulling TCGplayer, eBay and PriceCharting…</div>';
    $("estimate").innerHTML = "";
    $("logBox").classList.add("hidden");

    var query = [p.name, p.number].filter(Boolean).join(" ");
    var pcQuery = [p.name, p.number, p.set].filter(Boolean).join(" ");
    var results = await Promise.allSettled([
      api("/api/tcgplayer?id=" + encodeURIComponent(p.id)),
      api("/api/ebay?game=" + encodeURIComponent(state.game) + "&q=" + encodeURIComponent(query)),
      api("/api/inventory?action=pricecharting&q=" + encodeURIComponent(pcQuery)),
    ]);
    renderMarket(p, results[0], results[1], results[2]);
    showLogForm();
  }

  function renderMarket(p, tcgR, ebayR, pcR) {
    var values = []; // {label, value} feeding the estimate
    var html = "";

    // TCGplayer
    var tcg = tcgR.status === "fulfilled" ? tcgR.value : null;
    var lastSale = tcg && tcg.sales && tcg.sales[0];
    var nmMedian = tcg && tcg.history ? tcg.history.nearMint30dMedian : null;
    html += '<div class="source"><h3>TCGplayer</h3>';
    if (p.marketPrice != null) {
      html += '<div class="amt">' + money(p.marketPrice) + '</div><div class="muted small">Market price</div>';
      values.push({ label: "TCGplayer market", value: p.marketPrice });
    }
    if (lastSale) {
      html += '<div class="small" style="margin-top:8px">Last sold <strong>' + money(lastSale.price) +
        "</strong>" + (lastSale.condition ? " · " + esc(lastSale.condition) : "") +
        (lastSale.date ? " · " + esc(String(lastSale.date).slice(0, 10)) : "") + "</div>";
    }
    if (nmMedian != null) {
      html += '<div class="small muted">30-day Near Mint median: ' + money(nmMedian) +
        " (" + esc(tcg.history.nearMint30dCount) + " sales)</div>";
    }
    if (p.marketPrice == null && !lastSale) {
      html += '<div class="muted small">No TCGplayer price came back for this one.</div>';
    }
    html += '<div class="small" style="margin-top:8px"><a href="' + esc(p.url) +
      '" target="_blank" rel="noopener">See it on TCGplayer</a></div></div>';

    // eBay
    var ebay = ebayR.status === "fulfilled" ? ebayR.value : null;
    html += '<div class="source"><h3>eBay sold</h3>';
    if (ebay && ebay.sales && ebay.sales.length) {
      var ebayMedian = median(ebay.sales.map(function (s) { return s.price; }));
      var e0 = ebay.sales[0];
      html += '<div class="amt">' + money(e0.price) + '</div>' +
        '<div class="muted small">Last sold' + (e0.date ? " · " + esc(e0.date) : "") + "</div>";
      if (ebayMedian != null) {
        html += '<div class="small muted">Median of ' + ebay.sales.length +
          " recent sales: " + money(ebayMedian) + "</div>";
        values.push({ label: "eBay sold median", value: ebayMedian });
      }
    } else if (ebay && ebay.blocked) {
      html += '<div class="muted small">eBay blocks cloud servers from reading sold prices directly, so no number here — tap through for the real sold listings.</div>';
    } else {
      html += '<div class="muted small">No eBay sold listings came back.</div>';
    }
    if (ebay && ebay.url) {
      html += '<div class="small" style="margin-top:8px"><a href="' + esc(ebay.url) +
        '" target="_blank" rel="noopener">See eBay sold listings</a></div>';
    }
    html += "</div>";

    // PriceCharting
    var pc = pcR.status === "fulfilled" ? pcR.value : null;
    html += '<div class="source"><h3>PriceCharting</h3>';
    if (pc && pc.product && pc.product.ungraded != null) {
      html += '<div class="amt">' + money(pc.product.ungraded) + '</div>' +
        '<div class="muted small">Ungraded price' +
        (pc.product.name ? " · " + esc(pc.product.name) : "") + "</div>";
      if (pc.product.graded != null) {
        html += '<div class="small muted">Graded: ' + money(pc.product.graded) + "</div>";
      }
      values.push({ label: "PriceCharting ungraded", value: pc.product.ungraded });
    } else if (pc && pc.needsToken) {
      html += '<div class="muted small">Live PriceCharting prices need a paid PriceCharting subscription token. Until that is set, tap through:</div>';
    } else {
      html += '<div class="muted small">' + esc((pc && pc.message) || "No PriceCharting price came back.") + "</div>";
    }
    if (pc && pc.searchUrl) {
      html += '<div class="small" style="margin-top:8px"><a href="' + esc(pc.searchUrl) +
        '" target="_blank" rel="noopener">See it on PriceCharting</a></div>';
    }
    html += "</div>";

    $("sources").innerHTML = html;

    state.estimate = median(values.map(function (v) { return v.value; }));
    if (state.estimate != null) {
      $("estimate").innerHTML =
        '<div class="estimate"><div class="muted small">Market estimate — median of ' +
        esc(values.map(function (v) { return v.label; }).join(", ")) + "</div>" +
        '<div class="amt">' + money(state.estimate) + "</div>" +
        '<div class="muted small">Condition and variant move real prices. Your buy/sell price below is what counts for profit.</div></div>';
    } else {
      $("estimate").innerHTML =
        '<div class="notice">No source returned a price, so no estimate — enter what you actually paid or got below.</div>';
    }
  }

  // ---------- buy / sell ----------
  function setMode(mode) {
    state.mode = mode;
    $("buyBtn").classList.toggle("sel", mode === "buy");
    $("sellBtn").classList.toggle("sel", mode === "sell");
    $("fPriceLabel").textContent =
      mode === "buy" ? "What you paid per card ($)" : "What you sold it for, per card ($)";
    $("logSubmit").textContent =
      mode === "buy" ? "Add to my inventory" : "Log the sale";
  }
  $("buyBtn").addEventListener("click", function () { setMode("buy"); });
  $("sellBtn").addEventListener("click", function () { setMode("sell"); });

  function showLogForm() {
    $("logBox").classList.remove("hidden");
    setMode(state.mode || "buy");
    if (state.estimate != null && !$("fPrice").value) {
      $("fPrice").value = state.estimate.toFixed(2);
    }
    if (!$("fDate").value) $("fDate").value = today();
  }

  $("logSubmit").addEventListener("click", async function () {
    var p = state.selected;
    if (!p) { notice($("logMsg"), "Pick the exact card first.", "err"); return; }
    var price = Number($("fPrice").value);
    if (!isFinite(price) || price < 0 || $("fPrice").value === "") {
      notice($("logMsg"), "Enter the price per card — that's what your profit math runs on.", "err");
      return;
    }
    var btn = $("logSubmit");
    btn.disabled = true;
    loading($("logMsg"), state.mode === "buy" ? "Adding to your inventory…" : "Logging the sale…");
    try {
      var d = await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({
          action: state.mode,
          card: {
            productId: p.id, game: state.game, name: p.name, set: p.set,
            number: p.number,
            variant: (state.identified && state.identified.variant) || "",
            image: p.image, url: p.url,
            marketPrice: state.estimate != null ? state.estimate : p.marketPrice,
          },
          quantity: Number($("fQty").value) || 1,
          condition: $("fCondition").value,
          pricePer: price,
          fees: Number($("fFees").value) || 0,
          shipping: Number($("fShip").value) || 0,
          date: $("fDate").value || today(),
          note: $("fNote").value.trim(),
        }),
      });
      applyDashboard(d);
      var t = d.transaction;
      var msg = state.mode === "buy"
        ? "Added. " + t.quantity + " × " + t.card.name + " is in your inventory (" + money(t.total) + " out)."
        : "Sale logged: " + money(t.total) + " in" +
          (t.profit != null ? ", profit " + signed(t.profit) + "." : ". (Cost wasn't in your dashboard, so profit is unknown.)");
      notice($("logMsg"), msg, "ok");
      $("fNote").value = "";
      $("dashTitle").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      notice($("logMsg"), e.message, "err");
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- dashboard ----------
  async function loadDashboard() {
    try {
      applyDashboard(await api("/api/inventory"));
    } catch (e) {
      $("inventory").innerHTML = '<div class="notice err">' + esc(e.message) + "</div>";
    }
  }
  function applyDashboard(d) {
    state.items = d.items || [];
    state.transactions = d.transactions || [];
    state.summary = d.summary || null;
    renderDashboard();
  }

  function tile(label, value, klass) {
    return '<div class="tile"><div class="k">' + esc(label) + '</div><div class="v ' +
      (klass || "") + '">' + esc(value) + "</div></div>";
  }

  function renderDashboard() {
    var s = state.summary;
    if (s) {
      $("tiles").innerHTML =
        tile("Inventory value", money(s.marketValue)) +
        tile("Cost basis", money(s.costBasis)) +
        tile("Unrealized profit", signed(s.unrealizedProfit), cls(s.unrealizedProfit)) +
        tile("Realized profit", signed(s.realizedProfit), cls(s.realizedProfit)) +
        tile("ROI", s.roiPct == null ? "—" : (s.roiPct > 0 ? "+" : "") + s.roiPct.toFixed(1) + "%", cls(s.roiPct)) +
        tile("Money in", money(s.moneyIn)) +
        tile("Money out", money(s.moneyOut)) +
        tile("Cards owned", s.units + (s.distinctItems ? " (" + s.distinctItems + " kinds)" : ""));
    }

    if (!state.items.length) {
      $("inventory").innerHTML =
        '<div class="notice">Nothing in your inventory yet. Snap your first card above, tap “I bought it”, and it lands here.</div>';
    } else {
      $("inventory").innerHTML = '<div class="inv">' + state.items.map(function (it) {
        var pl = it.marketPrice != null
          ? (it.marketPrice - (it.costBasisPer || 0)) * it.quantity : null;
        return '<div class="item">' +
          (it.image ? '<img alt="" src="' + esc(it.image) + '">' : "") +
          "<div><div class=\"nm\">" + esc(it.name) + "</div>" +
          '<div class="meta">' + esc(it.set || "") + (it.number ? " · " + esc(it.number) : "") +
          "<br>" + esc(it.condition) + (it.variant ? " · " + esc(it.variant) : "") +
          " · qty " + esc(it.quantity) + "</div>" +
          '<div class="nums">Cost ' + money(it.costBasisPer) + " ea" +
          (it.marketPrice != null ? " · Market " + money(it.marketPrice) + " ea" : " · Market —") +
          (pl != null ? '<br><span class="' + cls(pl) + '">' + signed(pl) + " unrealized</span>" : "") +
          "</div>" +
          '<div class="acts">' +
          '<button type="button" class="btn ghost" data-act="sell" data-id="' + esc(it.id) + '">Sell</button>' +
          '<button type="button" class="btn ghost" data-act="refresh" data-id="' + esc(it.id) + '">↻ Market</button>' +
          '<button type="button" class="btn ghost danger" data-act="delete" data-id="' + esc(it.id) + '">Remove</button>' +
          "</div></div></div>";
      }).join("") + "</div>";
      Array.prototype.forEach.call($("inventory").querySelectorAll("[data-act]"), function (el) {
        el.addEventListener("click", function () {
          itemAction(el.dataset.act, el.dataset.id);
        });
      });
    }

    if (!state.transactions.length) {
      $("transactions").innerHTML =
        '<div class="muted small">No buys or sells logged yet.</div>';
    } else {
      $("transactions").innerHTML = state.transactions.slice(0, 50).map(function (t) {
        return '<div class="txn"><div><span class="pill ' + esc(t.type) + '">' +
          (t.type === "buy" ? "BOUGHT" : "SOLD") + "</span> " +
          "<strong>" + esc(t.card.name) + "</strong>" +
          '<span class="muted"> · ' + esc(t.quantity) + " × " + money(t.pricePer) +
          " · " + esc(t.condition) + " · " + esc(t.date) + "</span>" +
          (t.note ? '<div class="muted small">' + esc(t.note) + "</div>" : "") +
          '</div><div style="text-align:right"><strong>' +
          (t.type === "buy" ? "-" : "+") + money(Math.abs(t.total)) + "</strong>" +
          (t.type === "sell" && t.profit != null
            ? '<div class="small ' + cls(t.profit) + '">' + signed(t.profit) + " profit</div>"
            : "") +
          "</div></div>";
      }).join("");
    }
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
      if (!window.confirm("Remove " + item.name + " from your inventory? Past buys/sells stay in your ledger.")) return;
      try {
        applyDashboard(await api("/api/inventory", {
          method: "POST",
          body: JSON.stringify({ action: "delete-item", itemId: id }),
        }));
      } catch (e) { window.alert(e.message); }
    } else if (act === "refresh") {
      try {
        var ok = await refreshItemMarket(item);
        if (!ok) window.alert("No fresh TCGplayer market price came back for " + item.name + ".");
      } catch (e) { window.alert(e.message); }
    } else if (act === "sell") {
      state.game = item.game || "pokemon";
      $("gameSel").value = state.game;
      state.identified = { variant: item.variant || "" };
      state.matches = [{
        id: item.productId, name: item.name, set: item.set, number: item.number,
        marketPrice: item.marketPrice, image: item.image, url: item.url,
      }];
      $("matchBox").classList.remove("hidden");
      setMode("sell");
      $("fQty").value = 1;
      $("fCondition").value = item.condition;
      $("fPrice").value = item.marketPrice != null ? Number(item.marketPrice).toFixed(2) : "";
      if (item.productId) {
        await selectMatch(0);
        setMode("sell");
        $("fCondition").value = item.condition;
      } else {
        state.selected = state.matches[0];
        renderMatches();
        showLogForm();
        setMode("sell");
      }
      $("logBox").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  $("refreshAllBtn").addEventListener("click", async function () {
    var btn = $("refreshAllBtn");
    btn.disabled = true;
    btn.textContent = "Refreshing…";
    var done = 0;
    for (var i = 0; i < state.items.length; i++) {
      try { if (await refreshItemMarket(state.items[i])) done++; } catch (e) { /* keep going */ }
    }
    btn.disabled = false;
    btn.textContent = "↻ Refresh market prices";
    if (!done && state.items.length) {
      window.alert("No fresh market prices came back. TCGplayer may be busy — try again in a bit.");
    }
  });

  if (!$("fDate").value) $("fDate").value = today();
  checkAuth();
})();
