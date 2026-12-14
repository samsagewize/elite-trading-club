// GET /api/pricecharting?q=charizard+ex+223%2F197
//
// PriceCharting's Prices API needs a paid subscription token
// (PRICECHARTING_API_TOKEN env var). With a token we return the first
// matching product's ungraded ("loose") and graded prices. Without one we
// say so plainly and hand back a search link. We never invent a price and
// never return or log the token (their API takes it as a query parameter).
const { send, fetchWithTimeout, cleanQuery } = require("./_lib");

function searchUrl(q) {
  return `https://www.pricecharting.com/search-products?q=${encodeURIComponent(q)}&type=prices`;
}

function pennies(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) / 100 : null;
}

module.exports = async (req, res) => {
  const query = cleanQuery(req.query && req.query.q);
  if (!query) return send(res, 400, { error: "Enter a card name." });

  const token = process.env.PRICECHARTING_API_TOKEN;
  if (!token) {
    return send(res, 200, {
      source: "PriceCharting",
      configured: false,
      needsToken: true,
      searchUrl: searchUrl(query),
      message:
        "PriceCharting live prices need a paid PriceCharting subscription token (PRICECHARTING_API_TOKEN). Tap through to see it on PriceCharting.",
    });
  }

  try {
    const url =
      "https://www.pricecharting.com/api/products?t=" +
      encodeURIComponent(token) +
      "&q=" +
      encodeURIComponent(query);
    const r = await fetchWithTimeout(url, {
      headers: { Accept: "application/json" },
    });
    if (!r.ok) throw new Error(`PriceCharting HTTP ${r.status}`);
    const data = await r.json();
    const products = Array.isArray(data && data.products) ? data.products : [];
    const p = products[0];
    if (!p) {
      return send(res, 200, {
        source: "PriceCharting",
        configured: true,
        product: null,
        searchUrl: searchUrl(query),
        message: "No PriceCharting match for that search.",
      }, 3600);
    }
    return send(res, 200, {
      source: "PriceCharting",
      configured: true,
      product: {
        id: p.id != null ? String(p.id) : null,
        name: p["product-name"] || "",
        console: p["console-name"] || "",
        ungraded: pennies(p["loose-price"]),
        graded: pennies(p["graded-price"]),
        salesVolume:
          p["sales-volume"] != null && Number.isFinite(Number(p["sales-volume"]))
            ? Number(p["sales-volume"])
            : null,
      },
      searchUrl: searchUrl(query),
    }, 3600);
  } catch (e) {
    // Deliberately generic: the request URL contains the token.
    console.error("pricecharting failed");
    return send(res, 200, {
      source: "PriceCharting",
      configured: true,
      product: null,
      searchUrl: searchUrl(query),
      message: "PriceCharting didn't answer. Tap through to check it there.",
    });
  }
};
