// Per-user card inventory, binders, wishlist + vendor-POS deal ledger
// for Elite Trading Club (DeckTradr-style buy / sell / trade deals).
//
//   GET  /api/inventory -> { items, transactions, binders, wishlist, summary }
//   POST { action:"buy"|"sell", card, quantity, condition, pricePer, fees,
//          shipping, date, note, collection }          (single card)
//   POST { action:"deal", mode:"buy"|"sell"|"trade",
//          lines:[{ side:"get"|"give", card, quantity, condition,
//                   pricePer, collection }],
//          cashToYou, fees, shipping, date, note }    (whole deal, one save)
//          trade: "give" lines leave your collection at their trade value,
//          "get" lines enter it; cashToYou is cash the other person pays
//          you on top (negative = you pay them).
//   POST { action:"edit-item", itemId, condition, quantity, collection,
//          paidStatus:"paid"|"unpaid"|"owned", paidPer, askPrice, notes, variant }
//   POST { action:"delete-item", itemId }
//   POST { action:"update-market", itemId, marketPrice }
//   POST { action:"move-item", itemId, collection }
//   POST { action:"binder-create", name, color, style, ghost }
//   POST { action:"binder-cover", binderId:"main"|<id>, name, color,
//          style, pattern, ghost, coverImage } -> edit cover/background
//   POST { action:"wishlist-add", card, targetPrice, note }
//   POST { action:"wishlist-remove", wishId }
//
// collection is "inventory" (business / for sale), "stash" (personal), or a
// custom binder id. Auth required. Data: private Blob inventory/<userId>.json.
// Prices are never invented: marketPrice only passes through a real source.
const crypto = require("crypto");
const { send, fetchWithTimeout, cleanQuery } = require("./_lib");
const auth = require("./_auth");
const store = require("./_store");
const supabase = require("./_supabase");
const rewards = require("./_rewards");

const CONDITIONS = [
  "Raw", "Near Mint", "Lightly Played", "Moderately Played",
  "Heavily Played", "Damaged", "Graded",
  "PSA 10", "PSA 9", "PSA 8", "BGS 10", "BGS 9.5", "BGS 9",
];

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
function money(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return round2(Math.min(n, 10000000));
}
function signedMoney(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return round2(Math.max(-10000000, Math.min(n, 10000000)));
}
function quantity(v) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, 10000);
}
function str(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
}
function isoDate(v) {
  const s = String(v || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))) return s;
  return new Date().toISOString().slice(0, 10);
}
function newId() { return crypto.randomBytes(10).toString("hex"); }
const PAID_STATUSES = ["paid", "unpaid", "owned"];
function paidStatusOf(v, fallback) {
  return PAID_STATUSES.includes(v) ? v : (fallback || "paid");
}
// Existing items predate paidStatus: cost on file = paid, $0 = already owned.
function itemPaidStatus(it) {
  return PAID_STATUSES.includes(it.paidStatus)
    ? it.paidStatus : ((it.costBasisPer || 0) > 0 ? "paid" : "owned");
}

function cleanCard(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const productId = Number(c.productId);
  return {
    productId: Number.isFinite(productId) && productId > 0 ? Math.round(productId) : null,
    game: c.game === "onepiece" ? "onepiece" : "pokemon",
    name: str(c.name, 120),
    set: str(c.set, 120),
    number: str(c.number, 40),
    variant: str(c.variant, 80),
    image: /^https:\/\//.test(String(c.image || "")) ? String(c.image).slice(0, 500) : "",
    url: /^https:\/\//.test(String(c.url || "")) ? String(c.url).slice(0, 500) : "",
    marketPrice: money(c.marketPrice, null),
  };
}

// "inventory" | "stash" | custom binder id (binder ids are hex from newId).
function collectionOf(v, binders) {
  const s = str(v, 40);
  if (s === "stash") return "stash";
  if (s === "hidden") return "hidden";
  if (s && s !== "inventory" && Array.isArray(binders) &&
      binders.some((b) => b.id === s)) return s;
  return "inventory";
}

function sameItem(item, card, condition, collection) {
  if ((item.collection || "inventory") !== collection) return false;
  if (card.productId && item.productId) {
    return item.productId === card.productId &&
      item.condition === condition &&
      (item.variant || "") === (card.variant || "");
  }
  return item.name.toLowerCase() === card.name.toLowerCase() &&
    (item.number || "") === (card.number || "") &&
    item.condition === condition &&
    (item.variant || "") === (card.variant || "");
}

const isGradedCond = (c) => /^(PSA|BGS)\b/.test(String(c || ""));
// Effective value: graded cards use the owner's graded value only —
// the raw TCGplayer market is never presented as a slab's market.
function effValue(it) {
  if (isGradedCond(it.condition))
    return typeof it.gradedValue === "number" ? it.gradedValue : null;
  return typeof it.marketPrice === "number" ? it.marketPrice : null;
}

function summarize(data) {
  const items = data.items || [];
  const txns = data.transactions || [];
  let units = 0, costBasis = 0, marketValue = 0, marketCostBasis = 0, paidMarketValue = 0, marketCoverage = 0;
  const byCollection = {};
  const bucket = (key) => byCollection[key] ||
    (byCollection[key] = { units: 0, marketValue: 0, costBasis: 0 });
  bucket("inventory"); bucket("stash"); bucket("hidden");
  for (const b of data.binders || []) bucket(b.id);
  const movers = [];
  for (const it of items) {
    const bk = bucket(it.collection || "inventory");
    units += it.quantity; bk.units += it.quantity;
    const paidCost = itemPaidStatus(it) === "paid" ? (it.costBasisPer || 0) : 0;
    costBasis += it.quantity * paidCost;
    bk.costBasis += it.quantity * paidCost;
    const val = effValue(it);
    if (val !== null) {
      marketValue += it.quantity * val;
      bk.marketValue += it.quantity * val;
      marketCostBasis += it.quantity * paidCost;
      if (itemPaidStatus(it) === "paid") paidMarketValue += it.quantity * val;
      marketCoverage += 1;
      const pl = round2((val - paidCost) * it.quantity);
      if (itemPaidStatus(it) === "paid") movers.push({
        name: it.name, quantity: it.quantity, collection: it.collection || "inventory",
        marketPrice: val, graded: isGradedCond(it.condition),
        condition: it.condition, costBasisPer: it.costBasisPer || 0, pl,
        plPct: it.costBasisPer > 0
          ? round2(((val - it.costBasisPer) / it.costBasisPer) * 100) : null,
      });
    }
  }
  for (const key of Object.keys(byCollection)) {
    byCollection[key].marketValue = round2(byCollection[key].marketValue);
    byCollection[key].costBasis = round2(byCollection[key].costBasis);
  }
  let moneyIn = 0, moneyOut = 0, realizedProfit = 0, totalBuyCost = 0;
  for (const t of txns) {
    // Trade card values are consideration, not cash: only the cash-
    // difference entry moves money in/out for a trade.
    if (t.type === "buy") {
      if (t.dealMode !== "trade" && t.paidStatus !== "unpaid" &&
          t.paidStatus !== "owned") moneyOut += t.total;
      totalBuyCost += t.total;
    } else if (t.type === "sell") {
      if (t.dealMode !== "trade") moneyIn += t.total;
      if (typeof t.profit === "number") realizedProfit += t.profit;
    } else if (t.type === "cash") {
      if (t.total > 0) moneyIn += t.total; else moneyOut += Math.abs(t.total);
    }
  }
  const unrealizedProfit = paidMarketValue - marketCostBasis;
  movers.sort((a, b) => Math.abs(b.pl) - Math.abs(a.pl));
  return {
    units, distinctItems: items.length,
    costBasis: round2(costBasis), marketValue: round2(marketValue), marketCoverage,
    unrealizedProfit: round2(unrealizedProfit),
    realizedProfit: round2(realizedProfit),
    moneyIn: round2(moneyIn), moneyOut: round2(moneyOut),
    totalBuyCost: round2(totalBuyCost),
    roiPct: totalBuyCost > 0
      ? round2(((realizedProfit + unrealizedProfit) / totalBuyCost) * 100) : null,
    byCollection,
    topMovers: movers.slice(0, 5),
    wishlistCount: (data.wishlist || []).length,
    wishlistTargetTotal: round2((data.wishlist || [])
      .reduce((s, w) => s + (w.targetPrice || 0), 0)),
  };
}

async function loadData(userId) {
  const data = (await store.readJSON(`inventory/${userId}.json`)) || {};
  data.items = Array.isArray(data.items) ? data.items : [];
  data.transactions = Array.isArray(data.transactions) ? data.transactions : [];
  data.binders = Array.isArray(data.binders) ? data.binders.slice(0, 50) : [];
  data.wishlist = Array.isArray(data.wishlist) ? data.wishlist : [];
  for (const it of data.items) {
    it.collection = collectionOf(it.collection, data.binders);
    it.paidStatus = itemPaidStatus(it);
    it.notes = typeof it.notes === "string" ? it.notes : "";
  }
  for (const t of data.transactions) {
    if (t.type !== "cash") t.collection = collectionOf(t.collection, data.binders);
  }
  return data;
}
async function saveData(userId, data) {
  data.updatedAt = new Date().toISOString();
  data.transactions = data.transactions.slice(0, 2000);
  data.wishlist = data.wishlist.slice(0, 500);
  await store.writeJSON(`inventory/${userId}.json`, data);
}
function readBody(req) {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  return b && typeof b === "object" ? b : {};
}
function payload(data, extra) {
  return Object.assign({
    ok: true, ghostVariant: data.ghostVariant || "original",
    items: data.items, transactions: data.transactions,
    binders: data.binders, mainCover: data.mainCover || null,
    wishlist: data.wishlist, summary: summarize(data),
  }, extra || {});
}

// One buy line -> inventory merge + ledger entry. extraCost = this line's
// share of deal fees/shipping, folded into cost basis.
function applyBuy(data, line, ctx) {
  const { card, qty, condition, pricePer, collection } = line;
  const paidStatus = paidStatusOf(line.paidStatus);
  const total = round2(qty * pricePer + (line.extraCost || 0));
  // Cost basis is only money actually paid. Unpaid = amount owed is kept
  // in owedPer; already-owned = $0 cost. Neither fakes profit.
  const landedPer = paidStatus === "paid" ? total / qty : 0;
  let item = data.items.find((it) => sameItem(it, card, condition, collection));
  if (item) {
    const oldQty = item.quantity;
    item.costBasisPer = round2(
      (oldQty * (item.costBasisPer || 0) + qty * landedPer) / (oldQty + qty));
    item.quantity = oldQty + qty;
    if (paidStatus === "paid") item.paidStatus = "paid";
    else if (!item.paidStatus) item.paidStatus = paidStatus;
    if (paidStatus === "unpaid") item.owedPer = pricePer;
    if (line.notes) item.notes = line.notes;
    if (line.askPrice != null) item.askPrice = line.askPrice;
    if (card.marketPrice !== null) {
      item.marketPrice = card.marketPrice; item.marketUpdatedAt = ctx.now;
    }
    if (!item.image && card.image) item.image = card.image;
  } else {
    item = {
      id: newId(), ...card, collection, condition, quantity: qty,
      costBasisPer: round2(landedPer), paidStatus,
      owedPer: paidStatus === "unpaid" ? pricePer : null,
      notes: line.notes || "", askPrice: line.askPrice != null ? line.askPrice : null,
      gradedValue: line.gradedValue != null ? money(line.gradedValue, null) : null,
      marketUpdatedAt: card.marketPrice !== null ? ctx.now : null,
      createdAt: ctx.now,
    };
    data.items.unshift(item);
  }
  return {
    id: newId(), type: "buy", dealId: ctx.dealId, dealMode: ctx.dealMode,
    collection, itemId: item.id,
    card: pickCard(card), condition, quantity: qty, pricePer,
    fees: round2(line.extraCost || 0), shipping: 0, total, profit: null,
    paidStatus, date: ctx.date, note: ctx.note, createdAt: ctx.now,
  };
}

// One sell/give line -> inventory decrement + realized profit when the
// cost basis is fully known; overselling records the sale, profit unknown.
function applySell(data, line, ctx) {
  const { card, qty, condition, pricePer, collection } = line;
  const total = round2(qty * pricePer - (line.extraCost || 0));
  const item = data.items.find((it) => sameItem(it, card, condition, collection));
  let profit = null;
  if (item) {
    const ownedQty = Math.min(qty, item.quantity);
    if (ownedQty === qty) profit = round2(total - (item.costBasisPer || 0) * qty);
    item.quantity -= ownedQty;
    if (item.quantity <= 0) data.items = data.items.filter((it) => it.id !== item.id);
  }
  return {
    id: newId(), type: "sell", dealId: ctx.dealId, dealMode: ctx.dealMode,
    collection, itemId: item ? item.id : null,
    card: pickCard(card), condition, quantity: qty, pricePer,
    fees: round2(line.extraCost || 0), shipping: 0, total, profit,
    date: ctx.date, note: ctx.note, createdAt: ctx.now,
  };
}
function pickCard(card) {
  return {
    productId: card.productId, game: card.game, name: card.name, set: card.set,
    number: card.number, variant: card.variant, image: card.image,
  };
}

function cleanLine(raw, binders) {
  const l = raw && typeof raw === "object" ? raw : {};
  const card = cleanCard(l.card);
  const qty = quantity(l.quantity);
  const pricePer = money(l.pricePer, null);
  if (!card.name || !qty || pricePer === null) return null;
  return {
    side: l.side === "give" ? "give" : "get",
    card, qty, pricePer,
    condition: CONDITIONS.includes(l.condition) ? l.condition : "Near Mint",
    paidStatus: paidStatusOf(l.paidStatus),
    askPrice: money(l.askPrice, null),
    notes: str(l.notes, 200),
    hasPhoto: !!l.hasPhoto,
    collection: collectionOf(l.collection, binders),
    extraCost: 0,
  };
}

// PriceCharting + popular-cards live in this same function (routed via
// ?action= and a vercel.json rewrite) because the Hobby plan caps a
// deployment at 12 serverless functions and the site was already at 12.
async function pricecharting(req, res) {
  const query = cleanQuery(req.query && req.query.q);
  if (!query) return send(res, 400, { error: "Enter a card name." });
  const searchUrl = `https://www.pricecharting.com/search-products?q=${encodeURIComponent(query)}&type=prices`;
  const token = process.env.PRICECHARTING_API_TOKEN;
  if (!token) {
    return send(res, 200, {
      source: "PriceCharting", configured: false, needsToken: true, searchUrl,
      message: "PriceCharting live prices need a paid PriceCharting subscription token (PRICECHARTING_API_TOKEN). Tap through to see it on PriceCharting.",
    });
  }
  const pennies = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) / 100 : null;
  };
  try {
    const url = "https://www.pricecharting.com/api/products?t=" + encodeURIComponent(token) + "&q=" + encodeURIComponent(query);
    const r = await fetchWithTimeout(url, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("PriceCharting HTTP " + r.status);
    const data = await r.json();
    const p = (Array.isArray(data && data.products) ? data.products : [])[0];
    if (!p) return send(res, 200, { source: "PriceCharting", configured: true, product: null, searchUrl, message: "No PriceCharting match for that search." }, 3600);
    return send(res, 200, {
      source: "PriceCharting", configured: true, searchUrl,
      product: {
        id: p.id != null ? String(p.id) : null,
        name: p["product-name"] || "",
        console: p["console-name"] || "",
        ungraded: pennies(p["loose-price"]),
        graded: pennies(p["graded-price"]),
        bgs10: pennies(p["bgs-10-price"]),
        manualOnly: pennies(p["manual-only-price"]),
        salesVolume: p["sales-volume"] != null && Number.isFinite(Number(p["sales-volume"])) ? Number(p["sales-volume"]) : null,
      },
    }, 3600);
  } catch (e) {
    console.error("pricecharting failed");
    return send(res, 200, { source: "PriceCharting", configured: true, product: null, searchUrl, message: "PriceCharting didn't answer. Tap through to check it there." });
  }
}

async function popular(req, res) {
  try {
    const idx = await store.loadIndex();
    const all = Object.keys(idx.products).map((id) => ({ id: Number(id), ...idx.products[id] }));
    const score = (p) => (p.picks || 0) * 2 + (p.searches || 0);
    const top = all.sort((a, b) => score(b) - score(a)).slice(0, 6);
    const recent = idx.recent.slice(0, 6)
      .map((r) => ({ id: r.id, at: r.at, ...(idx.products[r.id] || {}) }))
      .filter((p) => p.name);
    return send(res, 200, { popular: top, recent }, 60);
  } catch (e) {
    return send(res, 200, { popular: [], recent: [] });
  }
}


// Award pending points for a buy/sell/deal/batch save. Never blocks the
// save itself: inventory is already stored, points are best-effort and
// idempotent via the client's saveId (retry/re-save = no double count).
async function awardPoints(user, lines, body, fallbackId, date) {
  try {
    const r = await rewards.awardInventorySave(user, lines, {
      saveId: str(body && body.saveId, 80) || fallbackId || "",
      date,
    });
    await rewards.retallyUser(user);
    await auth.saveUser(user);
    return {
      awarded: r.awarded, entries: r.created,
      pointsPending: user.pointsPending || 0,
      pointsVerified: user.pointsVerified || 0,
    };
  } catch (e) {
    console.error("points award failed", e && e.message);
    return null;
  }
}

module.exports = async (req, res) => {
  const qAction = String((req.query && req.query.action) || "");
  if (req.method === "GET" && qAction === "pricecharting") return pricecharting(req, res);
  if (req.method === "GET" && qAction === "popular") return popular(req, res);

  const user = await auth.currentUser(req);
  if (!user) return send(res, 401, { error: "Log in to see your inventory." });

  try {
    const data = await loadData(user.id);
    if (req.method === "GET") return send(res, 200, payload(data));
    if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST" });

    const b = readBody(req);
    const action = String(b.action || qAction || "");
    const now = new Date().toISOString();

    if (action === "ghost") {
      data.ghostVariant = supabase.cleanGhost(b.ghostVariant);
      await saveData(user.id, data);
      const sb = await supabase.upsertProfile({
        id: user.id, email: user.email,
        displayName: user.name || "", ghostVariant: data.ghostVariant,
      });
      return send(res, 200, {
        ok: true, ghostVariant: data.ghostVariant,
        supabase: sb.configured ? (sb.saved ? "saved" : "error") : "not-configured",
      });
    }
    if (action === "edit-item") {
      const item = data.items.find((it) => it.id === String(b.itemId || ""));
      if (!item) return send(res, 404, { error: "That item is already gone." });
      if (b.condition !== undefined) {
        if (!CONDITIONS.includes(b.condition)) {
          return send(res, 400, { error: "Pick a condition from the list." });
        }
        item.condition = b.condition;
      }
      if (b.quantity !== undefined) {
        const q = quantity(b.quantity);
        if (!q) return send(res, 400, { error: "Quantity must be at least 1." });
        item.quantity = q;
      }
      if (b.variant !== undefined) item.variant = str(b.variant, 80);
      if (b.notes !== undefined) item.notes = str(b.notes, 200);
      if (b.askPrice !== undefined) {
        item.askPrice = (b.askPrice === null || b.askPrice === "")
          ? null : money(b.askPrice, null);
      }
      if (b.gradedValue !== undefined) {
        item.gradedValue = (b.gradedValue === null || b.gradedValue === "")
          ? null : money(b.gradedValue, null);
      }
      if (b.paidStatus !== undefined || b.paidPer !== undefined) {
        const status = paidStatusOf(b.paidStatus, itemPaidStatus(item));
        const paidPer = b.paidPer !== undefined
          ? money(b.paidPer, null) : (item.costBasisPer || 0);
        if (status === "paid" && paidPer === null) {
          return send(res, 400, { error: "Enter what you paid per card." });
        }
        item.paidStatus = status;
        item.costBasisPer = status === "paid" ? paidPer : 0;
        item.owedPer = status === "unpaid"
          ? (paidPer !== null && paidPer > 0 ? paidPer : (item.owedPer || null))
          : null;
      }
      if (b.collection !== undefined) {
        item.collection = collectionOf(b.collection, data.binders);
      }
      item.updatedAt = now;
      // Editing condition/binder can make this the same stack as another
      // row: merge quantities with weighted paid cost.
      const clash = data.items.find((it) => it.id !== item.id &&
        sameItem(it, item, item.condition, item.collection || "inventory"));
      if (clash) {
        const totalQty = clash.quantity + item.quantity;
        const paidQty = (itemPaidStatus(clash) === "paid" ? clash.quantity : 0) +
          (itemPaidStatus(item) === "paid" ? item.quantity : 0);
        clash.costBasisPer = paidQty > 0 ? round2(
          (clash.quantity * (itemPaidStatus(clash) === "paid" ? (clash.costBasisPer || 0) : 0) +
           item.quantity * (itemPaidStatus(item) === "paid" ? (item.costBasisPer || 0) : 0)) / paidQty) : 0;
        clash.paidStatus = paidQty > 0 ? "paid" : itemPaidStatus(item);
        clash.quantity = totalQty;
        if (item.notes && !clash.notes) clash.notes = item.notes;
        if (item.askPrice != null) clash.askPrice = item.askPrice;
        if (item.gradedValue != null) clash.gradedValue = item.gradedValue;
        data.items = data.items.filter((it) => it.id !== item.id);
      }
      await saveData(user.id, data);
      return send(res, 200, payload(data));
    }
    if (action === "delete-item") {
      const before = data.items.length;
      data.items = data.items.filter((it) => it.id !== String(b.itemId || ""));
      if (data.items.length === before) return send(res, 404, { error: "That item is already gone." });
      await saveData(user.id, data);
      return send(res, 200, payload(data));
    }
    if (action === "update-market") {
      const item = data.items.find((it) => it.id === String(b.itemId || ""));
      if (!item) return send(res, 404, { error: "That item is already gone." });
      const mp = money(b.marketPrice, null);
      if (mp === null) return send(res, 400, { error: "No market price to save." });
      item.marketPrice = mp;
      item.marketUpdatedAt = now;
      await saveData(user.id, data);
      return send(res, 200, payload(data));
    }
    if (action === "move-item") {
      const item = data.items.find((it) => it.id === String(b.itemId || ""));
      if (!item) return send(res, 404, { error: "That item is already gone." });
      const dest = collectionOf(b.collection, data.binders);
      const clash = data.items.find((it) => it.id !== item.id &&
        sameItem(it, item, item.condition, dest));
      if (clash) {
        const totalQty = clash.quantity + item.quantity;
        clash.costBasisPer = round2(
          (clash.quantity * (clash.costBasisPer || 0) +
           item.quantity * (item.costBasisPer || 0)) / totalQty);
        clash.quantity = totalQty;
        data.items = data.items.filter((it) => it.id !== item.id);
      } else {
        item.collection = dest;
      }
      await saveData(user.id, data);
      return send(res, 200, payload(data));
    }

    if (action === "binder-cover") {
      const COLORS = ["lime", "gold", "violet", "cyan", "rose", "mint", "black"];
      const STYLES = ["classic", "holo", "matte", "retro"];
      const PATTERNS = ["none", "stars", "dots", "stripes", "grid", "waves"];
      const GHOSTS = ["original", "classic", "gold", "mint", "violet", "rose", "cyan", "shadow", "pumpkin", "crown", "shades", "star"];
      let img = typeof b.coverImage === "string" ? b.coverImage : "";
      if (img && !(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) && img.length <= 480000)) {
        return send(res, 400, { error: "That cover image is too big. Pick a smaller photo." });
      }
      const cover = {
        name: str(b.name, 40),
        color: COLORS.includes(b.color) ? b.color : "lime",
        style: STYLES.includes(b.style) ? b.style : "classic",
        pattern: PATTERNS.includes(b.pattern) ? b.pattern : "none",
        ghost: GHOSTS.includes(b.ghost) ? b.ghost : "original",
        coverImage: img,
      };
      if (String(b.binderId || "main") === "main") {
        data.mainCover = cover;
      } else {
        const binder = data.binders.find((x) => x.id === String(b.binderId));
        if (!binder) return send(res, 404, { error: "That binder is gone." });
        Object.assign(binder, cover, { name: cover.name || binder.name });
      }
      await saveData(user.id, data);
      return send(res, 200, payload(data, { cover }));
    }
    if (action === "binder-create") {
      const name = str(b.name, 40);
      if (!name) return send(res, 400, { error: "Name the binder first." });
      if (data.binders.length >= 50) return send(res, 400, { error: "That's a lot of binders — 50 max." });
      const existing = data.binders.find(
        (x) => x.name.toLowerCase() === name.toLowerCase());
      const COLORS = ["lime", "gold", "violet", "cyan", "rose", "mint", "black"];
      const STYLES = ["classic", "holo", "matte", "retro"];
      const binder = existing || { id: newId(), name, createdAt: now,
        color: COLORS.includes(b.color) ? b.color : "lime",
        style: STYLES.includes(b.style) ? b.style : "classic",
        ghost: str(b.ghost, 24) || "original",
        pattern: ["none","stars","dots","stripes","grid","waves"].includes(b.pattern) ? b.pattern : "none",
        coverImage: (typeof b.coverImage === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(b.coverImage) && b.coverImage.length <= 480000) ? b.coverImage : "" };
      if (!existing) data.binders.push(binder);
      await saveData(user.id, data);
      return send(res, 200, payload(data, { binder }));
    }
    if (action === "wishlist-add") {
      const card = cleanCard(b.card);
      if (!card.name) return send(res, 400, { error: "Which card is this? Add a name first." });
      const dupe = data.wishlist.find((w) =>
        (card.productId && w.card.productId === card.productId) ||
        (w.card.name.toLowerCase() === card.name.toLowerCase() &&
         (w.card.number || "") === (card.number || "")));
      const wish = {
        id: dupe ? dupe.id : newId(), card,
        targetPrice: money(b.targetPrice, null),
        note: str(b.note, 200), createdAt: dupe ? dupe.createdAt : now,
      };
      data.wishlist = [wish, ...data.wishlist.filter((w) => w.id !== wish.id)];
      await saveData(user.id, data);
      return send(res, 200, payload(data, { wish }));
    }
    if (action === "wishlist-remove") {
      const before = data.wishlist.length;
      data.wishlist = data.wishlist.filter((w) => w.id !== String(b.wishId || ""));
      if (data.wishlist.length === before) return send(res, 404, { error: "That wishlist card is already gone." });
      await saveData(user.id, data);
      return send(res, 200, payload(data));
    }

    if (action === "buy" || action === "sell") {
      const line = cleanLine({
        side: action === "buy" ? "get" : "give",
        card: b.card, quantity: b.quantity, condition: b.condition,
        pricePer: b.pricePer, collection: b.collection, hasPhoto: !!b.hasPhoto,
      }, data.binders);
      if (!line) return send(res, 400, { error: "Check the card, quantity and price per card." });
      line.extraCost = round2(money(b.fees, 0) + money(b.shipping, 0));
      const ctx = {
        dealId: null, dealMode: action, date: isoDate(b.date),
        note: str(b.note, 200), now,
      };
      const txn = action === "buy" ? applyBuy(data, line, ctx) : applySell(data, line, ctx);
      txn.fees = money(b.fees, 0);
      txn.shipping = money(b.shipping, 0);
      data.transactions.unshift(txn);
      await saveData(user.id, data);
      const points = await awardPoints(user, [line], b, txn.id, ctx.date);
      return send(res, 200, payload(data, { transaction: txn, points }));
    }

    // Binder Trade / Selling: pick exact cards already in the binder by
    // itemId, confirm price received (sell) or trade value + cash
    // difference (trade). Decrements those exact items, records Sold
    // activity (dealMode sell|trade). Trade card value is consideration,
    // not cash — only cashToYou moves money in/out (see summarize).
    if (action === "binder-deal") {
      const mode = b.mode === "trade" ? "trade" : b.mode === "sell" ? "sell" : null;
      if (!mode) return send(res, 400, { error: "Pick Trade or Selling." });
      const rawLines = Array.isArray(b.lines) ? b.lines.slice(0, 50) : [];
      if (!rawLines.length) {
        return send(res, 400, { error: "Select at least one card from your binder." });
      }
      const seen = new Set();
      const lines = [];
      for (const raw of rawLines) {
        const l = raw && typeof raw === "object" ? raw : {};
        const item = data.items.find((it) => it.id === String(l.itemId || ""));
        const qty = quantity(l.quantity);
        const pricePer = money(l.pricePer, null);
        if (!item || seen.has(item.id) || !qty || pricePer === null) {
          return send(res, 400, { error: "Check the selected cards, quantities and prices." });
        }
        if (qty > item.quantity) {
          return send(res, 400, {
            error: `You only have ${item.quantity} × ${item.name} in your binder.`,
          });
        }
        seen.add(item.id);
        lines.push({ item, qty, pricePer });
      }
      const ctx = {
        dealId: newId(), dealMode: mode, date: isoDate(b.date),
        note: str(b.note, 200), now,
      };
      const txns = lines.map(({ item, qty, pricePer }) => {
        const total = round2(qty * pricePer);
        const profit = round2(total - (item.costBasisPer || 0) * qty);
        const txn = {
          id: newId(), type: "sell", dealId: ctx.dealId, dealMode: mode,
          collection: item.collection || "inventory", itemId: item.id,
          card: pickCard(item), condition: item.condition, quantity: qty,
          pricePer, fees: 0, shipping: 0, total, profit,
          date: ctx.date, note: ctx.note, createdAt: now,
        };
        item.quantity -= qty;
        return txn;
      });
      data.items = data.items.filter((it) => it.quantity > 0);
      const cashToYou = mode === "trade" ? signedMoney(b.cashToYou) : 0;
      if (cashToYou !== 0) {
        txns.push({
          id: newId(), type: "cash", dealId: ctx.dealId, dealMode: mode,
          collection: null, itemId: null,
          card: { productId: null, game: "pokemon", name: "Cash difference",
                  set: "", number: "", variant: "", image: "" },
          condition: "", quantity: 1, pricePer: Math.abs(cashToYou),
          fees: 0, shipping: 0, total: cashToYou, profit: null,
          date: ctx.date, note: ctx.note, createdAt: now,
        });
      }
      data.transactions = [...txns, ...data.transactions];
      await saveData(user.id, data);
      const points = await awardPoints(user,
        lines.map(({ item, qty }) => ({ card: item, qty, hasPhoto: false })),
        b, ctx.dealId, ctx.date);
      return send(res, 200, payload(data, {
        deal: { id: ctx.dealId, mode, cashToYou,
          giveTotal: round2(lines.reduce((s, l) => s + l.qty * l.pricePer, 0)),
          transactions: txns },
        points,
      }));
    }

    if (action === "deal") {
      const mode = ["buy", "sell", "trade"].includes(b.mode) ? b.mode : null;
      if (!mode) return send(res, 400, { error: "Pick buy, sell or trade." });
      const rawLines = Array.isArray(b.lines) ? b.lines.slice(0, 50) : [];
      const lines = rawLines.map((l) => cleanLine(l, data.binders));
      if (!lines.length || lines.some((l) => !l)) {
        return send(res, 400, { error: "Every card in the deal needs a name, quantity and price." });
      }
      if (mode === "buy") lines.forEach((l) => { l.side = "get"; });
      if (mode === "sell") lines.forEach((l) => { l.side = "give"; });
      if (mode === "trade" &&
          (!lines.some((l) => l.side === "get") || !lines.some((l) => l.side === "give"))) {
        return send(res, 400, { error: "A trade needs cards on both sides." });
      }
      // Fees/shipping spread across lines by value (evenly if all $0).
      const extras = round2(money(b.fees, 0) + money(b.shipping, 0));
      if (extras > 0) {
        const gross = lines.reduce((s, l) => s + l.qty * l.pricePer, 0);
        let assigned = 0;
        lines.forEach((l, i) => {
          l.extraCost = i === lines.length - 1
            ? round2(extras - assigned)
            : round2(gross > 0 ? extras * (l.qty * l.pricePer) / gross
                               : extras / lines.length);
          assigned = round2(assigned + l.extraCost);
        });
      }
      const ctx = {
        dealId: newId(), dealMode: mode, date: isoDate(b.date),
        note: str(b.note, 200), now,
      };
      // Give-side first so a trade never merges into a card leaving the
      // same collection in the same deal.
      const ordered = [...lines.filter((l) => l.side === "give"),
                       ...lines.filter((l) => l.side === "get")];
      const txns = ordered.map((l) =>
        l.side === "get" ? applyBuy(data, l, ctx) : applySell(data, l, ctx));
      const cashToYou = mode === "trade" ? signedMoney(b.cashToYou) : 0;
      if (cashToYou !== 0) {
        txns.push({
          id: newId(), type: "cash", dealId: ctx.dealId, dealMode: mode,
          collection: null, itemId: null,
          card: { productId: null, game: "pokemon", name: "Cash difference",
                  set: "", number: "", variant: "", image: "" },
          condition: "", quantity: 1, pricePer: Math.abs(cashToYou),
          fees: 0, shipping: 0, total: cashToYou, profit: null,
          date: ctx.date, note: ctx.note, createdAt: now,
        });
      }
      data.transactions = [...txns, ...data.transactions];
      await saveData(user.id, data);
      const points = await awardPoints(user, lines, b, ctx.dealId, ctx.date);
      const getTotal = round2(lines.filter((l) => l.side === "get")
        .reduce((s, l) => s + l.qty * l.pricePer, 0));
      const giveTotal = round2(lines.filter((l) => l.side === "give")
        .reduce((s, l) => s + l.qty * l.pricePer, 0));
      return send(res, 200, payload(data, {
        deal: { id: ctx.dealId, mode, getTotal, giveTotal, cashToYou,
                fees: money(b.fees, 0), shipping: money(b.shipping, 0),
                transactions: txns },
        points,
      }));
    }

    return send(res, 400, { error: "Unknown action." });
  } catch (e) {
    console.error("inventory failed", e && e.message);
    return send(res, 500, { error: "Couldn't save that right now. Try again." });
  }
};

// Exported for tests.
module.exports.summarize = summarize;
module.exports.cleanCard = cleanCard;
module.exports.applyBuy = applyBuy;
module.exports.applySell = applySell;
module.exports.cleanLine = cleanLine;
