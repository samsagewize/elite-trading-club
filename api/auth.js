// POST /api/auth?action=register|login|logout   GET /api/auth  (current user)
const { send } = require("./_lib");
const auth = require("./_auth");
const rewards = require("./_rewards");
const store = require("./_store");

// Leaderboard shows real members only: verification/test/demo accounts
// created while building the app never appear, even with cards logged.
function isTestAccount(u) {
  const email = String(u.email || "").toLowerCase();
  const name = String(u.name || "").toLowerCase().trim();
  if (/@(example|test|demo|localhost)\./.test(email)) return true;
  if (/(^|[._-])(test|tester|testing|demo|sample|seed|fixture|qa|pts)([._-]|@)/.test(email)) return true;
  if (/\b(test|tester|testing|demo|sample|seed|fixture)\b/.test(name)) return true;
  if (/^(pts|points|binder|leaderboard|scan|inventory|profile|referral|elite|etc)[\s._-]*(test|tester|new|demo|user|account)?$/.test(name)) return true;
  return false;
}

function readBody(req) {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  return b || {};
}

module.exports = async (req, res) => {
  const action = String((req.query && req.query.action) || "").toLowerCase();

  if (req.method === "GET" && action === "leaderboard") {
    // Public aggregate only: display name, avatar, card count, value.
    // Hidden cards never count. No emails, no card lists.
    try {
      const me = await auth.currentUser(req);
      const users = await auth.listUsers();
      const rows = [];
      for (let i = 0; i < users.length; i += 20) {
        const chunk = users.slice(i, i + 20);
        const invs = await Promise.all(chunk.map((u) =>
          store.readJSON(`inventory/${u.id}.json`).catch(() => null)));
        chunk.forEach((u, j) => {
          if (u.leaderboardOptIn === false) return;
          if (isTestAccount(u)) return;
          const items = (invs[j] && invs[j].items) || [];
          let cards = 0, value = 0;
          for (const it of items) {
            if ((it.collection || "inventory") === "hidden") continue;
            cards += it.quantity || 0;
            // Graded slabs count at the owner's graded value, never raw market.
            const v = /^(PSA|BGS)\b/.test(String(it.condition || ""))
              ? it.gradedValue : it.marketPrice;
            if (typeof v === "number") value += it.quantity * v;
          }
          if (cards > 0) rows.push({
            id: u.id, name: u.name || "Member", avatar: u.avatar || "",
            tier: auth.tierFor(u.pointsVerified || 0).name,
            cards, value: Math.round(value * 100) / 100,
            me: !!(me && me.id === u.id),
          });
        });
      }
      rows.sort((a, b) => b.cards - a.cards || b.value - a.value);
      const ranked = rows.map((r, i) => ({ rank: i + 1, ...r }));
      const mine = ranked.find((r) => r.me) || null;
      return send(res, 200, { leaders: ranked.slice(0, 50), me: mine, total: ranked.length });
    } catch (e) {
      console.error("leaderboard failed", e && e.message);
      return send(res, 500, { error: "Leaderboard isn't available right now." });
    }
  }

  if (req.method === "GET") {
    const user = await auth.currentUser(req);
    if (!user) return send(res, 200, { user: null });
    const changed = await auth.linkSubscriber(user);
    if (changed) await auth.saveUser(user);
    return send(res, 200, { user: auth.publicUser(user) });
  }

  if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST" });

  if (action === "profile") {
    const user = await auth.currentUser(req);
    if (!user) return send(res, 401, { error: "Log in to edit your profile." });
    const b = readBody(req);
    if (b.name !== undefined) user.name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (b.bio !== undefined) user.bio = String(b.bio || "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (b.leaderboardOptIn !== undefined) user.leaderboardOptIn = b.leaderboardOptIn !== false;
    if (b.avatar !== undefined) {
      const av = String(b.avatar || "");
      if (av === "") user.avatar = "";
      else if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(av) && av.length <= 220000) user.avatar = av;
      else return send(res, 400, { error: "That picture is too big. Try a smaller one." });
    }
    await auth.saveUser(user);
    return send(res, 200, { ok: true, user: auth.publicUser(user) });
  }

  if (action === "logout") {
    auth.clearSession(res);
    return send(res, 200, { ok: true });
  }

  if (!process.env.SESSION_SECRET) {
    return send(res, 500, { error: "Sign-in isn't available right now." });
  }

  const b = readBody(req);
  const email = auth.normalizeEmail(b.email);
  const password = String(b.password || "");
  const ip = auth.clientIp(req);

  if (action === "register") {
    if (!auth.isValidEmail(email)) return send(res, 400, { error: "Please enter a valid email address." });
    if (password.length < 8 || password.length > 128) return send(res, 400, { error: "Please choose a password of at least 8 characters." });
    const name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const ipLimit = await auth.rateLimit("reg-ip", ip, 8, 60 * 60 * 1000);
    const emLimit = await auth.rateLimit("reg-email", email, 5, 60 * 60 * 1000);
    if (!ipLimit.ok || !emLimit.ok) return send(res, 429, { error: "Too many sign-up tries. Please wait and try again." });
    try {
      const result = await auth.createUser({ email, password, name });
      if (result.error) return send(res, result.status || 400, { error: result.error });
      // Referral: +25 pending points to the referrer, once per new
      // profile, no self-referral, capped + pending club verification.
      try {
        const refId = String(b.referredBy || "").trim().toLowerCase();
        if (/^[a-f0-9]{24}$/.test(refId) && refId !== result.user.id) {
          const referrer = await auth.readUser(refId);
          if (referrer) {
            result.user.referredBy = refId;
            await auth.saveUser(result.user);
            const r = await rewards.awardReferral(referrer, result.user);
            if (r.awarded) {
              await rewards.retallyUser(referrer);
              await auth.saveUser(referrer);
            }
          }
        }
      } catch (e) { console.error("referral award failed", e && e.message); }
      auth.setSession(res, result.user);
      return send(res, 200, { ok: true, user: auth.publicUser(result.user) });
    } catch (e) {
      console.error("register failed", e && e.message);
      return send(res, 500, { error: "Couldn't create that profile right now. Please try again." });
    }
  }

  if (action === "login") {
    if (!auth.isValidEmail(email) || !password) return send(res, 400, { error: "Please enter your email and password." });
    const ipLimit = await auth.rateLimit("login-ip", ip, 30, 15 * 60 * 1000);
    const emLimit = await auth.rateLimit("login-email", email, 10, 15 * 60 * 1000);
    if (!ipLimit.ok || !emLimit.ok) return send(res, 429, { error: "Too many login tries. Please wait and try again." });
    try {
      const user = await auth.findUserByEmail(email);
      const ok = user && await auth.verifyPassword(password, user.pass);
      if (!ok) return send(res, 401, { error: "That email or password doesn't match." });
      const changed = await auth.linkSubscriber(user);
      if (changed) await auth.saveUser(user);
      auth.setSession(res, user);
      return send(res, 200, { ok: true, user: auth.publicUser(user) });
    } catch (e) {
      console.error("login failed", e && e.message);
      return send(res, 500, { error: "Couldn't log in right now. Please try again." });
    }
  }

  return send(res, 400, { error: "Unknown action." });
};
