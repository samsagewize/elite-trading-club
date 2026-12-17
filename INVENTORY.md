# Elite Trading Club — Inventory (Snap → Know → Log)

A mobile-first inventory dashboard for Christian's own cards first, vendors later.

## The flow

1. **Snap** — take a photo of a card on your phone (`/inventory.html`). The photo is
   downscaled on the phone and sent to the existing `/api/identify` vision endpoint.
   If the read fails, type the name + number manually — same flow from there.
2. **Know** — pick the exact TCGplayer match, then see the market side-by-side,
   each number labeled with its source:
   - **TCGplayer** — market price, last sold (price/condition/date), 30-day
     Near Mint median.
   - **eBay sold** — last sold + median of recent sold listings, when eBay answers.
   - **PriceCharting** — ungraded (and graded) price, when configured (below).
   - A **market estimate** = median of whichever source values actually came back,
     with the sources named. No source, no estimate — prices are never invented.
3. **Log** — "Did you buy it or sell it?" Enter quantity, condition, price per card
   (prefilled with the estimate), fees, shipping, date, note. It lands in your
   profile dashboard.

## Dashboard

Summary tiles: inventory market value, cost basis, unrealized profit, realized
profit, ROI %, money in, money out, cards owned. Inventory grid with per-item
Sell / Refresh-market / Remove, plus a full buys & sells ledger. Selling decrements
inventory and computes realized profit against your cost basis (fees and shipping
included in the math). Selling more than the dashboard knows about still records
the sale, with profit marked unknown instead of guessed.

Data is per-user JSON in the existing private Vercel Blob store at
`inventory/<userId>.json`, behind the existing session auth. Log in with the same
profile as the rest of the site, or create one on the page.

## Files

- `inventory.html` — page + inline styles (no CDNs)
- `inventory.js` — client flow
- `api/inventory.js` — auth-required inventory + ledger API
- `api/pricecharting.js` — PriceCharting adapter

## PriceCharting setup

Live PriceCharting prices need a **paid PriceCharting subscription** (their Prices
API is a premium feature). With a subscription, get the 40-character API token from
the PriceCharting Subscription page and set it in Vercel:

```
PRICECHARTING_API_TOKEN=<token>
```

Until then the PriceCharting card says so plainly and links to the PriceCharting
search for that card. The token is only ever sent to PriceCharting server-side; it
is never returned to the browser or logged.

## eBay caveat

eBay blocks cloud servers from reading sold-listing pages, so `/api/ebay` often
returns `blocked: true` from Vercel. The UI handles that honestly: it shows the
blocked message plus a direct link to eBay's sold listings for that card, and the
market estimate simply uses the sources that did answer. If eBay sold numbers
in-app become essential, the upgrade path is eBay's official APIs (Marketplace
Insights for sold data requires eBay approval).

## Test it on your phone

1. Deploy (push to the repo / Vercel preview), then open
   `https://<deployment>/inventory.html` on your phone.
2. Create a profile or log in.
3. Tap the big camera box, photograph a Pokémon or One Piece card with the number
   readable.
4. Confirm the exact match, check the three market sources, tap **I bought it**,
   enter what you paid, and add it — it should appear in the dashboard with cost
   basis and unrealized profit.
5. Use **Sell** on that item, log a sale price, and check realized profit, money
   in/out and ROI move.
6. Try **↻ Refresh market prices** to re-pull TCGplayer market values.

## Free eBay listings (PSA 10 etc.)
Raw prices/activity/chart = TCGplayer (free, in-app). eBay SOLD prices have no
free API (Browse = active only; Marketplace Insights = partner-only; Finding
retired 2025) and eBay 403s server scraping, so SOLD is a big exact-search
button. Live eBay listings show in Activity with a FREE eBay developer app:
1. developer.ebay.com -> sign in -> Application Keys -> create Production keyset
2. Vercel -> elite-trading-club -> Settings -> Environment Variables:
   EBAY_CLIENT_ID = App ID (Client ID), EBAY_CLIENT_SECRET = Cert ID
3. Redeploy. No paid plan needed.
