(() => {
  const $ = (id) => document.getElementById(id);
  const authPanel = $("authPanel");
  const dash = $("dash");
  const authMsg = $("authMsg");
  const registerForm = $("registerForm");
  const loginForm = $("loginForm");


  function setMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text || "";
    el.className = "sub-msg" + (kind ? " " + kind : "");
  }

  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ headers: { "Content-Type": "application/json" } }, opts));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    return data;
  }

  function showAuth() {
    authPanel.hidden = false;
    dash.hidden = true;
  }

  function renderUser(user) {
    $("whoName").textContent = user.name || "Member";
    $("whoEmail").textContent = user.email;
    $("whoSub").hidden = !user.subscriber;
    const t = user.tier || { name: "Bronze", id: "bronze", progress: 0 };
    const badge = $("tierBadge");
    badge.textContent = t.name;
    badge.className = "tier-badge " + (t.id || "bronze");
    $("ptsVerified").textContent = String(user.pointsVerified || 0);
    $("ptsPending").textContent = (user.pointsPending || 0) + " points pending review";
    const fill = $("tierFill");
    fill.style.width = Math.round((t.progress || 0) * 100) + "%";
    $("tierNext").textContent = t.next
      ? `${Math.max(0, (t.nextAt || 0) - (user.pointsVerified || 0))} points to ${t.next}`
      : "You're at Gold. Nice work.";
  }

  function statusLabel(s) {
    if (s === "verified") return "Verified";
    if (s === "rejected") return "Not verified";
    return "Pending";
  }

  function money(n) {
    const x = Number(n);
    if (!Number.isFinite(x)) return "";
    return "$" + x.toFixed(2);
  }

  function renderHistory(entries) {
    const box = $("history");
    if (!entries || !entries.length) {
      box.innerHTML = '<p class="empty">No cards logged yet.</p>';
      return;
    }
    const groups = { bought: [], sold: [] };
    entries.forEach((e) => (groups[e.type] || groups.bought).push(e));
    box.innerHTML = ["bought", "sold"].map((k) => {
      const list = groups[k];
      if (!list.length) return "";
      const title = k === "bought" ? "Bought from us" : "Sold to us";
      return `<h3 class="set-head">${title}</h3>` + list.map((e) => {
        const meta = [e.set, e.number && ("#" + e.number), e.condition, e.date].filter(Boolean).join(" · ");
        const photo = e.hasPhoto && e.photoUrl
          ? `<img class="hist-photo" src="${e.photoUrl}" alt="">`
          : "";
        return `<article class="hist">
          ${photo}
          <div class="hist-text">
            <p class="m-name">${escapeHtml(e.cardName)}</p>
            <p class="m-sub">${escapeHtml(meta)}</p>
            <p class="m-sub">${money(e.price)}${e.ref ? " · ref " + escapeHtml(e.ref) : ""}</p>
          </div>
          <div class="hist-side">
            <span class="st st-${e.status}">${statusLabel(e.status)}</span>
            <b>+${e.totalPoints}</b>
          </div>
        </article>`;
      }).join("");
    }).join("");
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  async function loadDash() {
    const data = await api("/api/rewards");
    authPanel.hidden = true;
    dash.hidden = false;
    renderUser(data.user);
    renderHistory(data.entries);
  }

  async function boot() {
    try {
      const me = await api("/api/auth");
      if (me.user) await loadDash();
      else showAuth();
    } catch {
      showAuth();
    }
  }

  document.querySelectorAll(".auth-tabs .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-tab");
      document.querySelectorAll(".auth-tabs .chip").forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
      registerForm.hidden = tab !== "register";
      loginForm.hidden = tab !== "login";
      setMsg(authMsg, "", "");
    });
  });

  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/auth?action=register", {
        method: "POST",
        body: JSON.stringify({
          name: $("regName").value,
          referredBy: (() => { try { return localStorage.getItem("etc_referred_by") || ""; } catch { return ""; } })(),
          email: $("regEmail").value,
          password: $("regPass").value,
        }),
      });
      await loadDash();
    } catch (err) {
      setMsg(authMsg, err.message, "err");
    }
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/auth?action=login", {
        method: "POST",
        body: JSON.stringify({
          email: $("loginEmail").value,
          password: $("loginPass").value,
        }),
      });
      await loadDash();
    } catch (err) {
      setMsg(authMsg, err.message, "err");
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    try { await api("/api/auth?action=logout", { method: "POST", body: "{}" }); } catch {}
    showAuth();
    setMsg(authMsg, "You're logged out.", "ok");
  });

  boot();
})();
