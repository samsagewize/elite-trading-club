// eBay SOLD listings only. Fetches eBay's public sold/completed search page
// (LH_Sold=1&LH_Complete=1) and reads price, sold date and title. If eBay
// blocks the request we say so and return only the sold-search link.
const { BROWSER_UA, GAMES, send, fetchWithTimeout, cleanQuery } = require("./_lib");

function soldUrl(q) {
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=60`;
}

function decode(s) {
  return String(s || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSold(html) {
  const out = [];
  // Split into result cards (newer "s-card" layout and older "s-item" layout).
  const chunks = html.split(/<li[^>]+class="[^"]*\b(?:s-card|s-item)\b[^"]*"/i).slice(1);
  for (const raw of chunks) {
    const chunk = raw.slice(0, 20000);
    const text = decode(chunk);
    if (/Shop on eBay/i.test(text)) continue;
    const dateM = text.match(/Sold\s+([A-Z][a-z]{2}\s+\d{1,2},\s+\d{4})/);
    if (!dateM) continue;
    let title = "";
    const tM =
      chunk.match(/class="[^"]*(?:s-card__title|s-item__title)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|h3|span)>/i) ||
      chunk.match(/<img[^>]+alt="([^"]+)"/i);
    if (tM) title = decode(tM[1]).replace(/^New Listing\s*/i, "").replace(/Opens in a new window or tab$/i, "").trim();
    const pM =
      chunk.match(/class="[^"]*(?:s-card__price|s-item__price)[^"]*"[^>]*>([\s\S]*?)<\/span>\s*(?:<\/span>)?/i);
    const priceText = pM ? decode(pM[1]) : "";
    const nums = priceText.match(/\$\s?[\d,]+(?:\.\d{2})?/g);
    if (!nums) continue;
    const price = Number(nums[0].replace(/[$,\s]/g, ""));
    const linkM = chunk.match(/href="(https:\/\/www\.ebay\.com\/itm\/\d+)[^"]*"/i);
    out.push({
      title,
      price,
      priceText: nums.length > 1 ? `${nums[0]} to ${nums[1]}` : nums[0],
      date: dateM[1],
      url: linkM ? linkM[1] : null,
    });
    if (out.length >= 30) break;
  }
  return out;
}

// ?probe=1 reports (status codes only) which public eBay sold-data URLs answer
// this server. Used to check whether eBay has stopped blocking cloud servers.
async function probe(res) {
  const q = "charizard ex 223/197";
  const urls = {
    soldSearchHtml: soldUrl(q),
    soldSearchRss: soldUrl(q) + "&_rss=1",
    mobileSoldSearch: `https://m.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1`,
    soldSearchCategory: `https://www.ebay.com/sch/183454/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1`,
    findingApiNoKey: `https://svcs.ebay.com/services/search/FindingService/v1?OPERATION-NAME=findCompletedItems&SERVICE-VERSION=1.13.0&RESPONSE-DATA-FORMAT=JSON&keywords=${encodeURIComponent(q)}`,
    homepage: "https://www.ebay.com/",
  };
  const out = {};
  await Promise.all(Object.keys(urls).map(async (k) => {
    try {
      const r = await fetchWithTimeout(urls[k], { headers: { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow" }, 10000);
      const body = await r.text();
      out[k] = { status: r.status, bytes: body.length, soldMarkers: (body.match(/s-(card|item)__price/g) || []).length };
    } catch (e) {
      out[k] = { error: String(e && (e.name || e.message)) };
    }
  }));
  return send(res, 200, { region: process.env.VERCEL_REGION || null, results: out });
}


// FREE eBay Browse API (active listings). Needs a free eBay developer app:
// developer.ebay.com -> create app -> Production keys. Set in Vercel:
// EBAY_CLIENT_ID + EBAY_CLIENT_SECRET. Sold data is NOT in Browse (that is
// Marketplace Insights, partner-only); sold stays tap-through link.
let _tok = null, _tokExp = 0;
async function ebayToken() {
  const id = process.env.EBAY_CLIENT_ID || process.env.EBAY_APP_ID;
  const secret = process.env.EBAY_CLIENT_SECRET || process.env.EBAY_CERT_ID;
  if (!id || !secret) return null;
  if (_tok && Date.now() < _tokExp) return _tok;
  const r = await fetchWithTimeout("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64") },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope"),
  }, 10000);
  if (!r.ok) throw new Error("eBay OAuth HTTP " + r.status);
  const d = await r.json();
  _tok = d.access_token; _tokExp = Date.now() + (Number(d.expires_in || 7200) - 120) * 1000;
  return _tok;
}
async function activeListings(q) {
  const tok = await ebayToken();
  if (!tok) return { configured: false, listings: [] };
  const url = "https://api.ebay.com/buy/browse/v1/item_summary/search?q=" +
    encodeURIComponent(q) + "&limit=20&sort=price";
  const r = await fetchWithTimeout(url, { headers: {
    Authorization: "Bearer " + tok, "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
    Accept: "application/json" } }, 10000);
  if (!r.ok) throw new Error("eBay Browse HTTP " + r.status);
  const d = await r.json();
  return { configured: true, total: d.total || 0, listings: (d.itemSummaries || []).map((x) => ({
    title: x.title || "", price: x.price ? Number(x.price.value) : null,
    url: x.itemWebUrl || null, image: x.image ? x.image.imageUrl : null,
    condition: x.condition || "", endDate: x.itemEndDate || null,
    buyingOptions: x.buyingOptions || [],
  })).filter((x) => x.price != null) };
}

module.exports = async (req, res) => {
  if (req.query && req.query.probe === "1") return probe(res);
  const { game = "pokemon", q } = req.query || {};
  if (!GAMES[game]) return send(res, 400, { error: "Only Pokémon and One Piece are supported." });
  const query = cleanQuery(q);
  if (!query) return send(res, 400, { error: "Enter a card name." });
  const fullQuery = `${GAMES[game].ebayWord} ${query}`;
  const url = soldUrl(fullQuery);
  const activeUrl = `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(fullQuery)}&_sop=15&_ipg=60`;
  let browse = { configured: false, listings: [] };
  try { browse = await activeListings(fullQuery); } catch (e) { browse = { configured: true, listings: [], error: "eBay Browse API did not answer." }; }
  try {
    const r = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
    });
    const html = await r.text();
    const challenged = /captcha|Pardon Our Interruption|splashui\/challenge/i.test(html.slice(0, 50000)) && !/s-(card|item)__price/.test(html);
    if (!r.ok || challenged) {
      return send(res, 200, { source: "eBay sold listings", query: fullQuery, url, activeUrl, blocked: true, status: r.status, sales: [], ...browse }, 120);
    }
    const sales = parseSold(html);
    return send(res, 200, { source: "eBay sold listings", query: fullQuery, url, activeUrl, blocked: false, sales, ...browse }, 900);
  } catch (e) {
    console.error("ebay failed", e && e.message);
    return send(res, 200, { source: "eBay sold listings", query: fullQuery, url, activeUrl, blocked: true, error: "eBay did not answer.", sales: [], ...browse });
  }
};
