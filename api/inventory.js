// Per-user card inventory + buy/sell ledger for Elite Trading Club.
//
//   GET  /api/inventory                       -> { items, transactions, summary }
//   POST /api/inventory { action: "buy",  card, quantity, condition, pricePer, fees, shipping, date, note, collection }
//   POST /api/inventory { action: "sell", card, quantity, condition, pricePer, fees, shipping, date, note, collection }
//   collection is "inventory" (business / for sale) or "stash" (personal);
//   it defaults to "inventory", including for items saved before it existed.
//   POST /api/inventory { action: "delete-item", itemId }
//   POST /api/inventory { action: "update-market", itemId, marketPrice }
//
// Auth required. Data lives in private Blob JSON at inventory/<userId>.json.
// Prices are never invented here: marketPrice only ever comes from the client
// passing through a real source value (e.g. TCGplayer market price).
const crypto = require("crypto");
const { send, fetchWithTimeout, cleanQuery } = require("./_lib");
const auth = require("./_auth");
const store = require("./_store");

const CONDITIONS = [
  "Near Mint",
  "Lightly Played",
  "Moderately Played",
  "Heavily Played",
  "Damaged",
  "Graded",
];

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function money(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return round2(Math.min(n, 10000000));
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

function newId() {
  return crypto.randomBytes(10).toString("hex");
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

function collectionOf(v) {
  return v === "stash" ? "stash" : "inventory";
}

function sameItem(item, card, condition, collection) {
  if (collectionOf(item.collection) !== collection) return false;
  if (card.productId && item.productId) {
    return (
      item.productId === card.productId &&
      item.condition === condition &&
      (item.variant || "") === (card.variant || "")
    );
  }
  return (
    item.name.toLowerCase() === card.name.toLowerCase() &&
    (item.number || "") === (card.number || "") &&
    item.condition === condition &&
    (item.variant || "") === (card.variant || "")
  );
}

function summarize(data) {
  const items = data.items || [];
  const txns = data.transactions || [];
  let units = 0;
  let costBasis = 0;
  let marketValue = 0;
  let marketCostBasis = 0;
  let marketCoverage = 0;
  const byCollection = {
    inventory: { units: 0, marketValue: 0, costBasis: 0 },
    stash: { units: 0, marketValue: 0, costBasis: 0 },
  };
  for (const it of items) {
    const bucket = byCollection[collectionOf(it.collection)];
    units += it.quantity;
    bucket.units += it.quantity;
    costBasis += it.quantity * (it.costBasisPer || 0);
    bucket.costBasis += it.quantity * (it.costBasisPer || 0);
    if (typeof it.marketPrice === "number") {
      marketValue += it.quantity * it.marketPrice;
      bucket.marketValue += it.quantity * it.marketPrice;
      marketCostBasis += it.quantity * (it.costBasisPer || 0);
      marketCoverage += 1;
    }
  }
  for (const key of Object.keys(byCollection)) {
    byCollection[key].marketValue = round2(byCollection[key].marketValue);
    byCollection[key].costBasis = round2(byCollection[key].costBasis);
  }
  let moneyIn = 0;
  let moneyOut = 0;
  let realizedProfit = 0;
  let totalBuyCost = 0;
  for (const t of txns) {
    if (t.type === "buy") {
      moneyOut += t.total;
      totalBuyCost += t.total;
    } else if (t.type === "sell") {
      moneyIn += t.total;
      if (typeof t.profit === "number") realizedProfit += t.profit;
    }
  }
  const unrealizedProfit = marketValue - marketCostBasis;
  return {
    units,
    distinctItems: items.length,
    costBasis: round2(costBasis),
    marketValue: round2(marketValue),
    marketCoverage,
    unrealizedProfit: round2(unrealizedProfit),
    realizedProfit: round2(realizedProfit),
    moneyIn: round2(moneyIn),
    moneyOut: round2(moneyOut),
    totalBuyCost: round2(totalBuyCost),
    roiPct:
      totalBuyCost > 0
        ? round2(((realizedProfit + unrealizedProfit) / totalBuyCost) * 100)
        : null,
    byCollection,
  };
}

async function loadData(userId) {
  const data = (await store.readJSON(`inventory/${userId}.json`)) || {};
  data.items = Array.isArray(data.items) ? data.items : [];
  data.transactions = Array.isArray(data.transactions) ? data.transactions : [];
  for (const it of data.items) it.collection = collectionOf(it.collection);
  for (const t of data.transactions) t.collection = collectionOf(t.collection);
  return data;
}

async function saveData(userId, data) {
  data.updatedAt = new Date().toISOString();
  // Keep the ledger bounded; inventory itself is never trimmed.
  data.transactions = data.transactions.slice(0, 2000);
  await store.writeJSON(`inventory/${userId}.json`, data);
}

function readBody(req) {
  let b = req.body;
  if (typeof b === "string") {
    try { b = JSON.parse(b); } catch { b = {}; }
  }
  return b && typeof b === "object" ? b : {};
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

module.exports = async (req, res) => {
  const qAction = String((req.query && req.query.action) || "");
  if (req.method === "GET" && qAction === "pricecharting") return pricecharting(req, res);
  if (req.method === "GET" && qAction === "popular") return popular(req, res);

  const user = await auth.currentUser(req);
  if (!user) return send(res, 401, { error: "Log in to see your inventory." });

  try {
    const data = await loadData(user.id);

    if (req.method === "GET") {
      return send(res, 200, {
        items: data.items,
        transactions: data.transactions,
        summary: summarize(data),
      });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST" });

    const b = readBody(req);
    const action = String(b.action || "");

    if (action === "delete-item") {
      const before = data.items.length;
      data.items = data.items.filter((it) => it.id !== String(b.itemId || ""));
      if (data.items.length === before) return send(res, 404, { error: "That item is already gone." });
      await saveData(user.id, data);
      return send(res, 200, { ok: true, items: data.items, transactions: data.transactions, summary: summarize(data) });
    }

    if (action === "update-market") {
      const item = data.items.find((it) => it.id === String(b.itemId || ""));
      if (!item) return send(res, 404, { error: "That item is already gone." });
      const mp = money(b.marketPrice, null);
      if (mp === null) return send(res, 400, { error: "No market price to save." });
      item.marketPrice = mp;
      item.marketUpdatedAt = new Date().toISOString();
      await saveData(user.id, data);
      return send(res, 200, { ok: true, items: data.items, transactions: data.transactions, summary: summarize(data) });
    }

    if (action !== "buy" && action !== "sell") {
      return send(res, 400, { error: "Unknown action." });
    }

    const card = cleanCard(b.card);
    if (!card.name) return send(res, 400, { error: "Which card is this? Add a name first." });
    const qty = quantity(b.quantity);
    if (!qty) return send(res, 400, { error: "Quantity needs to be at least 1." });
    const pricePer = money(b.pricePer, null);
    if (pricePer === null) return send(res, 400, { error: "Enter the price per card." });
    const fees = money(b.fees, 0);
    const shipping = money(b.shipping, 0);
    const condition = CONDITIONS.includes(b.condition) ? b.condition : "Near Mint";
    const date = isoDate(b.date);
    const note = str(b.note, 200);
    const collection = collectionOf(b.collection);
    const now = new Date().toISOString();

    let item = data.items.find((it) => sameItem(it, card, condition, collection));
    let profit = null;
    let total;

    if (action === "buy") {
      total = round2(qty * pricePer + fees + shipping);
      // Cost basis per card includes fees/shipping spread across the buy.
      const landedPer = total / qty;
      if (item) {
        const oldQty = item.quantity;
        item.costBasisPer = round2(
          (oldQty * (item.costBasisPer || 0) + qty * landedPer) / (oldQty + qty)
        );
        item.quantity = oldQty + qty;
        if (card.marketPrice !== null) {
          item.marketPrice = card.marketPrice;
          item.marketUpdatedAt = now;
        }
        if (!item.image && card.image) item.image = card.image;
      } else {
        item = {
          id: newId(),
          ...card,
          collection,
          condition,
          quantity: qty,
          costBasisPer: round2(landedPer),
          marketUpdatedAt: card.marketPrice !== null ? now : null,
          createdAt: now,
        };
        data.items.unshift(item);
      }
    } else {
      total = round2(qty * pricePer - fees - shipping);
      if (item) {
        const ownedQty = Math.min(qty, item.quantity);
        const costKnown = ownedQty === qty;
        profit = costKnown
          ? round2(total - (item.costBasisPer || 0) * qty)
          : null;
        item.quantity -= ownedQty;
        if (item.quantity <= 0) {
          data.items = data.items.filter((it) => it.id !== item.id);
        }
        if (!costKnown && !note) {
          // Selling more than the dashboard knows about: still record it,
          // but don't pretend we know the profit.
        }
      } else {
        profit = null;
      }
    }

    const txn = {
      id: newId(),
      type: action,
      collection,
      itemId: item ? item.id : null,
      card: {
        productId: card.productId,
        game: card.game,
        name: card.name,
        set: card.set,
        number: card.number,
        variant: card.variant,
        image: card.image,
      },
      condition,
      quantity: qty,
      pricePer,
      fees,
      shipping,
      total,
      profit,
      date,
      note,
      createdAt: now,
    };
    data.transactions.unshift(txn);
    await saveData(user.id, data);
    return send(res, 200, {
      ok: true,
      transaction: txn,
      items: data.items,
      transactions: data.transactions,
      summary: summarize(data),
    });
  } catch (e) {
    console.error("inventory failed", e && e.message);
    return send(res, 500, { error: "Couldn't save that right now. Try again." });
  }
};

// Exported for tests.
module.exports.summarize = summarize;
module.exports.cleanCard = cleanCard;
