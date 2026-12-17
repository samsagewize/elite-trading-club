/* Pokedex binder on profile: slide to open, flip pages, tap a card.
   Real data only: GET /api/inventory {items, transactions, binders, summary}. */
(function () {
  "use strict";
  var wrap = document.getElementById("binderWrap");
  if (!wrap) return;
  var PER_PAGE = 9;
  var state = { tab: "inventory", page: 0, items: [], txns: [], binders: [], summary: {}, loaded: false };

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
      if (state.tab === "inventory") return col === "inventory" || !!binderName(col);
      return col === state.tab;
    }).map(function (it) {
      return {
        kind: "item", itemId: it.id, name: it.name, set: it.set,
        number: it.number, variant: it.variant, image: it.image,
        condition: it.condition, quantity: it.quantity,
        paidPer: it.paidStatus === "unpaid" ? it.owedPer : it.costBasisPer,
        paidStatus: it.paidStatus, askPrice: it.askPrice,
        marketPrice: it.marketPrice, collection: it.collection || "inventory",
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

  function pocketHtml(e, idx) {
    var price = e.kind === "item"
      ? (e.askPrice != null ? "Selling " + money(e.askPrice)
        : e.marketPrice != null ? money(e.marketPrice) + " market" : "")
      : (e.kind === "buy" ? "Paid " + money(e.pricePer) : "Sold " + money(e.pricePer));
    return '<button type="button" class="pocket" data-idx="' + idx + '" aria-label="' +
      esc(e.name || "Card") + '">' +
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
      var em = EMPTY[state.tab];
      page.innerHTML = '<div class="binder-empty"><b>' + esc(em[0]) + "</b>" + esc(em[1]) +
        '<br><br><a href="/inventory" style="color:#c8ff3d;font-weight:900">📷 Scan a card</a></div>';
    } else {
      var html = slice.map(function (e, i) { return pocketHtml(e, state.page * PER_PAGE + i); }).join("");
      for (var k = slice.length; k < PER_PAGE; k++) html += '<div class="pocket empty" aria-hidden="true">·</div>';
      page.innerHTML = html;
      Array.prototype.forEach.call(page.querySelectorAll(".pocket[data-idx]"), function (el) {
        el.addEventListener("click", function () { openCard(list[Number(el.dataset.idx)]); });
      });
    }
    if (flip) { page.classList.remove("flip"); void page.offsetWidth; page.classList.add("flip"); }
    $("binderPageLabel").textContent = "Page " + (state.page + 1) + " of " + pages;
    $("binderPrev").disabled = state.page <= 0;
    $("binderNext").disabled = state.page >= pages - 1;
  }

  function renderTabs() {
    $("binderTabs").innerHTML = TABS.map(function (t) {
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
        '<button type="button" class="alt">Back to binder</button></div>';
      document.body.appendChild(sheet);
      sheet.addEventListener("click", function (ev) { if (ev.target === sheet) sheet.remove(); });
      sheet.querySelector(".alt").addEventListener("click", function () { sheet.remove(); });
      return;
    }
    /* Tap a binder card -> edit right here, no leaving the binder. */
    var cond = CONDITIONS.indexOf(e.condition) >= 0 ? e.condition : "Near Mint";
    var paid = e.paidStatus || "paid";
    var qty = e.quantity || 1;
    sheet.innerHTML = head +
      '<div class="binder-rows">' +
        row("Market price", e.marketPrice != null ? money(e.marketPrice) : null) +
        row("Where it is", where) + "</div>" +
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
      "</div>" +
      '<p class="bedit-label">How many?</p>' +
      '<div class="bedit-qty"><button type="button" id="bMinus" aria-label="One less">\u2212</button>' +
      '<b id="bQty">' + qty + '</b><button type="button" id="bPlus" aria-label="One more">+</button></div>' +
      '<p class="bedit-msg" role="status" aria-live="polite"></p>' +
      '<button type="button" class="go" id="bSave">Save changes</button>' +
      '<button type="button" class="alt">Back to binder</button></div>';
    document.body.appendChild(sheet);
    function close() { sheet.remove(); }
    sheet.addEventListener("click", function (ev) { if (ev.target === sheet) close(); });
    sheet.querySelector(".alt").addEventListener("click", close);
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
            quantity: qty, collection: e.collection || "inventory",
            paidStatus: paid,
            paidPer: paidVal === "" ? 0 : Number(paidVal),
            askPrice: askVal === "" ? null : Number(askVal),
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

  async function load() {
    try {
      var r = await fetch("/api/inventory", { headers: { "Content-Type": "application/json" } });
      var d = await r.json().catch(function () { return {}; });
      if (!r.ok) return;
      state.items = d.items || [];
      state.txns = d.transactions || [];
      state.binders = d.binders || [];
      state.summary = d.summary || {};
      state.loaded = true;
      renderTotals(); renderTabs(); renderPage(false);
    } catch (e) {}
  }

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

  renderTotals(); renderTabs(); renderPage(false);
  load();
  var dash = document.getElementById("dash");
  if (dash) {
    new MutationObserver(function () { if (!dash.hidden) load(); })
      .observe(dash, { attributes: true, attributeFilter: ["hidden"] });
  }
})();
