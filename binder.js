/* Pokedex binder on profile: slide to open, flip pages, tap a card.
   Real data only: GET /api/inventory {items, transactions, binders, summary}. */
(function () {
  "use strict";
  var wrap = document.getElementById("binderWrap");
  if (!wrap) return;
  var PER_PAGE = 9;
  var state = { tab: "inventory", page: 0, items: [], txns: [], binders: [], summary: {}, mainCover: null, loaded: false, dealMode: null, selected: {} };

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
  function $(id) { return document.getElementById(id); }

  var TABS = [
    ["inventory", "My inventory"],
    ["bought", "Bought"],
    ["sold", "Sold"],
    ["stash", "Show stash"],
    ["hidden", "Hidden"],
  ];
  var EMPTY = {
    inventory: ["No cards in your inventory yet", "Scan a card and save it — it lands right here in your binder."],
    bought: ["Nothing bought yet", "Cards you buy show up here with what you paid."],
    sold: ["Nothing sold yet", "Cards you sell show up here with what you got."],
    stash: ["Your show stash is empty", "Save cards to Show stash before a card show to track what you bring."],
    hidden: ["Nothing hidden", "Cards you hide stay out of your main inventory, right here."],
  };

  function binderName(id) {
    var b = state.binders.find(function (x) { return x.id === id; });
    return b ? b.name : null;
  }
  function entries() {
    if (state.tab === "bought" || state.tab === "sold") {
      var type = state.tab === "bought" ? "buy" : "sell";
      return state.txns.filter(function (t) { return t.type === type; })
        .map(function (t) {
          var c = t.card || {};
          return {
            kind: type, itemId: t.itemId, name: c.name, set: c.set,
            number: c.number, variant: c.variant, image: c.image,
            condition: t.condition, quantity: t.quantity,
            pricePer: t.pricePer, total: t.total, profit: t.profit,
            date: t.date, collection: t.collection,
          };
        });
    }
    return state.items.filter(function (it) {
      var col = it.collection || "inventory";
      if (state.tab === "inventory") return col === "inventory";
      return col === state.tab;
    }).map(function (it) {
      return {
        kind: "item", itemId: it.id, name: it.name, set: it.set,
        number: it.number, variant: it.variant, image: it.image,
        condition: it.condition, quantity: it.quantity,
        paidPer: it.paidStatus === "unpaid" ? it.owedPer : it.costBasisPer,
        costBasisPer: it.costBasisPer, paidStatus: it.paidStatus, askPrice: it.askPrice,
        marketPrice: it.marketPrice, gradedValue: it.gradedValue,
        collection: it.collection || "inventory",
      };
    });
  }

  function renderTotals() {
    var s = state.summary || {};
    var units = state.items.reduce(function (n, i) { return n + (i.quantity || 0); }, 0);
    var profit = (Number(s.unrealizedProfit) || 0) + (Number(s.realizedProfit) || 0);
    $("binderTotals").innerHTML =
      '<div class="stat"><b>' + units + '</b><span>Cards</span></div>' +
      '<div class="stat"><b>' + money(s.marketValue) + '</b><span>Market value</span></div>' +
      '<div class="stat"><b>' + money(s.costBasis) + '</b><span>You paid</span></div>' +
      '<div class="stat"><b>' + (profit < 0 ? "−" : "+") + money(Math.abs(profit)).slice(0) +
        '</b><span>Profit</span></div>';
    $("binderCount").textContent = units
      ? units + (units === 1 ? " card" : " cards") + " · " + money(s.marketValue) + " market value"
      : "Your cards live in here";
  }

  function isGraded(c) { return /^(PSA|BGS)\b/.test(String(c || "")); }
  function pocketHtml(e, idx) {
    var price = e.kind === "item"
      ? (e.askPrice != null ? "Selling " + money(e.askPrice)
        : isGraded(e.condition)
          ? (e.gradedValue != null ? e.condition + " " + money(e.gradedValue)
            : "Set " + e.condition + " value")
        : e.marketPrice != null ? money(e.marketPrice) + " market" : "")
      : (e.kind === "buy" ? "Paid " + money(e.pricePer) : "Sold " + money(e.pricePer));
    var picked = state.dealMode && e.kind === "item" && state.selected[e.itemId];
    return '<button type="button" class="pocket' + (picked ? " picked" : "") +
      (state.dealMode && e.kind !== "item" ? " dim" : "") + '" data-idx="' + idx +
      '" aria-pressed="' + (picked ? "true" : "false") + '" aria-label="' +
      esc(e.name || "Card") + '">' +
      (picked ? '<span class="check" aria-hidden="true">✓</span>' : "") +
      (e.quantity > 1 ? '<span class="qty">×' + e.quantity + "</span>" : "") +
      (e.image ? '<img src="' + esc(e.image) + '" alt="" loading="lazy">'
        : '<span class="noimg" aria-hidden="true">👻</span>') +
      '<span class="nm">' + esc(e.name || "Card") + "</span>" +
      '<span class="mt">' + esc([e.number, e.condition].filter(Boolean).join(" · ")) + "</span>" +
      (price ? '<span class="pr">' + esc(price) + "</span>" : "") +
      "</button>";
  }

  function renderPage(flip) {
    var list = entries();
    var pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    if (state.page >= pages) state.page = pages - 1;
    if (state.page < 0) state.page = 0;
    var slice = list.slice(state.page * PER_PAGE, state.page * PER_PAGE + PER_PAGE);
    var page = $("binderPage");
    if (!list.length) {
      var em = EMPTY[state.tab] || ["This binder is empty",
        "Tap a card in My inventory and move it here, or save new scans into this binder."];
      page.innerHTML = '<div class="binder-empty"><b>' + esc(em[0]) + "</b>" + esc(em[1]) +
        '<br><br><a href="/inventory" style="color:#c8ff3d;font-weight:900">📷 Scan a card</a></div>';
    } else {
      var html = slice.map(function (e, i) { return pocketHtml(e, state.page * PER_PAGE + i); }).join("");
      for (var k = slice.length; k < PER_PAGE; k++) html += '<div class="pocket empty" aria-hidden="true">·</div>';
      page.innerHTML = html;
      Array.prototype.forEach.call(page.querySelectorAll(".pocket[data-idx]"), function (el) {
        el.addEventListener("click", function () {
          var e = list[Number(el.dataset.idx)];
          if (state.dealMode && e.kind === "item") {
            if (state.selected[e.itemId]) delete state.selected[e.itemId];
            else state.selected[e.itemId] = true;
            renderPage(false); updateSelectBar();
          } else if (!state.dealMode) openCard(e);
        });
      });
    }
    if (flip) { page.classList.remove("flip"); void page.offsetWidth; page.classList.add("flip"); }
    $("binderPageLabel").textContent = "Page " + (state.page + 1) + " of " + pages;
    $("binderPrev").disabled = state.page <= 0;
    $("binderNext").disabled = state.page >= pages - 1;
  }

  function allTabs() {
    return TABS.concat(state.binders.map(function (b) { return [b.id, "📒 " + b.name]; }));
  }
  function renderTabs() {
    $("binderTabs").innerHTML = allTabs().map(function (t) {
      return '<button type="button" data-tab="' + t[0] + '"' +
        (state.tab === t[0] ? ' class="sel" aria-selected="true"' : "") + ">" + t[1] + "</button>";
    }).join("");
    Array.prototype.forEach.call($("binderTabs").querySelectorAll("[data-tab]"), function (el) {
      el.addEventListener("click", function () {
        state.tab = el.dataset.tab; state.page = 0; renderTabs(); renderPage(true);
      });
    });
  }

  function row(label, value) {
    return value == null || value === "" ? ""
      : "<div><span>" + esc(label) + "</span><b>" + esc(value) + "</b></div>";
  }
  var CONDITIONS = ["Raw", "Near Mint", "Lightly Played", "Moderately Played",
    "Heavily Played", "Damaged", "PSA 10", "PSA 9", "PSA 8",
    "BGS 10", "BGS 9.5", "BGS 9"];
  function openCard(e) {
    if (!e) return;
    var where = e.collection === "stash" ? "Show stash"
      : e.collection === "hidden" ? "Hidden"
      : binderName(e.collection) || "My inventory";
    var sheet = document.createElement("div");
    sheet.className = "binder-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", e.name || "Card");
    var head = '<div class="card">' +
      '<button type="button" class="binder-back" data-back>\u2039 Back to binder</button>' +
      (e.image ? '<img class="big" src="' + esc(e.image) + '" alt="">' : "") +
      "<h3>" + esc(e.name || "Card") + "</h3>" +
      '<p class="meta">' + esc([e.set, e.number, e.variant].filter(Boolean).join(" \u00b7 ")) + "</p>";
    if (e.kind !== "item" || !e.itemId) {
      var rows = row("Condition", e.condition) + row("Quantity", e.quantity) +
        row(e.kind === "buy" ? "You paid (each)" : "You sold for (each)", money(e.pricePer)) +
        row("Total", money(e.total)) +
        row("Profit", typeof e.profit === "number" ? money(e.profit) : null) +
        row("Date", e.date) + row("Where it went", where);
      sheet.innerHTML = head + '<div class="binder-rows">' + rows + "</div>" +
        '<a class="go" href="/inventory">Open my inventory</a>' +
        '<button type="button" class="alt" data-back>\u2039 Back to binder</button></div>';
      document.body.appendChild(sheet);
      sheet.addEventListener("click", function (ev) { if (ev.target === sheet) sheet.remove(); });
      Array.prototype.forEach.call(sheet.querySelectorAll("[data-back]"), function (b) { b.addEventListener("click", function () { sheet.remove(); }); });
      return;
    }
    /* Tap a binder card -> edit right here, no leaving the binder. */
    var cond = CONDITIONS.indexOf(e.condition) >= 0 ? e.condition : "Near Mint";
    var paid = e.paidStatus || "paid";
    var qty = e.quantity || 1;
    sheet.innerHTML = head +
      '<div class="binder-rows">' +
        row(isGraded(e.condition) ? "Raw market (ungraded)" : "Market price",
          e.marketPrice != null ? money(e.marketPrice) : null) +
        (isGraded(e.condition)
          ? row(e.condition + " value (yours)",
              e.gradedValue != null ? money(e.gradedValue) : "Not set yet")
          : "") +
        row("Where it is", where) + "</div>" +
      (isGraded(e.condition)
        ? '<p class="bedit-label">' + esc(e.condition) + ' prices</p>' +
          '<p class="bedit-msg">No free ' + esc(e.condition.split(" ")[0]) +
          ' price feed exists — check eBay / TCGplayer / Collectr, then type your value below.</p>' +
          '<a class="go" target="_blank" rel="noopener" href="https://www.ebay.com/sch/i.html?_nkw=' +
          encodeURIComponent([e.name, e.number, e.condition].filter(Boolean).join(" ")) +
          '&LH_Sold=1&LH_Complete=1">▶ eBay ' + esc(e.condition) + ' SOLD prices</a>' +
          '<a class="alt" target="_blank" rel="noopener" href="https://www.ebay.com/sch/i.html?_nkw=' +
          encodeURIComponent([e.name, e.number, e.condition].filter(Boolean).join(" ")) +
          '&LH_BIN=1">▶ eBay ' + esc(e.condition) + ' listings</a>' +
          '<a class="alt" target="_blank" rel="noopener" href="https://www.tcgplayer.com/search/all/product?q=' +
          encodeURIComponent([e.name, e.number, e.condition].filter(Boolean).join(" ")) +
          '">▶ TCGplayer ' + esc(e.condition) + ' listings</a>' +
          '<a class="alt" target="_blank" rel="noopener" href="https://app.getcollectr.com/?query=' +
          encodeURIComponent([String(e.name || "").replace(/\s*\([^)]*\)\s*$/, ""), e.number].filter(Boolean).join(" ")) +
          '">▶ Collectr ' + esc(e.condition) + ' price check</a>'
        : "") +
      '<p class="bedit-label">Condition / grade</p>' +
      '<div class="bedit-chips" role="group" aria-label="Condition or grade">' +
      CONDITIONS.map(function (c) {
        return '<button type="button" data-cond="' + esc(c) + '"' +
          (c === cond ? ' class="sel"' : "") + ">" + esc(c) + "</button>";
      }).join("") + "</div>" +
      '<p class="bedit-label">Did you pay for it?</p>' +
      '<div class="bedit-chips" role="group" aria-label="Paid status">' +
      [["paid", "I paid"], ["unpaid", "Not paid yet"], ["owned", "Already owned"]]
        .map(function (o) {
          return '<button type="button" data-paid="' + o[0] + '"' +
            (o[0] === paid ? ' class="sel"' : "") + ">" + o[1] + "</button>";
        }).join("") + "</div>" +
      '<div class="bedit-grid">' +
        '<label>I paid (each) $<input id="bPaid" type="number" inputmode="decimal" min="0" step="0.01" value="' +
          (e.paidPer != null ? e.paidPer : "") + '"></label>' +
        '<label>My selling price $<input id="bAsk" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Exact amount" value="' +
          (e.askPrice != null ? e.askPrice : "") + '"></label>' +
        (isGraded(e.condition)
          ? '<label>' + esc(e.condition) + ' value $ (yours)<input id="bGraded" type="number" inputmode="decimal" min="0" step="0.01" placeholder="e.g. 170" value="' +
            (e.gradedValue != null ? e.gradedValue : "") + '"></label>'
          : "") +
      "</div>" +
      '<p class="bedit-label">How many?</p>' +
      '<div class="bedit-qty"><button type="button" id="bMinus" aria-label="One less">\u2212</button>' +
      '<b id="bQty">' + qty + '</b><button type="button" id="bPlus" aria-label="One more">+</button></div>' +
      '<p class="bedit-label">Move to</p>' +
      '<div class="bedit-chips" role="group" aria-label="Move to binder">' +
      [["inventory", "My inventory"], ["stash", "Show stash"], ["hidden", "Hidden"]]
        .concat(state.binders.map(function (b) { return [b.id, "📒 " + b.name]; }))
        .map(function (o) {
          return '<button type="button" data-dest="' + esc(o[0]) + '"' +
            (o[0] === (e.collection || "inventory") ? ' class="sel"' : "") +
            ">" + esc(o[1]) + "</button>";
        }).join("") + "</div>" +
      '<p class="bedit-msg" role="status" aria-live="polite"></p>' +
      '<button type="button" class="go" id="bSave">Save changes</button>' +
      '<button type="button" class="alt" data-back>\u2039 Back to binder</button></div>';
    document.body.appendChild(sheet);
    function close() { sheet.remove(); }
    sheet.addEventListener("click", function (ev) { if (ev.target === sheet) close(); });
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-back]"), function (b) { b.addEventListener("click", close); });
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-cond]"), function (el) {
      el.addEventListener("click", function () {
        cond = el.dataset.cond;
        Array.prototype.forEach.call(sheet.querySelectorAll("[data-cond]"), function (x) {
          x.classList.toggle("sel", x === el);
        });
      });
    });
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-paid]"), function (el) {
      el.addEventListener("click", function () {
        paid = el.dataset.paid;
        Array.prototype.forEach.call(sheet.querySelectorAll("[data-paid]"), function (x) {
          x.classList.toggle("sel", x === el);
        });
      });
    });
    var dest = e.collection || "inventory";
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-dest]"), function (el) {
      el.addEventListener("click", function () {
        dest = el.dataset.dest;
        Array.prototype.forEach.call(sheet.querySelectorAll("[data-dest]"), function (x) {
          x.classList.toggle("sel", x === el);
        });
      });
    });
    sheet.querySelector("#bMinus").addEventListener("click", function () {
      qty = Math.max(1, qty - 1); sheet.querySelector("#bQty").textContent = qty;
    });
    sheet.querySelector("#bPlus").addEventListener("click", function () {
      qty = Math.min(999, qty + 1); sheet.querySelector("#bQty").textContent = qty;
    });
    sheet.querySelector("#bSave").addEventListener("click", async function () {
      var btn = sheet.querySelector("#bSave"), msg = sheet.querySelector(".bedit-msg");
      var paidVal = sheet.querySelector("#bPaid").value;
      var askVal = sheet.querySelector("#bAsk").value;
      btn.disabled = true; btn.textContent = "Saving\u2026"; msg.textContent = "";
      try {
        var r = await fetch("/api/inventory", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "edit-item", itemId: e.itemId, condition: cond,
            quantity: qty, collection: dest,
            paidStatus: paid,
            paidPer: paidVal === "" ? 0 : Number(paidVal),
            askPrice: askVal === "" ? null : Number(askVal),
            gradedValue: (function () { var g = sheet.querySelector("#bGraded");
              return !g || g.value === "" ? null : Number(g.value); })(),
          }),
        });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(d.error || "Could not save. Try again.");
        close();
        await load();
      } catch (err) {
        msg.textContent = err.message;
        btn.disabled = false; btn.textContent = "Save changes";
      }
    });
  }

  /* ---- Trade / Selling from inside the binder ----
     Tap Trade or Selling -> select card(s) from the pockets -> info
     panel (paid, market/PSA value, your price, profit, % offers) ->
     confirm quantity + price received / trade value (+ cash
     difference) -> saves Sold activity and updates inventory. */
  function selectedEntries() {
    return state.items.filter(function (it) { return state.selected[it.id]; })
      .map(function (it) {
        return {
          kind: "item", itemId: it.id, name: it.name, set: it.set,
          number: it.number, variant: it.variant, image: it.image,
          condition: it.condition, quantity: it.quantity,
          paidPer: it.paidStatus === "unpaid" ? it.owedPer : it.costBasisPer,
          costBasisPer: it.costBasisPer, paidStatus: it.paidStatus,
          askPrice: it.askPrice, marketPrice: it.marketPrice,
          gradedValue: it.gradedValue, collection: it.collection || "inventory",
        };
      });
  }
  function valueBase(e) {
    return isGraded(e.condition)
      ? (e.gradedValue != null ? e.gradedValue : null)
      : (e.marketPrice != null ? e.marketPrice : null);
  }
  function updateSelectBar() {
    var bar = $("binderSelectBar"); if (!bar) return;
    var n = Object.keys(state.selected).length;
    bar.hidden = !state.dealMode;
    if (!state.dealMode) return;
    var verb = state.dealMode === "trade" ? "trading" : "selling";
    $("binderSelectMsg").textContent = n
      ? n + (n === 1 ? " card" : " cards") + " selected — tap Continue"
      : "Select the card you're " + verb + " — tap it in your binder";
    var go = $("binderSelectGo");
    go.disabled = !n;
    go.textContent = n ? "Continue (" + n + ")" : "Continue";
    $("binderTradeBtn").classList.toggle("sel", state.dealMode === "trade");
    $("binderSellBtn").classList.toggle("sel", state.dealMode === "sell");
  }
  function startDeal(mode) {
    state.dealMode = state.dealMode === mode ? null : mode;
    state.selected = {};
    if (state.dealMode && (state.tab === "bought" || state.tab === "sold")) {
      state.tab = "inventory"; state.page = 0; renderTabs();
    }
    renderPage(false); updateSelectBar();
  }
  function endDeal() {
    state.dealMode = null; state.selected = {};
    renderPage(false); updateSelectBar();
  }
  function openDealSheet() {
    var mode = state.dealMode;
    var picks = selectedEntries();
    if (!mode || !picks.length) return;
    var lines = picks.map(function (e) {
      var base = valueBase(e);
      return { e: e, qty: 1, base: base,
        price: e.askPrice != null ? e.askPrice
          : base != null ? base : (e.paidPer || 0) };
    });
    var cashDir = 1; /* trade: +1 they pay me, -1 I pay them */
    var sheet = document.createElement("div");
    sheet.className = "binder-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", mode === "trade" ? "Trade cards" : "Sell cards");
    sheet.innerHTML = '<div class="card">' +
      '<button type="button" class="binder-back" data-back>\u2039 Back to binder</button>' +
      "<h3>" + (mode === "trade" ? "🔁 You're trading" : "💵 You're selling") + "</h3>" +
      '<p class="meta">Check the info, set your price, confirm.</p>' +
      lines.map(function (l, i) {
        var e = l.e;
        return '<div class="deal-line" data-line="' + i + '">' +
          '<div class="deal-head">' +
          (e.image ? '<img src="' + esc(e.image) + '" alt="">'
            : '<span class="noimg">👻</span>') +
          "<div><b>" + esc(e.name || "Card") + "</b><span>" +
          esc([e.number, e.condition, binderName(e.collection) ||
            (e.collection === "stash" ? "Show stash" :
             e.collection === "hidden" ? "Hidden" : "My inventory")]
            .filter(Boolean).join(" · ")) + "</span></div></div>" +
          '<div class="binder-rows">' +
          row("You paid (each)", e.paidStatus === "unpaid"
            ? money(e.paidPer) + " (not paid yet)"
            : e.paidStatus === "owned" ? "Already owned" : money(e.paidPer)) +
          row(isGraded(e.condition) ? e.condition + " value (yours)" : "Market price",
            l.base != null ? money(l.base)
              : isGraded(e.condition) ? "Not set — type your price below" : null) +
          (isGraded(e.condition) && e.marketPrice != null
            ? row("Raw market (ungraded)", money(e.marketPrice)) : "") +
          row("Your selling price", e.askPrice != null ? money(e.askPrice) : "Not set") +
          "</div>" +
          (l.base != null
            ? '<div class="bedit-chips deal-pcts" role="group" aria-label="Percent of value">' +
              [70, 80, 90, 100].map(function (p) {
                return '<button type="button" data-pct="' + p + '">' + p + "% · " +
                  money(Math.round(l.base * p) / 100) + "</button>";
              }).join("") + "</div>"
            : "") +
          '<div class="bedit-grid">' +
          '<label>' + (mode === "trade" ? "Trade value (each) $" : "You get (each) $") +
          '<input class="deal-price" type="number" inputmode="decimal" min="0" step="0.01" value="' +
          l.price + '"></label>' +
          '<label>How many? (you have ' + e.quantity + ")" +
          '<span class="bedit-qty deal-qty"><button type="button" class="dq-minus" aria-label="One less">−</button>' +
          '<b class="dq-val">1</b><button type="button" class="dq-plus" aria-label="One more">+</button></span></label>' +
          "</div>" +
          '<p class="deal-profit" aria-live="polite"></p></div>';
      }).join("") +
      (mode === "trade"
        ? '<p class="bedit-label">Cash difference</p>' +
          '<div class="bedit-chips" id="dealCashDir" role="group" aria-label="Cash difference direction">' +
          '<button type="button" data-dir="1" class="sel">They pay me</button>' +
          '<button type="button" data-dir="-1">I pay them</button>' +
          '<button type="button" data-dir="0">Even trade</button></div>' +
          '<div class="bedit-grid" style="grid-template-columns:1fr"><label>Cash $' +
          '<input id="dealCash" type="number" inputmode="decimal" min="0" step="0.01" value="0"></label></div>'
        : "") +
      '<div class="binder-rows deal-totals"></div>' +
      '<p class="bedit-msg" role="status" aria-live="polite"></p>' +
      '<button type="button" class="go" id="dealConfirm">' +
      (mode === "trade" ? "Confirm trade" : "Confirm sale") + "</button>" +
      '<button type="button" class="alt" data-back>\u2039 Back to binder</button></div>';
    document.body.appendChild(sheet);
    function close() { sheet.remove(); }
    sheet.addEventListener("click", function (ev) { if (ev.target === sheet) close(); });
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-back]"), function (b) { b.addEventListener("click", close); });
    function refresh() {
      var total = 0, paidTotal = 0, profitTotal = 0;
      lines.forEach(function (l, i) {
        var box = sheet.querySelector('[data-line="' + i + '"]');
        l.price = Number(box.querySelector(".deal-price").value) || 0;
        box.querySelector(".dq-val").textContent = l.qty;
        var profit = (l.price - (l.e.costBasisPer || 0)) * l.qty;
        box.querySelector(".deal-profit").textContent =
          "Profit on this card: " + (profit < 0 ? "−" : "+") + money(Math.abs(profit)) +
          (l.base ? " · " + Math.round((l.price / l.base) * 100) + "% of value" : "");
        total += l.price * l.qty;
        paidTotal += (l.e.costBasisPer || 0) * l.qty;
        profitTotal += profit;
      });
      var cash = mode === "trade"
        ? cashDir * (Number(sheet.querySelector("#dealCash").value) || 0) : 0;
      sheet.querySelector(".deal-totals").innerHTML =
        row(mode === "trade" ? "Total trade value" : "You get", money(total)) +
        row("You paid for these", money(paidTotal)) +
        row("Profit", (profitTotal < 0 ? "−" : "+") + money(Math.abs(profitTotal))) +
        (mode === "trade" && cash !== 0
          ? row("Cash difference", (cash > 0 ? "They pay you " : "You pay them ") +
              money(Math.abs(cash))) : "");
    }
    lines.forEach(function (l, i) {
      var box = sheet.querySelector('[data-line="' + i + '"]');
      box.querySelector(".deal-price").addEventListener("input", refresh);
      box.querySelector(".dq-minus").addEventListener("click", function () {
        l.qty = Math.max(1, l.qty - 1); refresh();
      });
      box.querySelector(".dq-plus").addEventListener("click", function () {
        l.qty = Math.min(l.e.quantity || 1, l.qty + 1); refresh();
      });
      Array.prototype.forEach.call(box.querySelectorAll("[data-pct]"), function (btn) {
        btn.addEventListener("click", function () {
          box.querySelector(".deal-price").value =
            Math.round(l.base * Number(btn.dataset.pct)) / 100;
          Array.prototype.forEach.call(box.querySelectorAll("[data-pct]"), function (x) {
            x.classList.toggle("sel", x === btn);
          });
          refresh();
        });
      });
    });
    if (mode === "trade") {
      sheet.querySelector("#dealCash").addEventListener("input", refresh);
      Array.prototype.forEach.call(sheet.querySelectorAll("#dealCashDir button"), function (btn) {
        btn.addEventListener("click", function () {
          cashDir = Number(btn.dataset.dir);
          if (cashDir === 0) sheet.querySelector("#dealCash").value = 0;
          Array.prototype.forEach.call(sheet.querySelectorAll("#dealCashDir button"), function (x) {
            x.classList.toggle("sel", x === btn);
          });
          refresh();
        });
      });
    }
    refresh();
    sheet.querySelector("#dealConfirm").addEventListener("click", async function () {
      var btn = sheet.querySelector("#dealConfirm");
      var msg = sheet.querySelector(".bedit-msg");
      btn.disabled = true; btn.textContent = "Saving…"; msg.textContent = "";
      try {
        var cash = mode === "trade"
          ? cashDir * (Number(sheet.querySelector("#dealCash").value) || 0) : 0;
        var r = await fetch("/api/inventory", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "binder-deal", mode: mode, cashToYou: cash,
            saveId: "binder-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
            lines: lines.map(function (l) {
              return { itemId: l.e.itemId, quantity: l.qty, pricePer: l.price };
            }),
          }),
        });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(d.error || "Could not save. Try again.");
        var pts = d.points && d.points.awarded
          ? " +" + d.points.awarded + " pts pending." : "";
        close(); endDeal();
        state.tab = "sold"; state.page = 0;
        await load();
        var bar = $("binderSelectBar");
        bar.hidden = false;
        $("binderSelectMsg").textContent =
          (mode === "trade" ? "🔁 Trade saved — see it under Sold." + pts
                            : "💵 Sale saved — see it under Sold." + pts);
        $("binderSelectGo").disabled = true;
        setTimeout(function () { if (!state.dealMode) bar.hidden = true; }, 6000);
      } catch (err) {
        msg.textContent = err.message;
        btn.disabled = false;
        btn.textContent = mode === "trade" ? "Confirm trade" : "Confirm sale";
      }
    });
  }
  var tradeBtn = $("binderTradeBtn"), sellBtn = $("binderSellBtn");
  if (tradeBtn) tradeBtn.addEventListener("click", function () { startDeal("trade"); });
  if (sellBtn) sellBtn.addEventListener("click", function () { startDeal("sell"); });
  var selCancel = $("binderSelectCancel"), selGo = $("binderSelectGo");
  if (selCancel) selCancel.addEventListener("click", endDeal);
  if (selGo) selGo.addEventListener("click", openDealSheet);

  async function load() {
    try {
      var r = await fetch("/api/inventory", { headers: { "Content-Type": "application/json" } });
      var d = await r.json().catch(function () { return {}; });
      if (!r.ok) return;
      state.items = d.items || [];
      state.txns = d.transactions || [];
      state.binders = d.binders || []; state.mainCover = d.mainCover || null; applyMainCover();
      state.summary = d.summary || {};
      state.loaded = true;
      renderTotals(); renderTabs(); renderPage(false); renderBinderList();
    } catch (e) {}
  }


  /* ---- Binder cover / background editing (main + custom binders) ---- */
  var COVER_COLORS = [["lime","#c8ff3d"],["gold","#d4a017"],["violet","#8b5cf6"],
    ["cyan","#3bb8f0"],["rose","#f472b6"],["mint","#6ee7b7"],["black","#23262e"]];
  var COVER_STYLES = ["classic","holo","matte","retro"];
  var COVER_PATTERNS = [["none","None"],["stars","✦ Stars"],["dots","•• Dots"],
    ["stripes","/// Stripes"],["grid","▦ Grid"],["waves","〰 Waves"]];
  var COVER_GHOSTS = ["original","gold","mint","violet","rose","cyan","shadow","pumpkin"];
  function colorHex(id){ var c=COVER_COLORS.find(function(x){return x[0]===id;}); return c?c[1]:"#c8ff3d"; }
  function patternCss(pattern, hex){
    switch(pattern){
      case "stars": return "radial-gradient(circle at 18% 24%, "+hex+"55 0 3px, transparent 4px),radial-gradient(circle at 78% 16%, #ffffff44 0 2px, transparent 3px),radial-gradient(circle at 62% 72%, "+hex+"44 0 3px, transparent 4px),radial-gradient(circle at 28% 82%, #ffffff33 0 2px, transparent 3px)";
      case "dots": return "radial-gradient(circle, "+hex+"40 2.5px, transparent 3.5px)";
      case "stripes": return "repeating-linear-gradient(45deg, "+hex+"26 0 14px, transparent 14px 30px)";
      case "grid": return "repeating-linear-gradient(0deg, "+hex+"30 0 2px, transparent 2px 34px),repeating-linear-gradient(90deg, "+hex+"30 0 2px, transparent 2px 34px)";
      case "waves": return "repeating-radial-gradient(circle at 50% 120%, transparent 0 42px, "+hex+"33 43px 46px)";
      default: return "";
    }
  }
  function coverBackground(cover){
    var hex = colorHex(cover.color);
    var layers = [];
    if (cover.coverImage) layers.push("linear-gradient(rgba(5,6,8,.38),rgba(5,6,8,.62))");
    var pat = patternCss(cover.pattern, hex);
    if (pat) layers.push(pat);
    if (cover.style === "holo") layers.push("linear-gradient(135deg, "+hex+"55, #8b5cf655 38%, #3bb8f055 68%, #f472b655)");
    else if (cover.style === "retro") layers.push("repeating-linear-gradient(0deg, rgba(255,255,255,.07) 0 3px, transparent 3px 7px)");
    if (cover.coverImage) layers.push('url("'+cover.coverImage+'")');
    layers.push("radial-gradient(120% 90% at 50% 0%, "+hex+"33 0%, #0b0d10 68%)");
    return layers.join(",");
  }
  function ghostHtml(id){
    try {
      var G = window.ETC_GHOSTS;
      var v = G.variants.find(function(x){return x.id===id;}) || G.variants[0];
      return G.svg(v);
    } catch(e){ return '<img src="/img/ghost.png" alt="">'; }
  }
  function defaultCover(name){ return { name:name||"My Binder", color:"lime", style:"classic",
    pattern:"none", ghost:"original", coverImage:"" }; }
  function applyMainCover(){
    var cover = Object.assign(defaultCover(), state.mainCover || {});
    var el = $("binderCover"); if (!el) return;
    el.style.background = coverBackground(cover);
    el.style.backgroundSize = cover.pattern==="dots" ? "26px 26px, cover" : "cover";
    el.classList.toggle("has-img", !!cover.coverImage);
    el.style.borderColor = colorHex(cover.color);
    $("binderTitle").textContent = cover.name || "My Binder";
    $("binderGhost").innerHTML = ghostHtml(cover.ghost);
  }
  function openCoverEditor(binderId){
    var isMain = binderId === "main";
    var binder = isMain ? null : state.binders.find(function(b){return b.id===binderId;});
    var cover = Object.assign(defaultCover(isMain ? "My Binder" : (binder && binder.name)),
      isMain ? (state.mainCover || {}) : (binder || {}));
    var sheet = document.createElement("div");
    sheet.className = "binder-sheet"; sheet.setAttribute("role","dialog");
    sheet.setAttribute("aria-label","Edit binder cover");
    function chips(attr, options, current, swatch){
      return '<div class="bedit-chips" data-group="'+attr+'">' + options.map(function(o){
        var val = Array.isArray(o)?o[0]:o, label = Array.isArray(o)?o[1]:o;
        return '<button type="button" data-val="'+esc(val)+'"'+(val===current?' class="sel'+(swatch?" swatch":"")+'"':(swatch?' class="swatch"':""))+
          (swatch?' style="background:'+colorHex(val)+'" aria-label="'+esc(val)+'"':"")+">"+(swatch?"":esc(label))+"</button>";
      }).join("") + "</div>";
    }
    sheet.innerHTML = '<div class="card"><h3>✏️ Edit binder cover</h3>' +
      '<p class="meta">Make it yours — background, front cover, ghost, name.</p>' +
      '<div class="cover-preview" id="cpPreview"><span class="cp-ghost" id="cpGhost"></span>' +
      '<span class="cp-name" id="cpName"></span></div>' +
      '<p class="bedit-label">Binder name</p>' +
      '<div class="bedit-grid" style="grid-template-columns:1fr"><label><input id="cpNameInput" maxlength="40" value="'+esc(cover.name||"")+'"></label></div>' +
      '<p class="bedit-label">Background color</p>' + chips("color", COVER_COLORS.map(function(c){return c[0];}), cover.color, true) +
      '<p class="bedit-label">Pattern</p>' + chips("pattern", COVER_PATTERNS, cover.pattern) +
      '<p class="bedit-label">Style</p>' + chips("style", COVER_STYLES, cover.style) +
      '<p class="bedit-label">Ghost on the front</p>' + chips("ghost", COVER_GHOSTS, cover.ghost) +
      '<label class="cover-upload">📷 Upload a cover photo<input type="file" id="cpFile" accept="image/*" hidden></label>' +
      (cover.coverImage ? '<button type="button" class="alt" id="cpRemoveImg" style="margin-top:8px">Remove cover photo</button>' : "") +
      '<p class="bedit-msg" role="status" aria-live="polite"></p>' +
      '<button type="button" class="go" id="cpSave">Save cover</button>' +
      '<button type="button" class="alt" id="cpCancel">Cancel</button></div>';
    document.body.appendChild(sheet);
    function preview(){
      var pv = sheet.querySelector("#cpPreview");
      pv.style.background = coverBackground(cover);
      pv.style.backgroundSize = cover.pattern==="dots" ? "26px 26px, cover" : "cover";
      pv.style.borderColor = colorHex(cover.color);
      sheet.querySelector("#cpGhost").innerHTML = ghostHtml(cover.ghost);
      sheet.querySelector("#cpName").textContent = cover.name || "My Binder";
    }
    preview();
    sheet.querySelector("#cpNameInput").addEventListener("input", function(ev){
      cover.name = ev.target.value; preview();
    });
    Array.prototype.forEach.call(sheet.querySelectorAll("[data-group]"), function(group){
      var attr = group.dataset.group;
      Array.prototype.forEach.call(group.querySelectorAll("button"), function(btn){
        btn.addEventListener("click", function(){
          cover[attr] = btn.dataset.val;
          Array.prototype.forEach.call(group.querySelectorAll("button"), function(x){
            x.classList.toggle("sel", x===btn);
          });
          preview();
        });
      });
    });
    var fileInput = sheet.querySelector("#cpFile");
    fileInput.addEventListener("change", function(){
      var f = fileInput.files && fileInput.files[0]; if (!f) return;
      var img = new Image();
      img.onload = function(){
        var scale = Math.min(1, 800 / Math.max(img.width, img.height));
        var cv = document.createElement("canvas");
        cv.width = Math.round(img.width*scale); cv.height = Math.round(img.height*scale);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        cover.coverImage = cv.toDataURL("image/jpeg", 0.82);
        URL.revokeObjectURL(img.src); preview();
      };
      img.src = URL.createObjectURL(f);
    });
    var rm = sheet.querySelector("#cpRemoveImg");
    if (rm) rm.addEventListener("click", function(){ cover.coverImage=""; rm.remove(); preview(); });
    function close(){ sheet.remove(); }
    sheet.addEventListener("click", function(ev){ if (ev.target===sheet) close(); });
    sheet.querySelector("#cpCancel").addEventListener("click", close);
    sheet.querySelector("#cpSave").addEventListener("click", async function(){
      var btn = sheet.querySelector("#cpSave"), msg = sheet.querySelector(".bedit-msg");
      btn.disabled = true; btn.textContent = "Saving\u2026"; msg.textContent = "";
      try {
        var r = await fetch("/api/inventory", { method:"POST",
          headers:{ "Content-Type":"application/json" },
          body: JSON.stringify(Object.assign({ action:"binder-cover", binderId:binderId }, cover)) });
        var d = await r.json().catch(function(){ return {}; });
        if (!r.ok) throw new Error(d.error || "Could not save the cover.");
        close(); await load();
      } catch(err){ msg.textContent = err.message; btn.disabled=false; btn.textContent="Save cover"; }
    });
  }
  var editBtn = $("binderEditBtn");
  if (editBtn) editBtn.addEventListener("click", function(){ openCoverEditor("main"); });

  /* Slide to open */
  var track = $("slideTrack"), knob = $("slideKnob"), fill = $("slideFill");
  var dragging = false, startX = 0, knobX = 0;
  function maxX() { return track.clientWidth - knob.offsetWidth - 8; }
  function setKnob(x) {
    knobX = Math.max(0, Math.min(maxX(), x));
    knob.style.transform = "translateX(" + knobX + "px)";
    fill.style.width = (knobX + knob.offsetWidth) + "px";
  }
  function openBinder() {
    wrap.classList.add("open");
    if (!state.loaded) load();
    var book = $("binderBook");
    if (book) book.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  knob.addEventListener("pointerdown", function (ev) {
    dragging = true; startX = ev.clientX - knobX;
    knob.setPointerCapture(ev.pointerId); ev.preventDefault();
  });
  knob.addEventListener("pointermove", function (ev) {
    if (dragging) setKnob(ev.clientX - startX);
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (knobX >= maxX() * 0.68) { setKnob(maxX()); setTimeout(openBinder, 140); }
    else setKnob(0);
  }
  knob.addEventListener("pointerup", endDrag);
  knob.addEventListener("pointercancel", endDrag);
  knob.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" || ev.key === " " || ev.key === "ArrowRight") {
      ev.preventDefault(); setKnob(maxX()); setTimeout(openBinder, 140);
    }
  });
  $("binderClose").addEventListener("click", function () {
    wrap.classList.remove("open"); setKnob(0);
    wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  $("binderPrev").addEventListener("click", function () { state.page--; renderPage(true); });
  $("binderNext").addEventListener("click", function () { state.page++; renderPage(true); });

  /* Swipe to flip pages */
  var touchX = null;
  $("binderPage").addEventListener("touchstart", function (ev) {
    touchX = ev.changedTouches[0].clientX;
  }, { passive: true });
  $("binderPage").addEventListener("touchend", function (ev) {
    if (touchX == null) return;
    var dx = ev.changedTouches[0].clientX - touchX;
    touchX = null;
    if (dx < -55) { state.page++; renderPage(true); }
    else if (dx > 55) { state.page--; renderPage(true); }
  }, { passive: true });

  /* Custom digital binders: list + create (name, color, style, ghost). */
  var COLORS = [["lime", "#c8ff3d"], ["gold", "#d4a017"], ["violet", "#8b5cf6"],
    ["cyan", "#3bb8f0"], ["rose", "#f472b6"], ["mint", "#6ee7b7"], ["black", "#23262e"]];
  var cbColor = "lime", cbStyle = "classic", cbGhost = "original";
  var cbBox = document.createElement("section");
  cbBox.className = "custom-binders";
  cbBox.innerHTML = "<h3>📒 My custom binders</h3>" +
    '<div id="cbList" class="cb-list"></div>' +
    '<button type="button" class="cb-new" id="cbNew">＋ Create a binder</button>' +
    '<div id="cbForm" class="cb-form" hidden>' +
      '<label>Binder name<input id="cbName" maxlength="40" placeholder="e.g. PSA slabs, Trade bait, One Piece promos"></label>' +
      '<p class="bedit-label">Cover color</p><div class="bedit-chips" id="cbColors">' +
      COLORS.map(function (c) {
        return '<button type="button" data-color="' + c[0] + '" aria-label="' + c[0] +
          '" style="background:' + c[1] + ';width:44px;padding:0"></button>';
      }).join("") + "</div>" +
      '<p class="bedit-label">Cover style</p><div class="bedit-chips" id="cbStyles">' +
      ["classic", "holo", "matte", "retro"].map(function (s) {
        return '<button type="button" data-style="' + s + '">' + s + "</button>";
      }).join("") + "</div>" +
      '<p class="bedit-label">Ghost on cover</p><div class="bedit-chips" id="cbGhosts">' +
      [["original", "👻 Original"], ["crown", "👑 Crown"], ["shades", "🕶 Shades"], ["star", "⭐ Star"]]
        .map(function (g) {
          return '<button type="button" data-ghost="' + g[0] + '">' + g[1] + "</button>";
        }).join("") + "</div>" +
      '<p class="bedit-msg" id="cbMsg" role="status"></p>' +
      '<button type="button" class="cb-create" id="cbCreate">Create binder</button></div>';
  wrap.parentNode.insertBefore(cbBox, wrap.nextSibling);
  function chipPick(boxId, attr, set) {
    var box = document.getElementById(boxId);
    Array.prototype.forEach.call(box.querySelectorAll("button"), function (el) {
      el.addEventListener("click", function () {
        set(el.dataset[attr]);
        Array.prototype.forEach.call(box.querySelectorAll("button"), function (x) {
          x.classList.toggle("sel", x === el);
        });
      });
    });
    var first = box.querySelector("button"); if (first) first.classList.add("sel");
  }
  chipPick("cbColors", "color", function (v) { cbColor = v; });
  chipPick("cbStyles", "style", function (v) { cbStyle = v; });
  chipPick("cbGhosts", "ghost", function (v) { cbGhost = v; });
  document.getElementById("cbNew").addEventListener("click", function () {
    var f = document.getElementById("cbForm"); f.hidden = !f.hidden;
  });
  document.getElementById("cbCreate").addEventListener("click", async function () {
    var name = document.getElementById("cbName").value.trim();
    var msg = document.getElementById("cbMsg");
    if (!name) { msg.textContent = "Name the binder first."; return; }
    try {
      var r = await fetch("/api/inventory", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "binder-create", name: name,
          color: cbColor, style: cbStyle, ghost: cbGhost }),
      });
      var d = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(d.error || "Could not create binder.");
      document.getElementById("cbForm").hidden = true;
      document.getElementById("cbName").value = "";
      await load();
      if (d.binder) { state.tab = d.binder.id; state.page = 0; renderTabs(); renderPage(true); }
    } catch (err) { msg.textContent = err.message; }
  });
  function renderBinderList() {
    var box = document.getElementById("cbList");
    if (!box) return;
    if (!state.binders.length) {
      box.innerHTML = '<p class="cb-empty">No custom binders yet. Make one for slabs, trade bait, promos — whatever you collect.</p>';
      return;
    }
    box.innerHTML = state.binders.map(function (b) {
      var n = state.items.filter(function (i) { return i.collection === b.id; })
        .reduce(function (s, i) { return s + (i.quantity || 0); }, 0);
      var col = (COLORS.find(function (c) { return c[0] === b.color; }) || COLORS[0])[1];
      var bcov = Object.assign(defaultCover(b.name), b);
      return '<div class="cb-wrap"><button type="button" class="cb-card tilt' +
        (bcov.coverImage ? " has-img" : "") + '" data-binder="' + esc(b.id) +
        '" style="--cb:' + col + ';background:' + coverBackground(bcov) +
        '"><span class="cb-ghost">' + ghostHtml(bcov.ghost) + "</span><b>" + esc(b.name) +
        "</b><span>" + n + (n === 1 ? " card" : " cards") + " · " + esc(b.style || "classic") +
        '</span></button><button type="button" class="cb-edit" data-edit-binder="' +
        esc(b.id) + '">✏️ Edit</button></div>';
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("[data-binder]"), function (el) {
      el.addEventListener("click", function () {
        state.tab = el.dataset.binder; state.page = 0;
        wrap.classList.add("open"); renderTabs(); renderPage(true);
        wrap.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-edit-binder]"), function (el) {
      el.addEventListener("click", function (ev) {
        ev.stopPropagation(); openCoverEditor(el.dataset.editBinder);
      });
    });
    bindTilt(box);
  }

  /* Tasteful 3D tilt/shine (CSS 3D, pointer-driven; off for reduced motion). */
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function bindTilt(root) {
    if (reduceMotion || !root) return;
    Array.prototype.forEach.call(root.querySelectorAll(".tilt,.binder-cover,.pocket"), function (el) {
      if (el.dataset.tiltBound) return; el.dataset.tiltBound = "1";
      el.addEventListener("pointermove", function (ev) {
        var r = el.getBoundingClientRect();
        var x = (ev.clientX - r.left) / r.width - 0.5;
        var y = (ev.clientY - r.top) / r.height - 0.5;
        el.style.transform = "perspective(700px) rotateY(" + (x * 10) + "deg) rotateX(" + (-y * 10) + "deg)";
        el.style.setProperty("--shine-x", ((x + 0.5) * 100) + "%");
        el.style.setProperty("--shine-y", ((y + 0.5) * 100) + "%");
      });
      el.addEventListener("pointerleave", function () { el.style.transform = ""; });
    });
  }
  bindTilt(wrap);
  new MutationObserver(function () { bindTilt(wrap); })
    .observe($("binderPage"), { childList: true });

  renderTotals(); renderTabs(); renderPage(false);
  load();
  var dash = document.getElementById("dash");
  if (dash) {
    new MutationObserver(function () { if (!dash.hidden) load(); })
      .observe(dash, { attributes: true, attributeFilter: ["hidden"] });
  }
})();
