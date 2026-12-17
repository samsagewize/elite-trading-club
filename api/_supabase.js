// Optional Supabase layer (REST, no SDK dependency).
// Active only when SUPABASE_URL + SUPABASE_ANON_KEY are set in Vercel.
// Until then every call is a no-op and the site keeps using Vercel Blob,
// so nothing breaks before Christian finishes the Supabase setup.
// Never put the service_role key in the browser or in chat; server env only
// if ever needed (this layer intentionally uses the anon key + RLS).

const GHOSTS = ["original", "classic", "gold", "mint", "violet", "rose", "cyan", "shadow", "pumpkin"];

function config() {
  const url = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_ANON_KEY || "";
  return url && key ? { url, key } : null;
}
function configured() { return !!config(); }
function cleanGhost(v) { return GHOSTS.includes(v) ? v : "original"; }

// Upsert a profile row keyed by the existing account id (text).
// Returns { configured, saved } and never throws to the caller.
async function upsertProfile(profile) {
  const cfg = config();
  if (!cfg) return { configured: false, saved: false };
  const row = {
    id: String(profile.id),
    email: String(profile.email || "").slice(0, 200),
    display_name: String(profile.displayName || "").slice(0, 80),
    ghost_variant: cleanGhost(profile.ghostVariant),
  };
  if (typeof profile.points === "number") row.points = Math.max(0, Math.floor(profile.points));
  if (profile.tier) row.tier = String(profile.tier).slice(0, 30);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(cfg.url + "/rest/v1/profiles", {
      signal: ctrl.signal,
      method: "POST",
      headers: {
        apikey: cfg.key,
        Authorization: "Bearer " + cfg.key,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(row),
    });
    clearTimeout(timer);
    return { configured: true, saved: r.ok, status: r.status };
  } catch (e) {
    return { configured: true, saved: false };
  }
}

module.exports = { configured, upsertProfile, cleanGhost, GHOSTS };
