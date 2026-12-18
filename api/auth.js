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


// ---- Social binders: public profile, offers, messages ----
const crypto=require("crypto");
const SOCIAL="social/threads.json";
const clean=(v,n)=>String(v||"").replace(/\s+/g," ").trim().slice(0,n);
async function loadThreads(){const d=await store.readJSON(SOCIAL).catch(()=>null);return d&&Array.isArray(d.threads)?d.threads:[];}
async function saveThreads(t){await store.writeJSON(SOCIAL,{threads:t.slice(-500)});}
function pubCard(it,binders){
  const graded=/^(PSA|BGS)\b/.test(String(it.condition||""));
  const binder=(binders||[]).find(b=>b.id===it.collection);
  return {id:it.id,name:it.name,set:it.set||"",number:it.number||"",variant:it.variant||"",
    condition:it.condition||"Raw",quantity:it.quantity||1,image:it.image||"",
    askPrice:typeof it.askPrice==="number"?it.askPrice:null,
    value:graded?(typeof it.gradedValue==="number"?it.gradedValue:null):(typeof it.marketPrice==="number"?it.marketPrice:null),
    graded,section:it.collection==="stash"?"Show stash":binder?binder.name:"My inventory"};
}
async function publicBinder(user){
  const inv=await store.readJSON(`inventory/${user.id}.json`).catch(()=>null);
  const items=((inv&&inv.items)||[]).filter(it=>(it.collection||"inventory")!=="hidden"&&(it.quantity||0)>0);
  return items.map(it=>pubCard(it,inv&&inv.binders));
}
function threadView(t,meId,users){
  const otherId=t.buyerId===meId?t.sellerId:t.buyerId;
  const other=users[otherId]||{};
  return {id:t.id,role:t.sellerId===meId?"seller":"buyer",
    other:{id:otherId,name:other.name||"Member",avatar:other.avatar||""},
    item:t.item,offer:t.offer||null,messages:t.messages||[],
    unread:(t.messages||[]).filter(m=>m.fromId!==meId&&!(t.readBy&&t.readBy[meId]>=m.at)).length,
    updatedAt:t.updatedAt};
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


  if (req.method === "GET" && action === "public-profile") {
    const id=String((req.query&&req.query.id)||"");
    if(!/^[a-f0-9]{24}$/.test(id)) return send(res,404,{error:"Trader not found."});
    const user=await auth.readUser(id);
    const me=await auth.currentUser(req);
    if(!user||(user.leaderboardOptIn===false&&!(me&&me.id===id)))
      return send(res,404,{error:"This binder is private."});
    const cards=await publicBinder(user);
    return send(res,200,{profile:{id:user.id,name:user.name||"Member",bio:user.bio||"",
      avatar:user.avatar||"",tier:auth.tierFor(user.pointsVerified||0).name,
      me:!!(me&&me.id===id),cards:cards.reduce((a,c)=>a+c.quantity,0),
      value:Math.round(cards.reduce((a,c)=>a+(c.value||0)*c.quantity,0)*100)/100},binder:cards});
  }
  if (req.method === "GET" && action === "inbox") {
    const me=await auth.currentUser(req);
    if(!me) return send(res,401,{error:"Log in to see your inbox."});
    const threads=(await loadThreads()).filter(t=>t.buyerId===me.id||t.sellerId===me.id)
      .sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const ids=[...new Set(threads.flatMap(t=>[t.buyerId,t.sellerId]))];
    const users={}; await Promise.all(ids.map(async id=>{users[id]=await auth.readUser(id)||{};}));
    const views=threads.map(t=>threadView(t,me.id,users));
    return send(res,200,{threads:views,unread:views.reduce((a,t)=>a+t.unread,0)});
  }

  if (req.method === "GET") {
    const user = await auth.currentUser(req);
    if (!user) return send(res, 200, { user: null });
    const changed = await auth.linkSubscriber(user);
    if (changed) await auth.saveUser(user);
    return send(res, 200, { user: auth.publicUser(user) });
  }

  if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST" });


  if (["offer","message","offer-status","thread-read"].includes(action)) {
    const me=await auth.currentUser(req);
    if(!me) return send(res,401,{error:"Create a profile or log in first."});
    const b=readBody(req); const threads=await loadThreads(); const now=new Date().toISOString();
    if(action==="thread-read"){
      const t=threads.find(x=>x.id===b.threadId&&(x.buyerId===me.id||x.sellerId===me.id));
      if(!t) return send(res,404,{error:"Conversation not found."});
      t.readBy=t.readBy||{}; t.readBy[me.id]=now; await saveThreads(threads);
      return send(res,200,{ok:true});
    }
    if(action==="offer-status"){
      const t=threads.find(x=>x.id===b.threadId);
      if(!t||t.sellerId!==me.id||!t.offer) return send(res,404,{error:"Offer not found."});
      if(t.offer.status!=="pending") return send(res,400,{error:"This offer was already answered."});
      if(!["accepted","declined"].includes(b.status)) return send(res,400,{error:"Pick accept or decline."});
      t.offer.status=b.status; t.updatedAt=now;
      t.messages.push({fromId:me.id,at:now,text:b.status==="accepted"
        ?"Offer accepted ✅ Message me here to arrange payment and pickup/shipping."
        :"Thanks for the offer — I can't do that price right now."});
      await saveThreads(threads); return send(res,200,{ok:true,status:b.status});
    }
    if(action==="message"&&b.threadId){
      const t=threads.find(x=>x.id===b.threadId&&(x.buyerId===me.id||x.sellerId===me.id));
      const text=clean(b.text,500);
      if(!t) return send(res,404,{error:"Conversation not found."});
      if(!text) return send(res,400,{error:"Write a message first."});
      t.messages.push({fromId:me.id,text,at:now}); t.messages=t.messages.slice(-100);
      t.updatedAt=now; t.readBy=t.readBy||{}; t.readBy[me.id]=now;
      await saveThreads(threads); return send(res,200,{ok:true,threadId:t.id});
    }
    // new offer or first message about a card / profile
    const toId=String(b.toId||"");
    if(!/^[a-f0-9]{24}$/.test(toId)||toId===me.id) return send(res,400,{error:"Pick another trader."});
    const seller=await auth.readUser(toId);
    if(!seller||seller.leaderboardOptIn===false) return send(res,404,{error:"This binder is private."});
    let item=null;
    if(b.itemId){
      const cards=await publicBinder(seller);
      item=cards.find(c=>c.id===b.itemId)||null;
      if(!item) return send(res,404,{error:"That card is not in their public binder."});
    }
    const text=clean(b.text,500);
    if(action==="offer"){
      const amount=Math.round(Number(b.amount)*100)/100;
      if(!item) return send(res,400,{error:"Pick a card to make an offer on."});
      if(!(amount>0)||amount>1000000) return send(res,400,{error:"Enter an offer amount."});
      const t={id:crypto.randomBytes(12).toString("hex"),buyerId:me.id,sellerId:toId,item,
        offer:{amount,status:"pending",at:now},
        messages:[{fromId:me.id,at:now,text:text||`I want to buy it — offering $${amount.toFixed(2)}.`}],
        readBy:{[me.id]:now},createdAt:now,updatedAt:now};
      threads.push(t); await saveThreads(threads);
      return send(res,200,{ok:true,threadId:t.id});
    }
    if(!text) return send(res,400,{error:"Write a message first."});
    let t=[...threads].reverse().find(x=>x.buyerId===me.id&&x.sellerId===toId&&
      ((x.item&&x.item.id)===(item&&item.id)));
    if(!t){t={id:crypto.randomBytes(12).toString("hex"),buyerId:me.id,sellerId:toId,item,
      offer:null,messages:[],readBy:{},createdAt:now,updatedAt:now};threads.push(t);}
    t.messages.push({fromId:me.id,text,at:now}); t.updatedAt=now;
    t.readBy=t.readBy||{}; t.readBy[me.id]=now;
    await saveThreads(threads); return send(res,200,{ok:true,threadId:t.id});
  }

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
