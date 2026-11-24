// --- Auth guard (Phase 2): the dashboard requires a session cookie. ---
(async () => {
  const API = "https://api.drawvox.com";
  try {
    const r = await fetch(`${API}/api/auth/me`, { credentials: "include" });
    if (!r.ok) throw new Error("unauthorized");
    const { user } = await r.json();
    const nameEl = document.querySelector(".user-name");
    if (nameEl) nameEl.textContent = user.display_name || user.email;
    if (typeof initAccountSettings === "function") initAccountSettings(user);
    const chip = document.querySelector(".user-chip");
    if (chip && !document.getElementById("signOutBtn")) {
      const btn = document.createElement("button");
      btn.id = "signOutBtn";
      btn.textContent = "Sign out";
      btn.style.cssText = "margin-top:8px;background:none;border:1px solid #d9d2c4;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:12px;";
      btn.addEventListener("click", async () => {
        await fetch(`${API}/api/auth/logout`, { method: "POST", credentials: "include" });
        location.href = "sign-in.html";
      });
      chip.appendChild(btn);
    }
  } catch {
    // Keep the destination so a remix link survives the sign-in redirect.
    location.href = "sign-in.html?next=" + encodeURIComponent(location.pathname + location.search);
  }
})();

// DrawVox dashboard.
// Overview + Create wired to the live API (Phase 2 2c). Characters wired live in 2a.
// Gallery/Credits: gallery grid is fed by the same live outputs list as Overview;
// Credits & Plan is live in Phase 3 (real products, live balance + ledger, subscription status).
// Settings > Account is live (profile + password, wired below).
// Catalog comes from GET /api/catalog; styles carry stage_count (never "stages").

const API_BASE = "https://api.drawvox.com";
async function api(path, opts = {}) {
  const r = await fetch(`${API_BASE}${path}`, { credentials: "include", ...opts });
  let data = null;
  try { data = await r.json(); } catch { /* non-JSON body */ }
  return { ok: r.ok, status: r.status, data };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (s) => document.querySelector(s);

/* ---------- Settings > Account (live) ---------- */
const ACCT_ERRORS = {
  invalid_display_name: "Display name must be 1–30 characters.",
  invalid_password: "Password must be at least 10 characters and not a commonly used password.",
  current_password_wrong: "Your current password doesn't match.",
  rate_limited: "Too many tries. Please wait a bit and try again.",
};
let acctHasPassword = false;
let acctGoogleLinked = false;

function acctSay(el, text, kind) {
  el.textContent = text || "";
  el.className = "msg " + (kind === "ok" ? "ok" : kind === "error" ? "error" : "");
}

function renderPasswordBlock() {
  $("#pwStatus").textContent = acctHasPassword
    ? "Password is set — you can sign in with it."
    : "No password set — email codes still work.";
  $("#togglePwBtn").textContent = acctHasPassword ? "Change password" : "Set a password";
  $("#currentPwField").hidden = !acctHasPassword;
  $("#googleStatus").textContent = acctGoogleLinked
    ? "Google — Connected."
    : "Google — Not connected. Sign in with Google once to link it.";
  $("#signinMethods").textContent =
    `Sign-in methods — email code: on · password: ${acctHasPassword ? "on" : "off"} · Google: ${acctGoogleLinked ? "on" : "off"}`;
}

function initAccountSettings(user) {
  acctHasPassword = !!user.has_password;
  acctGoogleLinked = !!user.google_linked;
  $("#acctEmail").value = user.email || "";
  $("#acctDisplayName").value = user.display_name || "";
  renderPasswordBlock();

  $("#saveProfileBtn").addEventListener("click", async () => {
    const btn = $("#saveProfileBtn");
    btn.disabled = true;
    acctSay($("#profileMsg"), "");
    try {
      const { ok, data } = await api("/api/auth/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ display_name: $("#acctDisplayName").value }),
      });
      if (!ok) return acctSay($("#profileMsg"), ACCT_ERRORS[data.error] || "Couldn't save. Try again.", "error");
      const nameEl = document.querySelector(".user-name");
      if (nameEl) nameEl.textContent = data.user.display_name || data.user.email;
      acctSay($("#profileMsg"), "Display name saved.", "ok");
    } catch {
      acctSay($("#profileMsg"), "Couldn't save. Try again.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  $("#togglePwBtn").addEventListener("click", () => {
    const form = $("#pwForm");
    form.hidden = !form.hidden;
    if (!form.hidden) {
      acctSay($("#pwMsg"), "");
      (acctHasPassword ? $("#currentPassword") : $("#newPassword")).focus();
    }
  });

  $("#savePasswordBtn").addEventListener("click", async () => {
    const btn = $("#savePasswordBtn");
    acctSay($("#pwMsg"), "");
    const next = $("#newPassword").value;
    if (next !== $("#confirmPassword").value) {
      return acctSay($("#pwMsg"), "New passwords don't match.", "error");
    }
    btn.disabled = true;
    try {
      const body = { new_password: next };
      if (acctHasPassword) body.current_password = $("#currentPassword").value;
      const { ok, data } = await api("/api/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!ok) return acctSay($("#pwMsg"), ACCT_ERRORS[data.error] || "Couldn't save. Try again.", "error");
      acctHasPassword = true;
      $("#currentPassword").value = "";
      $("#newPassword").value = "";
      $("#confirmPassword").value = "";
      $("#pwForm").hidden = true;
      renderPasswordBlock();
      acctSay($("#pwMsg"), "", "");
      if (window.showAlert) await showAlert({ title: "Password saved", body: "Your password has been set. You can use it to sign in from now on. Other devices have been signed out." });
    } catch {
      acctSay($("#pwMsg"), "Couldn't save. Try again.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // ---- Sessions (live, 2026-11-12 安全修复 P1-3 / P2-7) ----
  loadSessions();
  $("#sessionList").addEventListener("click", async (e) => {
    const btn = e.target.closest(".session-revoke");
    if (!btn) return;
    const row = btn.closest(".session-row");
    const id = row && row.dataset.sessionId;
    if (!id) return;
    const okConfirm = window.showConfirm
      ? await showConfirm({ title: "Revoke this session?", body: "That device will be signed out immediately." })
      : true;
    if (!okConfirm) return;
    btn.disabled = true;
    try {
      const { ok, data } = await api(`/api/auth/sessions/${encodeURIComponent(id)}/revoke`, { method: "POST" });
      if (!ok) return acctSay($("#sessionMsg"), "Couldn't revoke that session. Try again.", "error");
      if (data && data.revoked_current) { location.href = "sign-in.html"; return; }
      acctSay($("#sessionMsg"), "Session revoked.", "ok");
      loadSessions();
    } catch {
      acctSay($("#sessionMsg"), "Couldn't revoke that session. Try again.", "error");
    } finally {
      btn.disabled = false;
    }
  });
  $("#logoutAllBtn").addEventListener("click", async () => {
    const okConfirm = window.showConfirm
      ? await showConfirm({ title: "Sign out all devices?", body: "Every device — including this one — will have to sign in again." })
      : true;
    if (!okConfirm) return;
    try {
      const { ok } = await api("/api/auth/logout-all", { method: "POST" });
      if (!ok) return acctSay($("#sessionMsg"), "Couldn't sign out all devices. Try again.", "error");
      location.href = "sign-in.html";
    } catch {
      acctSay($("#sessionMsg"), "Couldn't sign out all devices. Try again.", "error");
    }
  });
}

/* ---------- Settings > Sessions (live, 2026-11-12 安全修复 P1-3 / P2-7) ---------- */
function shortUA(ua) {
  if (!ua) return "Unknown device";
  // 只显示 UA 的前两段（如 "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"），太长截断。
  const m = ua.match(/^([^)]+\))/);
  return (m ? m[1] : ua).slice(0, 80);
}

async function loadSessions() {
  const list = $("#sessionList");
  if (!list) return;
  try {
    const { ok, data } = await api("/api/auth/sessions");
    if (!ok || !data || !Array.isArray(data.sessions)) {
      list.innerHTML = `<p class="muted">Couldn't load sessions.</p>`;
      return;
    }
    if (!data.sessions.length) {
      list.innerHTML = `<p class="muted">No active sessions.</p>`;
      return;
    }
    list.innerHTML = data.sessions.map((s) => `
      <div class="session-row" data-session-id="${escapeHtml(s.id)}" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid #eee6d8;">
        <div style="flex:1;min-width:0;">
          <div style="font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(shortUA(s.user_agent))}${s.is_current ? ' <span class="tag" style="margin-left:4px;">This device</span>' : ""}</div>
          <div class="muted" style="font-size:12px;">${escapeHtml(s.ip || "unknown IP")} · last seen ${escapeHtml(new Date(s.last_seen_at).toLocaleString())}</div>
        </div>
        <button class="btn btn-ghost session-revoke" type="button" style="flex:none;">Revoke</button>
      </div>`).join("");
  } catch {
    list.innerHTML = `<p class="muted">Couldn't load sessions.</p>`;
  }
}

/* ---------- live data ---------- */
let characters = [];
let catalog = null;   // { styles, style_backups, pose_groups, outfit_slots, outfit_defaults }
let balance = null;   // number once loaded
let jobs = [];
let outputs = [];
let catalogError = false;

async function loadCharacters() {
  const { ok, data } = await api("/api/characters");
  characters = ok && data && Array.isArray(data.characters) ? data.characters : [];
  // No auto-pick: the character stays unpicked until the user taps one.
  if (!characters.find((c) => c.id === state.characterId)) {
    state.characterId = null;
  }
}
const selectedCharacter = () => characters.find((c) => c.id === state.characterId) || null;

async function loadCatalog() {
  const { ok, data } = await api("/api/catalog");
  if (ok && data && Array.isArray(data.styles)) {
    catalog = data;
    // No auto-pick: style and pose stay unpicked until the user (or a remix)
    // chooses. Only sync the tab/memory when a style is already picked.
    if (findStyle(state.styleId)) { state.styleTab = styleTabOf(findStyle(state.styleId)); state.styleByTab[state.styleTab] = state.styleId; }
  } else {
    catalogError = true;
  }
}

async function loadBalance() {
  const { ok, data } = await api("/api/billing/balance");
  if (ok && data && typeof data.balance === "number") balance = data.balance;
}

async function loadJobsOutputs() {
  const [jr, or] = await Promise.all([api("/api/jobs"), api("/api/outputs")]);
  if (jr.ok && jr.data && Array.isArray(jr.data.jobs)) jobs = jr.data.jobs;
  if (or.ok && or.data && Array.isArray(or.data.outputs)) outputs = or.data.outputs;
}

/* ---------- Credits & Plan (live, Phase 3) ---------- */
const LEDGER_LABELS = {
  points_pack: "Point pack purchase",
  subscription: "Subscription — monthly points",
  subscription_expire: "Subscription points expired",
  refund: "Refund",
  create_character: "Create character",
  generate: "Generate",
  starter_pack: "Starter pack",
  reroll: "Re-roll top-up",
  hd: "HD generation",
};
const ledgerLabel = (reason) => LEDGER_LABELS[reason] || reason;

function renderLedger(ledger) {
  const body = $("#ledgerBody");
  if (!body) return;
  if (!ledger.length) {
    body.innerHTML = `<tr><td colspan="4" class="muted">No credit activity yet.</td></tr>`;
    return;
  }
  body.innerHTML = ledger.map((row) => {
    const date = new Date(row.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const delta = row.delta > 0 ? `+${row.delta}` : `${row.delta}`;
    return `<tr><td>${escapeHtml(date)}</td><td>${escapeHtml(ledgerLabel(row.reason))}</td><td class="${row.delta > 0 ? "plus" : "minus"}">${escapeHtml(delta)}</td><td>${row.balance_after}</td></tr>`;
  }).join("");
}

function renderSubscription(sub) {
  const el = $("#subStatus");
  const portalBtn = $("#portalBtn");
  const planName = document.querySelector(".plan-name");
  if (!el) return;
  if (!sub) {
    el.textContent = "No active subscription — you're on the free plan. Buy a point pack or subscribe below; packs never expire.";
    if (portalBtn) portalBtn.hidden = true;
    if (planName) planName.textContent = "Free plan";
    return;
  }
  const end = sub.current_period_end ? new Date(sub.current_period_end).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";
  const statusText = {
    active: `Active — ${sub.product_name}, ${sub.points} points per month. Current period ends ${end}.`,
    scheduled_cancel: `Ending — ${sub.product_name} stays active until ${end}, then stops renewing.`,
    canceled: `${sub.product_name} was canceled.`,
    past_due: `${sub.product_name} — last payment failed. Update your card in the customer portal.`,
    unpaid: `${sub.product_name} — unpaid. Update your card in the customer portal.`,
    expired: `${sub.product_name} expired on ${end}.`,
    paused: `${sub.product_name} is paused.`,
  }[sub.status] || `${sub.product_name} — ${sub.status}.`;
  el.textContent = statusText;
  if (portalBtn) portalBtn.hidden = false;
  if (planName) planName.textContent = sub.status === "active" || sub.status === "scheduled_cancel" ? sub.product_name : "Free plan";
}

async function loadCredits() {
  const [bal, sub] = await Promise.all([api("/api/billing/balance"), api("/api/billing/subscription")]);
  if (bal.ok && bal.data) {
    if (typeof bal.data.balance === "number") balance = bal.data.balance;
    renderLedger(bal.data.ledger || []);
  }
  renderSubscription(sub.ok && sub.data ? sub.data.subscription : null);
  renderOverview();
  renderTray();
}

async function buyProduct(key, btn) {
  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Opening checkout…"; }
  try {
    const { ok, status, data } = await api("/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ product: key }),
    });
    if (!ok || !data || !data.checkout_url) {
      if (status === 409 && data && data.error === "already_subscribed") {
        await showAlert({ title: "Already subscribed", message: "You already have an active subscription. To switch plans, cancel the current one first (Manage subscription), then subscribe to the new plan." });
      } else {
        await showAlert({ message: "Couldn't open checkout — please try again." });
      }
      return;
    }
    location.href = data.checkout_url;
  } catch {
    await showAlert({ message: "Couldn't open checkout — please try again." });
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}

async function openBillingPortal(btn) {
  if (btn) btn.disabled = true;
  try {
    const { ok, status, data } = await api("/api/billing/portal", { method: "POST" });
    if (!ok || !data || !data.portal_url) {
      await showAlert({ message: status === 404 ? "You haven't made a payment yet, so there's no billing portal for your account." : "Couldn't open the billing portal — please try again." });
      return;
    }
    location.href = data.portal_url;
  } catch {
    await showAlert({ message: "Couldn't open the billing portal — please try again." });
  } finally {
    if (btn) btn.disabled = false;
  }
}

function bindBilling() {
  document.querySelectorAll("[data-buy]").forEach((b) => b.addEventListener("click", () => buyProduct(b.dataset.buy, b)));
  const portalBtn = $("#portalBtn");
  if (portalBtn) portalBtn.addEventListener("click", () => openBillingPortal(portalBtn));
}

/* ---------- catalog lookups ---------- */
const findStyle = (id) => (catalog && catalog.styles.find((s) => s.id === id)) || null;
const isPhotoStyle = (s) => !!(s && s.group === "FI");
const styleTabOf = (s) => (isPhotoStyle(s) ? "photo" : "anime");
// Central place to change the selected style: keeps the tab in sync and
// remembers the last pick per tab. render=false for load/remix, which render later.
function selectStyle(id, { render = true } = {}) {
  const s = findStyle(id);
  if (!s) return false;
  state.styleId = s.id;
  state.styleTab = styleTabOf(s);
  state.styleByTab[state.styleTab] = s.id;
  if (render) { renderStyles(); renderTray(); }
  return true;
}
function findPose(id) {
  if (!catalog || !id) return null;
  for (const [group, poses] of Object.entries(catalog.pose_groups || {})) {
    const p = poses.find((x) => x.id === id);
    if (p) return { pose: p, group };
  }
  return null;
}
const POSE_GROUP_LABELS = { standing: "Standing", sitting: "Sitting", daily: "Everyday", props: "With props", mood: "Mood" };
function outfitLabel(id) {
  if (id === "own-clothes") return "Keep my clothes";
  if (id === "style-decides") return "Let the style decide";
  const slot = (catalog && catalog.outfit_slots || []).find((o) => o.id === id);
  if (slot) return slot.name_en || id;
  const parts = String(id).split("-");
  return parts.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
const typeClass = (t) => (t === "detailed" ? "t-detail" : t === "line" ? "t-line" : "t-flat");
const POINTS = { standard: 2, extraStage: 2, hd: 8 }; // MVP plan §5 / packages/shared/points.js

const state = {
  characterId: null,
  styleId: null,
  styleTab: "anime", // "anime" = hand-drawn FA–FH, "photo" = realistic FI
  styleByTab: { anime: null, photo: null }, // last pick per tab, so switching never loses a choice
  expressionId: undefined, // undefined = not picked yet; null = explicitly Neutral; id = picked expression
  sceneId: undefined, // undefined = not picked yet; null = explicitly Plain white; id = picked scene
  sceneUploadId: null, // user-uploaded scene (free; mutually exclusive with sceneId)
  sceneUpload: null, // { id, previewUrl, width, height } of the uploaded scene photo
  poseId: null,
  outfitId: null, // nothing picked until the user taps a chip
  framing: null, // UI value; sent to the API as "upper"
  ratio: null, // sent to the API as-is (APIMart size)
  tier: null,
};
const selectedStyle = () => findStyle(state.styleId);
const selectedExpression = () => (catalog && catalog.expressions ? catalog.expressions.find((e) => e.id === state.expressionId) || null : null);
const selectedScene = () => (catalog && catalog.scenes ? catalog.scenes.find((s) => s.id === state.sceneId) || null : null);
const selectedPose = () => { const f = findPose(state.poseId); return f ? f.pose : null; };

/* ---------- time ---------- */
function timeAgo(ts) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = new Date(ts);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/* ---------- view switching ---------- */
const TITLES = { overview: "Overview", create: "Create", characters: "My Characters", gallery: "My Gallery", credits: "Credits & Plan", settings: "Settings" };
let currentView = "overview";
function goto(view) {
  currentView = view;
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === view));
  window.scrollTo({ top: 0 });
  const tray = $("#recipeTray");
  if (tray) tray.hidden = (view !== "create");
  if (view === "overview") {
    renderOverview();
    // Don't just re-render stale state: fetch fresh jobs/outputs on arrival.
    loadJobsOutputs().then(() => { renderOverview(); renderTray(); });
  }
  if (view === "credits") loadCredits();
}
document.querySelectorAll(".nav-item").forEach((n) => n.addEventListener("click", () => goto(n.dataset.view)));
document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => goto(b.dataset.goto)));

/* ---------- characters (live, Phase 2 2a) ---------- */
async function uploadPhoto(charId, slot, file, quiet = false) {
  const form = new FormData();
  form.append("slot", slot);
  form.append("file", file);
  const { ok, data } = await api(`/api/characters/${charId}/photos`, { method: "POST", body: form });
  if (ok) return true;
  if (!quiet) {
    await showAlert({ message: data && data.error === "bad_file"
      ? "That photo didn't work — use a JPG, PNG or WebP under 10 MB."
      : "Upload failed — please try again." });
  }
  return false;
}

function renderCharacters() {
  $("#charChips").innerHTML =
    characters.map((c) => `<button class="chip char-chip ${state.characterId === c.id ? "active" : ""}" data-char="${c.id}" data-zoom-src="${c.front_url ? escapeHtml(API_BASE + c.front_url) : ""}" data-zoom-title="${escapeHtml(c.name)}" data-zoom-sub="Character · front photo">${c.front_url ? `<img class="pose-thumb char-thumb" src="${escapeHtml(API_BASE + c.front_url)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.remove()">` : ""}${escapeHtml(c.name)}</button>`).join("") +
    `<button class="chip dashed" data-goto="characters">+ New character · 10 credits</button>`;
  document.querySelectorAll("#charChips [data-char]").forEach((b) =>
    b.addEventListener("click", (e) => tileClick(e, b, () => { state.characterId = b.dataset.char; renderCharacters(); renderTray(); }, "Select this character")));
  document.querySelectorAll('#charChips [data-goto]').forEach((b) => b.addEventListener("click", () => goto(b.dataset.goto)));

  $("#charGrid").innerHTML = characters.length ? characters.map((c) => `
    <div class="char-card">
      <div class="thumb t-detail">${c.front_url ? `<img src="${escapeHtml(API_BASE + c.front_url)}" alt="" loading="lazy" onerror="this.remove()">` : escapeHtml((c.name || "?")[0])}</div>
      <div>
        <b>${escapeHtml(c.name)}</b>
        <div class="slot-status">
          Front face <span class="${c.slots.front ? "ok" : ""}">${c.slots.front ? "✓" : "—"}</span> ·
          Side <span class="${c.slots.side ? "ok" : ""}">${c.slots.side ? "✓" : "—"}</span> ·
          Full body <span class="${c.slots.full ? "ok" : ""}">${c.slots.full ? "✓" : "missing"}</span>
        </div>
        <div class="slot-status">${c.anchor_ready ? "Identity anchor ready" : "Anchor not built yet"}</div>
      </div>
      <div class="ops">
        ${["front", "side", "full"].filter((s) => !c.slots[s]).map((s) =>
          `<label class="btn btn-ghost">Upload ${s}<input type="file" accept="image/jpeg,image/png,image/webp" hidden data-char="${c.id}" data-slot="${s}"></label>`).join("")}
        <button class="btn btn-danger" data-del="${c.id}">Delete</button>
      </div>
    </div>`).join("") : `<p class="muted">No characters yet — create your first one below (10 credits).</p>`;

  // per-slot uploads on existing cards
  document.querySelectorAll("#charGrid input[type=file][data-char]").forEach((input) =>
    input.addEventListener("change", async () => {
      if (!input.files[0]) return;
      if (await uploadPhoto(input.dataset.char, input.dataset.slot, input.files[0])) {
        await loadCharacters(); renderCharacters(); renderTray();
      }
      input.value = "";
    }));
  // delete buttons
  document.querySelectorAll("#charGrid [data-del]").forEach((b) =>
    b.addEventListener("click", async () => {
      const c = characters.find((x) => x.id === b.dataset.del);
      if (!c || !(await showConfirm({ title: "Delete character?", message: `Delete character "${c.name}" and all its photos? This can't be undone.`, confirmLabel: "Delete", danger: true }))) return;
      try {
        const { ok } = await api(`/api/characters/${c.id}`, { method: "DELETE" });
        if (ok) { await loadCharacters(); renderCharacters(); renderTray(); }
        else await showAlert({ message: "Couldn't delete that character — please try again." });
      } catch {
        await showAlert({ message: "Couldn't delete that character — please try again." });
      }
    }));
}

/* ---------- new character form ---------- */
const stagedPhotos = { front: null, side: null, full: null };
const previewUrls = { front: null, side: null, full: null };

// One visual state per slot: empty (model example) / loading (spinner) /
// preview (chosen photo) / uploading (spinner) / uploaded (photo + check).
function setSlotVisual(slot, state, fileName) {
  const label = document.querySelector(`#view-characters .slot[data-slot="${slot}"]`);
  if (!label) return;
  const example = label.querySelector(".slot-example");
  const preview = label.querySelector(".slot-preview");
  const spinner = label.querySelector(".slot-spinner");
  const sub = label.querySelector(".slot-sub");
  if (state === "loading" || state === "uploading") {
    example.hidden = true; preview.hidden = true; spinner.hidden = false;
    sub.textContent = state === "loading" ? "Loading preview…" : "Uploading…";
  } else if (state === "preview" || state === "uploaded") {
    spinner.hidden = true; example.hidden = true; preview.hidden = false;
    label.classList.add("filled");
    sub.textContent = state === "preview" ? `✓ ${fileName} · 点击更换` : `✓ ${fileName} · 已上传`;
  } else {
    spinner.hidden = true; preview.hidden = true; example.hidden = false;
    label.classList.remove("filled");
    sub.textContent = sub.dataset.orig;
    if (previewUrls[slot]) { URL.revokeObjectURL(previewUrls[slot]); previewUrls[slot] = null; }
    preview.removeAttribute("src");
  }
}

function bindNewCharacterForm() {
  document.querySelectorAll("#view-characters .slot[data-slot]").forEach((label) => {
    const slot = label.dataset.slot;
    const input = label.querySelector("input[type=file]");
    const sub = label.querySelector(".slot-sub");
    sub.dataset.orig = sub.textContent;
    input.addEventListener("change", () => {
      const file = input.files[0] || null;
      stagedPhotos[slot] = file;
      if (!file) { setSlotVisual(slot, "empty"); return; }
      if (previewUrls[slot]) URL.revokeObjectURL(previewUrls[slot]);
      const url = URL.createObjectURL(file);
      previewUrls[slot] = url;
      const preview = label.querySelector(".slot-preview");
      preview.onload = () => setSlotVisual(slot, "preview", file.name);
      preview.onerror = () => {
        stagedPhotos[slot] = null; input.value = "";
        setSlotVisual(slot, "empty");
        sub.textContent = "Couldn't read that file — try another photo.";
      };
      preview.src = url;
      setSlotVisual(slot, "loading");
    });
  });

  $("#createCharBtn").addEventListener("click", async () => {
    const msg = $("#charFormMsg");
    const name = $("#newCharName").value.trim();
    if (!name) { msg.textContent = "Give your character a name first."; return; }
    if (!$("#consentBox").checked) { msg.textContent = "Please tick the consent box — we need it to process facial photos."; return; }
    if (!stagedPhotos.front || !stagedPhotos.side) { msg.textContent = "Front face and side photos are required."; return; }
    const btn = $("#createCharBtn");
    btn.disabled = true; btn.textContent = "Creating…"; msg.textContent = "";
    const { ok, status, data } = await api("/api/characters", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!ok) {
      btn.disabled = false; btn.textContent = "Create character · 10 credits";
      msg.textContent = status === 402
        ? `Not enough credits — creating a character costs 10, you have ${data && data.balance != null ? data.balance : 0}.`
        : "Couldn't create the character — please try again.";
      return;
    }
    const charId = data.character.id;
    const failed = [];
    for (const slot of ["front", "side", "full"]) {
      if (!stagedPhotos[slot]) continue;
      setSlotVisual(slot, "uploading");
      const okUp = await uploadPhoto(charId, slot, stagedPhotos[slot], true);
      if (okUp) setSlotVisual(slot, "uploaded", stagedPhotos[slot].name);
      else failed.push(slot);
    }
    // reset the form
    $("#newCharName").value = "";
    $("#consentBox").checked = false;
    for (const slot of ["front", "side", "full"]) {
      stagedPhotos[slot] = null;
      const label = document.querySelector(`#view-characters .slot[data-slot="${slot}"]`);
      if (label) label.querySelector("input[type=file]").value = "";
      setSlotVisual(slot, "empty");
    }
    await loadCharacters();
    state.characterId = charId;
    renderCharacters(); renderTray();
    msg.textContent = failed.length
      ? `Character "${name}" created, but the ${failed.join(" + ")} photo(s) didn't upload — add them from the character card below.`
      : `Character "${name}" created.`;
    btn.disabled = false; btn.textContent = "Create character · 10 credits";
  });
}

/* ---------- styles / poses / outfits (live catalog, Phase 2 2c) ---------- */
/* Style picker is split into Anime (hand-drawn FA–FH) / Realistic (photo FI)
   tabs (2026-11-11). Each tab remembers its last pick; the hint line switches
   with the tab. Tab clicks are delegated (one listener, set up once below) —
   renderStyles only refreshes counts, active state, hint and the grid. */

/* ---------- picker thumbnails: one loading shimmer + zoom lightbox ----------
   (2026-11-12) Tiles are <div role="button">, not <button>. There is NO
   zoom button: the whole image area is the magnifier — hovering an .art
   with an image (or a pose thumb) shows a zoom-in cursor, and clicking
   anywhere on the image opens #imageLightbox; clicking the bottom strip
   (.s-meta / chip label) selects the tile instead. No on-image
   magnifier icon at all (2026-11-12, Perez: only the cursor) — the
   zoom-in cursor alone signals the image is clickable. Tiles without
   an image (Plain white, Neutral, empty upload) have nothing to enlarge,
   so a click on them selects / opens the upload as before. Keyboard
   Enter/Space on a focused tile still selects (tileKeys).
   Selection affordances (2026-11-12): the bottom strip (.s-meta) starts
   with a .sel-dot circle (coral-filled + white tick when active), an
   active tile also shows a coral .sel-badge tick over the image, pose
   chips render a leading tick when active, and the lightbox has a
   Select button wired to the same select() the tile click uses.
   Loading: every
   picker img uses the same shimmer (.art.has-img / .pose-thumb) + fade-in
   (img.loaded via inline onload, plus markCachedImgs for cached images). */
// The select callback the lightbox Select button should run (set by
// openLightbox, cleared on close); null when the lightbox has nothing
// selectable (e.g. the scene-upload tile, whose click opens the picker).
let lightboxOnSelect = null;
function tileClick(e, tile, select, selectLabel) {
  // Split one tile click by where it landed: image area -> zoom, else select.
  const art = e.target && e.target.closest ? e.target.closest(".art.has-img, .pose-thumb") : null;
  if (art && tile.dataset.zoomSrc) {
    // Pass the same select() the bottom strip runs, so the lightbox
    // Select button selects exactly what the tile would. No label means
    // no real select (upload tile) -> the button stays hidden.
    openLightbox({ src: tile.dataset.zoomSrc, title: tile.dataset.zoomTitle || "", sub: tile.dataset.zoomSub || "", onSelect: selectLabel ? select : null, selectLabel });
    return;
  }
  select();
}
function markCachedImgs(root) {
  // Images already in the browser cache may fire load before JS runs;
  // the inline onload covers the rest.
  (root || document).querySelectorAll("img").forEach((img) => {
    if (img.complete && img.naturalWidth > 0) img.classList.add("loaded");
  });
}
function tileKeys(el, fn) {
  // Div tiles need Enter/Space to act like a button.
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); }
  });
}
// The output the lightbox is currently showing (My Gallery detail view);
// null for picker-tile previews. Cleared on close, like lightboxOnSelect.
let lightboxOutput = null;
function outputShareOpts(o) {
  const published = !!o.published_at;
  return {
    title: o.style_name || "DrawVox",
    text: `${o.style_name || "DrawVox"} — made with DrawVox`,
    deepLink: published ? `${location.origin}/gallery.html?img=${encodeURIComponent(o.id)}` : null,
    photoUrl: DVShare.photoUrl(o.file_url),
    fileUrl: o.file_url,
    filenameBase: `drawvox-${o.id}`,
    unpublished: !published,
  };
}
function openOutputLightbox(o) {
  openLightbox({
    src: API_BASE + o.file_url,
    title: o.style_name || o.style_id,
    sub: `${timeAgo(o.created_at)}${o.published_at ? " · Shared in the community gallery ✓" : " · Not published yet"}`,
    output: o,
  });
}
function openLightbox({ src, title, sub, onSelect, selectLabel, output }) {
  const box = $("#imageLightbox");
  const img = $("#lightboxImg");
  const art = box && box.querySelector(".lb-art");
  if (!box || !img || !art || !src) return;
  $("#lightboxTitle").textContent = title || "";
  $("#lightboxSub").textContent = sub || "";
  lightboxOnSelect = (typeof onSelect === "function") ? onSelect : null;
  lightboxOutput = output || null;
  const selBtn = $("#lightboxSelect");
  if (selBtn) {
    selBtn.hidden = !lightboxOnSelect;
    if (lightboxOnSelect) selBtn.textContent = selectLabel || "Select";
  }
  const actions = $("#lightboxActions");
  if (actions) actions.hidden = !lightboxOutput;
  // Same <img> serves picker previews and My Gallery outputs: only keep
  // the image menu for outputs, or a picker preview would offer the
  // previous output's links.
  if (lightboxOutput) DVShare.bindImageMenu(img, outputShareOpts(lightboxOutput));
  else img._dvMenuOpts = null;
  art.classList.remove("loaded");
  img.classList.remove("loaded");
  img.onerror = () => {
    art.classList.add("loaded"); // stop the spinner; keep the caption
    $("#lightboxSub").textContent = (sub ? sub + " · " : "") + "Preview couldn't load";
  };
  img.onload = () => { img.classList.add("loaded"); art.classList.add("loaded"); };
  img.src = src;
  img.alt = title || "";
  if (img.complete && img.naturalWidth > 0) { img.classList.add("loaded"); art.classList.add("loaded"); }
  box.hidden = false;
  document.body.style.overflow = "hidden"; // lock scroll while open
  const closeBtn = box.querySelector(".lb-close");
  if (closeBtn) closeBtn.focus();
}
function closeLightbox() {
  const box = $("#imageLightbox");
  if (!box) return;
  box.hidden = true;
  document.body.style.overflow = "";
  lightboxOnSelect = null;
  lightboxOutput = null;
  const actions = $("#lightboxActions");
  if (actions) actions.hidden = true;
}
function bindLightbox() {
  const box = $("#imageLightbox");
  if (!box) return;
  box.querySelectorAll("[data-lb-close]").forEach((el) =>
    el.addEventListener("click", closeLightbox));
  const selBtn = box.querySelector("#lightboxSelect");
  if (selBtn) selBtn.addEventListener("click", () => {
    if (!lightboxOnSelect) return;
    const fn = lightboxOnSelect;
    lightboxOnSelect = null;
    closeLightbox();
    fn(); // same select() the tile's bottom strip runs
  });
  const shareBtn = box.querySelector("#lightboxShare");
  if (shareBtn) shareBtn.addEventListener("click", () => {
    if (lightboxOutput) DVShare.openShareMenu(shareBtn, outputShareOpts(lightboxOutput));
  });
  const dlBtn = box.querySelector("#lightboxDownload");
  if (dlBtn) dlBtn.addEventListener("click", async () => {
    if (!lightboxOutput) return;
    dlBtn.disabled = true;
    try { await DVShare.downloadImage(lightboxOutput.file_url, `drawvox-${lightboxOutput.id}`); }
    catch (err) { await showAlert({ message: DVShare.downloadErrorMessage(err) }); }
    dlBtn.disabled = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !box.hidden) closeLightbox();
  });
}

/* Short display names for the style tile bar (2026-11-12, Perez: no codes
   in the bar, at most 2 words that say what the style is). Display-only —
   the catalog, Summary, lightbox and gallery still use the full name +
   code. Fallback is the code, so a future style without an entry here
   never renders blank. */
const STYLE_SHORT_NAMES = {
  "FA-017": "Diary Cartoon", "FA-037": "Chic Editorial",
  "FB-002": "Nordic Whimsy", "FB-016": "Sketch Cartoon",
  "FB-038": "Crayon Storybook", "FB-046": "Watercolor Storybook",
  "FB-057": "Gothic Storybook", "FC-019": "Punk Ink",
  "FC-021": "Belle Époque", "FC-030": "Geometric Flat",
  "FD-001": "Asian Ink", "FD-011": "80s Pop",
  "FE-054": "Calendar Poster", "FE-057": "Opera Comic",
  "FF-010": "3D Animation", "FG-014": "Battle Manga",
  "FG-017": "Cel Anime", "FG-022": "Comic Pop",
  "FH-042": "Impasto Oil", "FH-043": "Risograph Print",
  "FI-005": "Sports Action", "FI-007": "70s Glamour",
  "FI-008": "Riviera Fashion", "FI-010": "Couture Editorial",
  "FI-011": "Slow Living", "FI-013": "Youth Flash",
  "FI-016": "Staged Portrait", "FI-017": "Studio Mono",
  "FI-019": "Bold Noir", "FI-020": "Humanist Portrait",
  "FI-021": "Everyday Documentary", "FI-023": "Rainy Street",
  "FI-024": "Poolside Glamour", "FI-025": "Grainy Noir",
  "FI-027": "Pastel Symmetry", "FI-028": "Neon Noir",
  "FI-029": "Sci-Fi Symmetry", "FI-032": "Everyday Snapshot",
};

function renderStyles() {
  if (!catalog) {
    $("#styleGrid").innerHTML = catalogError
      ? `<p class="muted">Couldn't load the style catalog — please refresh the page.</p>` : "";
    return;
  }
  const anime = catalog.styles.filter((s) => !isPhotoStyle(s));
  const photo = catalog.styles.filter(isPhotoStyle);
  const counts = { anime: anime.length, photo: photo.length };
  document.querySelectorAll("#styleTabs [data-count]").forEach((el) => {
    el.textContent = `(${counts[el.dataset.count] || 0})`;
  });
  document.querySelectorAll("#styleTabs .seg").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === state.styleTab));
  const hint = $("#styleHint");
  if (hint) hint.textContent = state.styleTab === "photo"
    ? "Realistic photo styles — shot like a camera, not drawn"
    : "Detailed = looks more like you · Flat = stronger style, less likeness";
  const visible = state.styleTab === "photo" ? photo : anime;
  $("#styleGrid").innerHTML = visible.map((s) => `
    <div class="style-tile ${state.styleId === s.id ? "active" : ""}" data-style="${s.id}" role="button" tabindex="0" aria-pressed="${state.styleId === s.id}" data-zoom-src="${escapeHtml(s.refImage || "")}" data-zoom-title="${escapeHtml(s.name_en)}" data-zoom-sub="${escapeHtml(s.id)} · ${escapeHtml(s.type)}${s.stage_count > 1 ? " · two-stage" : ""}">
      <div class="art ${typeClass(s.type)}${s.refImage ? " has-img" : ""}"><span class="art-id">${escapeHtml(s.id)}</span>${s.refImage
        ? `<img src="${escapeHtml(s.refImage)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.classList.remove('has-img');this.remove()"><span class="sel-badge" aria-hidden="true">✓</span><span class="art-tags"><span class="tag">${escapeHtml(s.type)}</span>${s.stage_count > 1 ? '<span class="tag stages">two-stage</span>' : ""}</span>`
        : ""}</div>
      <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">${escapeHtml(STYLE_SHORT_NAMES[s.id] || s.id)}</span>
      </div>
    </div>`).join("");
  document.querySelectorAll("[data-style]").forEach((b) => {
    b.addEventListener("click", (e) => tileClick(e, b, () => selectStyle(b.dataset.style), "Select this style"));
    tileKeys(b, () => selectStyle(b.dataset.style));
  });
  markCachedImgs($("#styleGrid"));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("#styleTabs .seg");
  if (!b || state.styleTab === b.dataset.tab) return;
  state.styleTab = b.dataset.tab;
  const remembered = state.styleByTab[state.styleTab];
  state.styleId = (remembered && findStyle(remembered)) ? remembered : null;
  renderStyles(); renderTray();
});

/* ---------- scenes (live catalog; thumbnails generated with the pipeline) ---------- */
/* Size rule (no-crop v1): the uploaded scene is a reference image — the model
   recomposes it into the output ratio, so no cropping is needed. We only guard
   extremes (wider than 3:1, short side < 256px) and warn when the upload's
   orientation differs from the output ratio. */
const SCENE_GROUP_LABELS = { daily: "Everyday", city: "City", travel: "Far away" };
const SCENE_EMOJI = { cafe: "☕", street: "🏙️", park: "🌳", "living-room": "🛋️", office: "🏢", rooftop: "🌇", library: "📚", "night-market": "🏮", beach: "🏖️", "mountain-cabin": "🏔️", "snowy-street": "❄️", "train-carriage": "🚆" };
const RATIO_ASPECTS = { "3:4": 3 / 4, "1:1": 1, "9:16": 9 / 16, "16:9": 16 / 9 };
function aspectLabel(w, h) {
  if (!w || !h) return "custom";
  const g = (a, b) => (b ? g(b, a % b) : a);
  const d = g(w, h);
  const a = w / d, b = h / d;
  if (a > 16 || b > 16) return `${(w / h).toFixed(2)}:1`;
  return `${a}:${b}`;
}
function closestRatio(aspect) {
  let best = "3:4", bestD = Infinity;
  for (const [id, a] of Object.entries(RATIO_ASPECTS)) {
    const d = Math.abs(Math.log(aspect / a));
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}
/* ---------- ratio picker (Grok-style popover, 2026-11-12) ----------
   The pill shows the current ratio; the popover (opens upward) shows a
   3x3-grid preview whose frame follows the hovered / selected ratio on
   the left and the 4 ratios as a list on the right. Only the 4 ratios
   the API accepts (3:4 / 1:1 / 9:16 / 16:9) — Grok's 2:3 / 3:2 are
   generation sizes, not API ratios, so they are deliberately not added.
   setRatio() is still the single entry point: the scene "Switch output"
   hint and the ?ratio= recipe link both call it. */
const RATIO_LABELS = { "3:4": "Portrait", "1:1": "Square", "9:16": "Tall", "16:9": "Wide" };
function ratioFrameSize(aspect) {
  const maxW = 168, maxH = 110;
  let w = maxW, h = w / aspect;
  if (h > maxH) { h = maxH; w = h * aspect; }
  return { w: Math.round(w), h: Math.round(h) };
}
function syncRatioUI(previewId) {
  const id = previewId || state.ratio;
  const pill = $("#ratioPill"), pillBox = $("#ratioPillBox"), pillText = $("#ratioPillText");
  if (pillText) {
    pillText.textContent = id ? `${id} · ${RATIO_LABELS[id] || id}` : "Choose ratio";
    pillText.classList.toggle("ratio-pill-placeholder", !id);
  }
  if (pillBox) {
    pillBox.style.aspectRatio = String(RATIO_ASPECTS[id] || 3 / 4);
    pillBox.classList.toggle("ratio-pill-empty", !id);
  }
  document.querySelectorAll("#ratioList .ratio-opt").forEach((x) =>
    x.setAttribute("aria-selected", String(!!state.ratio && x.dataset.val === state.ratio)));
  const frame = $("#ratioFrame"), popName = $("#ratioPopName");
  if (frame) {
    if (id) { const s = ratioFrameSize(RATIO_ASPECTS[id] || 3 / 4); frame.style.width = `${s.w}px`; frame.style.height = `${s.h}px`; frame.classList.remove("ratio-frame-empty"); }
    else { frame.style.width = "120px"; frame.style.height = "90px"; frame.classList.add("ratio-frame-empty"); }
  }
  if (popName) popName.textContent = id ? (RATIO_LABELS[id] || id) : "Pick a ratio";
}
function setRatio(id) {
  if (!RATIO_ASPECTS[id]) return;
  state.ratio = id;
  syncRatioUI();
  renderTray(); renderScenes();
}
function openRatioPop() {
  const pop = $("#ratioPop"), pill = $("#ratioPill");
  if (!pop || !pill) return;
  syncRatioUI();
  pop.hidden = false;
  pill.setAttribute("aria-expanded", "true");
}
function closeRatioPop(refocus) {
  const pop = $("#ratioPop"), pill = $("#ratioPill");
  if (!pop || !pill || pop.hidden) return;
  pop.hidden = true;
  pill.setAttribute("aria-expanded", "false");
  if (refocus) pill.focus();
}
function bindRatioPicker() {
  const picker = $("#ratioPicker"), pill = $("#ratioPill"), pop = $("#ratioPop"), list = $("#ratioList");
  if (!picker || !pill || !pop || !list) return;
  pill.addEventListener("click", (e) => { e.stopPropagation(); pop.hidden ? openRatioPop() : closeRatioPop(); });
  list.querySelectorAll(".ratio-opt").forEach((b) => {
    b.addEventListener("mouseenter", () => syncRatioUI(b.dataset.val)); // preview only, no select
    b.addEventListener("click", () => { setRatio(b.dataset.val); closeRatioPop(); });
    b.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const opts = [...list.querySelectorAll(".ratio-opt")];
      const i = opts.indexOf(b), n = opts[(i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length];
      if (n) n.focus();
    });
  });
  list.addEventListener("mouseleave", () => syncRatioUI()); // restore preview to the selected ratio
  document.addEventListener("click", (e) => { if (!picker.contains(e.target)) closeRatioPop(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeRatioPop(true); });
}
function renderScenes() {
  if (!catalog) { $("#sceneGroups").innerHTML = ""; return; }
  const scenes = catalog.scenes || [];
  const plainTile = `
    <div class="scene-tile plain ${state.sceneId === null && !state.sceneUploadId ? "active" : ""}" data-scene="" role="button" tabindex="0" aria-pressed="${state.sceneId === null && !state.sceneUploadId}">
      <div class="art"><span class="scene-emoji">⬜</span></div>
      <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">Plain white</span><span class="tag">sticker / avatar</span></div>
    </div>`;
  const uploadTile = state.sceneUpload ? `
    <div class="scene-tile upload active" data-scene-upload="1" role="button" tabindex="0" aria-pressed="true" data-zoom-src="${escapeHtml(state.sceneUpload.previewUrl)}" data-zoom-title="Your upload" data-zoom-sub="${escapeHtml(aspectLabel(state.sceneUpload.width, state.sceneUpload.height))} · custom">
      <div class="art has-img"><img src="${escapeHtml(state.sceneUpload.previewUrl)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.classList.remove('has-img');this.remove()"><span class="sel-badge" aria-hidden="true">✓</span></div>
      <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">Your upload</span><span class="tag">${escapeHtml(aspectLabel(state.sceneUpload.width, state.sceneUpload.height))} · custom</span></div>
    </div>` : `
    <div class="scene-tile upload" data-scene-upload="1" role="button" tabindex="0" aria-pressed="false">
      <div class="art"><span class="scene-emoji">➕</span></div>
      <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">Upload your own</span><span class="tag">jpg / png / webp</span></div>
    </div>`;
  let hint = "";
  if (state.sceneUpload && state.sceneUpload.width && state.sceneUpload.height) {
    const upAspect = state.sceneUpload.width / state.sceneUpload.height;
    const outAspect = RATIO_ASPECTS[state.ratio] || 3 / 4;
    const mismatch = (upAspect > 1) !== (outAspect > 1) || Math.abs(Math.log(upAspect / outAspect)) > 0.7;
    if (mismatch) {
      const upWord = upAspect > 1 ? "landscape" : upAspect < 1 ? "portrait" : "square";
      const outWord = outAspect > 1 ? "landscape" : outAspect < 1 ? "portrait" : "square";
      const closest = closestRatio(upAspect);
      hint = `<div class="scene-hint">Your scene photo is ${upWord} ${aspectLabel(state.sceneUpload.width, state.sceneUpload.height)}, but the output is ${outWord} ${state.ratio || "not picked yet"} — the model will recompose the scene to fill the frame.${closest !== state.ratio ? ` <button class="link-btn" data-switch-ratio="${closest}">Switch output to ${closest}</button>` : ""}</div>`;
    }
  }
  // One continuous 5-column flow: Plain white + Upload first, then all 12
  // places. Per-group rows held only 4 tiles, so the 5th slot stayed empty
  // in every row — merging the groups fills it (rows of 5, 5, 4).
  const sceneTiles = scenes.map((s) => `
        <div class="scene-tile ${state.sceneId === s.id ? "active" : ""}" data-scene="${escapeHtml(s.id)}" role="button" tabindex="0" aria-pressed="${state.sceneId === s.id}" data-zoom-src="scenes/${escapeHtml(s.id)}.jpg" data-zoom-title="${escapeHtml(s.name_en)}" data-zoom-sub="${escapeHtml(s.id)} · ${escapeHtml(s.name_cn)}">
          <div class="art has-img"><span class="scene-emoji">${SCENE_EMOJI[s.id] || "🖼️"}</span><img src="scenes/${escapeHtml(s.id)}.jpg" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.classList.remove('has-img');this.remove()"><span class="sel-badge" aria-hidden="true">✓</span></div>
          <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">${escapeHtml(s.name_en)}</span><span class="tag">${escapeHtml(s.name_cn)}</span></div>
        </div>`).join("");
  $("#sceneGroups").innerHTML = `
    <div class="scene-group">
      <div class="scene-grid">${plainTile}${uploadTile}${sceneTiles}</div>
    </div>${hint}`;
  const selectScene = (b) => { state.sceneId = b.dataset.scene || null; state.sceneUploadId = null; state.sceneUpload = null; renderScenes(); renderTray(); };
  const openUpload = () => { const i = $("#sceneUploadInput"); if (i) i.click(); };
  document.querySelectorAll("[data-scene]").forEach((b) => {
    b.addEventListener("click", (e) => tileClick(e, b, () => selectScene(b), "Select this scene"));
    tileKeys(b, () => selectScene(b));
  });
  document.querySelectorAll("[data-scene-upload]").forEach((b) => {
    b.addEventListener("click", (e) => tileClick(e, b, openUpload));
    tileKeys(b, openUpload);
  });
  markCachedImgs($("#sceneGroups"));
  document.querySelectorAll("[data-switch-ratio]").forEach((b) =>
    b.addEventListener("click", () => setRatio(b.dataset.switchRatio)));
}

/* ---------- scene upload (POST /api/scenes; dimensions decoded in the browser) ---------- */
function bindSceneUpload() {
  const input = $("#sceneUploadInput");
  if (!input) return;
  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    const msg = $("#sceneUploadMsg");
    const setMsg = (t) => { if (msg) msg.textContent = t || ""; };
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return setMsg("That file type isn't supported — use a JPG, PNG or WebP photo.");
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) return setMsg("That photo is too big — 10 MB max.");
    setMsg("Reading photo…");
    let dims;
    try {
      dims = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve({ width: img.naturalWidth, height: img.naturalHeight }); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
        img.src = url;
      });
    } catch { return setMsg("Couldn't read that photo — try another file."); }
    const longSide = Math.max(dims.width, dims.height), shortSide = Math.min(dims.width, dims.height);
    if (longSide / shortSide > 3) return setMsg("That photo is too wide or tall — scenes can't be wider than 3:1.");
    if (shortSide < 256) return setMsg("That photo is too small — use one at least 256px on the short side.");
    setMsg("Uploading scene…");
    const form = new FormData();
    form.append("file", file);
    form.append("width", String(dims.width));
    form.append("height", String(dims.height));
    const { ok, status, data } = await api("/api/scenes", { method: "POST", body: form });
    if (!ok) {
      setMsg(status === 400 && data && data.error === "bad_scene_ratio" ? "That photo is too wide or tall — scenes can't be wider than 3:1."
        : status === 400 && data && data.error === "bad_scene_size" ? "That photo is too small — use one at least 256px on the short side."
        : status === 402 && data && data.error === "scene_limit" ? "You've reached the 20-scene limit. Scenes unused for 30 days are removed automatically."
        : status === 402 && data && data.error === "scene_storage_limit" ? "Your scenes total over 500MB. Scenes unused for 30 days are removed automatically."
        : "Couldn't upload that scene — please try again.");
      return;
    }
    state.sceneUploadId = data.scene_upload.id;
    state.sceneUpload = { id: data.scene_upload.id, previewUrl: API_BASE + data.scene_upload.preview_url, width: data.scene_upload.width, height: data.scene_upload.height };
    state.sceneId = null;
    setMsg("");
    renderScenes(); renderTray();
  });
}

/* ---------- expressions (live catalog; thumbnails generated with the pipeline) ---------- */
/* Reuses the scene tile classes (scene-groups / scene-grid / scene-tile) — same look. */
const EXPR_EMOJI = { happy: "😊", laughing: "😂", sad: "😢", angry: "😡", surprised: "😲", shy: "😳", thinking: "🤔", wink: "😉", determined: "😤" };
function renderExpressions() {
  if (!catalog) { $("#exprGroups").innerHTML = ""; return; }
  const exprs = catalog.expressions || [];
  const neutralTile = `
    <div class="scene-tile plain ${state.expressionId === null ? "active" : ""}" data-expression="" role="button" tabindex="0" aria-pressed="${state.expressionId === null}">
      <div class="art"><span class="scene-emoji">🙂</span></div>
      <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">Neutral</span><span class="tag">as in photo</span></div>
    </div>`;
  $("#exprGroups").innerHTML = `
    <div class="scene-group"><div class="g-name">Face</div>
      <div class="scene-grid expr-grid">${neutralTile}${exprs.map((e) => `
        <div class="scene-tile ${state.expressionId === e.id ? "active" : ""}" data-expression="${escapeHtml(e.id)}" role="button" tabindex="0" aria-pressed="${state.expressionId === e.id}" data-zoom-src="expressions/${escapeHtml(e.id)}.jpg" data-zoom-title="${escapeHtml(e.name_en)}" data-zoom-sub="${escapeHtml(e.id)} · ${escapeHtml(e.name_cn)}">
          <div class="art has-img face-crop"><span class="scene-emoji">${EXPR_EMOJI[e.id] || "🙂"}</span><img src="expressions/${escapeHtml(e.id)}.jpg" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.classList.remove('has-img');this.remove()"><span class="sel-badge" aria-hidden="true">✓</span></div>
          <div class="s-meta"><span class="sel-dot" aria-hidden="true"></span><span class="s-name">${escapeHtml(e.name_en)}</span><span class="tag">${escapeHtml(e.name_cn)}</span></div>
        </div>`).join("")}</div>
    </div>`;
  const selectExpression = (b) => { state.expressionId = b.dataset.expression || null; renderExpressions(); renderTray(); };
  document.querySelectorAll("[data-expression]").forEach((b) => {
    b.addEventListener("click", (e) => tileClick(e, b, () => selectExpression(b), "Select this expression"));
    tileKeys(b, () => selectExpression(b));
  });
  markCachedImgs($("#exprGroups"));
}

function renderPoses() {
  if (!catalog) { $("#poseGroups").innerHTML = ""; return; }
  $("#poseGroups").innerHTML = Object.entries(catalog.pose_groups || {}).map(([group, poses]) => `
    <div class="pose-group"><div class="g-name">${escapeHtml(POSE_GROUP_LABELS[group] || group)}</div>
      <div class="chip-row">${poses.map((p) => `<div class="chip pose-chip ${state.poseId === p.id ? "active" : ""}" data-pose="${p.id}" title="${escapeHtml(p.desc_en || "")}" role="button" tabindex="0" aria-pressed="${state.poseId === p.id}" data-zoom-src="${escapeHtml(p.image || "")}" data-zoom-title="${escapeHtml(p.name_en)}" data-zoom-sub="${escapeHtml(p.id)}${p.desc_en ? " · " + escapeHtml(p.desc_en) : ""}">${p.image
        ? `<img class="pose-thumb" src="${escapeHtml(p.image)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.remove()">`
        : ""}<span>${state.poseId === p.id ? "✓ " : ""}${escapeHtml(p.name_en)}</span></div>`).join("")}</div>
    </div>`).join("");
  const selectPose = (b) => { state.poseId = b.dataset.pose; renderPoses(); syncFramingForPose(); };
  document.querySelectorAll("[data-pose]").forEach((b) => {
    b.addEventListener("click", (e) => tileClick(e, b, () => selectPose(b), "Select this pose"));
    tileKeys(b, () => selectPose(b));
  });
  markCachedImgs($("#poseGroups"));
}

function renderOutfits() {
  if (!catalog) { $("#outfitChips").innerHTML = ""; $("#outfitGrid").innerHTML = ""; return; }
  const all = [...(catalog.outfit_defaults || [])];
  $("#outfitChips").innerHTML = all.map((o) =>
    `<button class="chip ${state.outfitId === o.id ? "active" : ""}" data-outfit="${o.id}">${escapeHtml(o.name_en || outfitLabel(o.id))}</button>`).join("");
  // 24 sourced outfits (Shisei CC0 mannequin shots, 2026-11-19), shown as
  // reference-library cards (2026-11-19, Perez: copy the reference
  // site's card presentation, not the garments): code pill top-left,
  // group pill top-right, "+ Add to recipe" on the image, title + source +
  // English prompt line under it. Picture still zooms, body still selects.
  const GROUP_SHORT = { "Chinese historical": "Chinese", "World ethnic": "Ethnic", "Modern daily": "Daily", "Formal": "Formal", "Sports & outdoor": "Sports", "Work & uniform": "Uniform", "Western historical": "Vintage", "Fantasy": "Fantasy", "Festive": "Festive", "Loungewear": "Loungewear" };
  $("#outfitGrid").innerHTML = (catalog.outfit_slots || []).map((o) => {
    const added = state.outfitId === o.id;
    return `
    <div class="scene-tile outfit-card ${added ? "active" : ""}" data-outfit="${escapeHtml(o.id)}" role="button" tabindex="0" aria-pressed="${added}" data-zoom-src="${escapeHtml(o.image || "")}" data-zoom-title="${escapeHtml(o.name_en || "")}" data-zoom-sub="${escapeHtml(o.id)} · ${escapeHtml(GROUP_SHORT[o.group] || o.group || "")}">
      <div class="art has-img"><img src="${escapeHtml(o.image || "")}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.classList.remove('has-img');this.remove()"><span class="o-code" aria-hidden="true">${escapeHtml(o.id)}</span><span class="o-group" aria-hidden="true">${escapeHtml(GROUP_SHORT[o.group] || o.group || "")}</span><button class="o-add ${added ? "added" : ""}" type="button">${added ? "✓ Added" : "+ Add to recipe"}</button></div>
      <div class="o-body"><div class="o-title">${escapeHtml(o.name_en || "")}</div><div class="o-sub">Shisei · Real clothing</div><div class="o-prompt">${escapeHtml(o.keep_en || "")}</div></div>
    </div>`;
  }).join("");
  const selectOutfit = (b) => { state.outfitId = b.dataset.outfit; renderOutfits(); renderTray(); };
  document.querySelectorAll("[data-outfit]").forEach((b) => {
    if (b.classList.contains("scene-tile")) {
      b.addEventListener("click", (e) => tileClick(e, b, () => selectOutfit(b), "Select this outfit"));
      tileKeys(b, () => selectOutfit(b));
      // The add button sits inside .art (which zooms on click), so it
      // stops the click here and selects instead.
      const addBtn = b.querySelector(".o-add");
      if (addBtn) addBtn.addEventListener("click", (e) => { e.stopPropagation(); selectOutfit(b); });
    } else {
      b.addEventListener("click", () => selectOutfit(b));
    }
  });
  markCachedImgs($("#outfitGrid"));
}

/* ---------- framing / tier segmented ---------- */
function bindSegmented(id, key) {
  document.querySelectorAll(`#${id} .seg`).forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll(`#${id} .seg`).forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state[key] = b.dataset.val;
      renderTray();
    }));
}

// Pose × framing (2026-11-13, Perez: a pose defaults to full body, and
// the options must show it): a pose reference is a full-body mannequin,
// and the prompt would contradict itself (upper-body portrait + "copy
// the full-body framing") if Bust were allowed with a pose. So while a
// pose is picked, framing is forced to Full body and the Bust pill is
// disabled with a note; clearing the pose re-enables Bust (framing stays
// Full until the user switches it back).
function syncFramingForPose() {
  const bustBtn = document.querySelector('#framingSeg .seg[data-val="bust"]');
  const fullBtn = document.querySelector('#framingSeg .seg[data-val="full"]');
  const hint = $("#framingPoseHint");
  if (state.poseId) {
    state.framing = "full";
    if (bustBtn) { bustBtn.disabled = true; bustBtn.classList.remove("active"); }
    if (fullBtn) fullBtn.classList.add("active");
    if (hint) hint.hidden = false;
  } else {
    if (bustBtn) bustBtn.disabled = false;
    if (hint) hint.hidden = true;
  }
  renderTray();
}

/* ---------- summary + points ---------- */
function cost() {
  const style = selectedStyle();
  if (state.tier === "hd") return { total: POINTS.hd, note: "HD · 2K · sunburst quality · 1 generation call" };
  const stages = style ? style.stage_count : 1;
  const total = POINTS.standard + (stages > 1 ? POINTS.extraStage : 0);
  return { total, note: stages > 1 ? "Two-stage style · 1K · 2 generation calls" : "One-stage style · 1K · 1 generation call" };
}
let lastTraySig = "";
function pickedCount() {
  let n = 0;
  if (state.characterId) n++;
  if (state.styleId) n++;
  if (state.expressionId !== undefined) n++;
  if (state.sceneId !== undefined || state.sceneUpload) n++;
  if (state.poseId) n++;
  if (state.outfitId) n++;
  return n;
}
function generateLabel() {
  const n = pickedCount();
  return n > 0 ? `Generate (${n})` : "Generate";
}
/* Slot icons for the empty tray placeholders (2026-11-21, Perez: reference
   the other site's bar — an empty slot shows its icon + label). Same
   stroke style as the tray's trash icon. */
const SLOT_ICONS = {
  character: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-5.5 8-5.5s6.5 1.5 8 5.5"/></svg>`,
  style: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 18l5-5 3 3 4-4 4 4"/></svg>`,
  expression: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>`,
  scene: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 19l6-6 4 4 4-5 4 4"/><circle cx="9" cy="7" r="2"/></svg>`,
  pose: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5.5" r="2.5"/><path d="M12 8.5v6M12 11l-4-3M12 11l4-3M12 14.5l-3.5 6M12 14.5l3.5 6"/></svg>`,
  outfit: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 4L4 6.5 6 9.5l1.5-.7V20h9V8.8l1.5.7 2-3L15.5 4a3.5 3.5 0 0 1-7 0z"/></svg>`,
};
function renderTray() {
  const sel = selectedCharacter();
  const style = selectedStyle();
  const expression = selectedExpression();
  const scene = selectedScene();
  const pose = selectedPose();
  // Chips: every slot always shows — picked ones as thumbnail + short
  // name, empty ones as an icon + label placeholder (2026-11-21, Perez:
  // reference the other site's bar). Required slots (character, style)
  // stay light red until picked. Tri-state: undefined = not picked;
  // null = explicitly Neutral / Plain white; id = picked. Uploaded scene
  // always counts.
  const expr = state.expressionId === undefined ? null
    : state.expressionId === null ? { name: "Neutral", id: null }
    : expression ? { name: expression.name_en, id: expression.id } : null;
  const sceneVal = state.sceneUpload ? { name: "Your upload", thumb: state.sceneUpload.previewUrl }
    : state.sceneId === undefined ? null
    : state.sceneId === null ? { name: "Plain white", thumb: null }
    : scene ? { name: scene.name_en, thumb: `scenes/${scene.id}.jpg` } : null;
  const outfitSlot = state.outfitId ? (catalog && catalog.outfit_slots || []).find((o) => o.id === state.outfitId) : null;
  const chips = [
    { key: "character", label: "Character", required: true, name: sel ? sel.name : null, thumb: sel && sel.front_url ? API_BASE + sel.front_url : null, avatar: sel ? sel.name.charAt(0).toUpperCase() : null, step: "stepCharacter" },
    { key: "style", label: "Style", required: true, name: style ? (STYLE_SHORT_NAMES[style.id] || style.id) : null, thumb: style ? style.refImage : null, step: "stepStyle" },
    { key: "expression", label: "Expression", name: expr ? expr.name : null, thumb: expr && expr.id ? `expressions/${expr.id}.jpg` : null, step: "stepExpression" },
    { key: "scene", label: "Scene", name: sceneVal ? sceneVal.name : null, thumb: sceneVal ? sceneVal.thumb : null, step: "stepScene" },
    { key: "pose", label: "Pose", name: pose ? pose.name_en : null, thumb: pose ? pose.image : null, step: "stepPose" },
    { key: "outfit", label: "Outfit", name: state.outfitId ? outfitLabel(state.outfitId) : null, thumb: outfitSlot ? outfitSlot.image : null, step: "stepOutfit" },
  ];
  // pollJobs calls this every 5s — only rebuild the chips when something
  // actually changed, so a rebuild never yanks a chip out from under a tap.
  const sig = chips.map((c) => `${c.key}=${c.name}=${c.thumb || ""}`).join(";");
  const chipsEl = $("#trayChips");
  if (chipsEl && sig !== lastTraySig) {
    lastTraySig = sig;
    chipsEl.innerHTML = chips.map((c) => {
      if (!c.name) {
        return `<div class="tray-chip empty${c.required ? " required" : ""}" data-step="${c.step}" data-key="${c.key}" role="button" tabindex="0"><span class="t-chip-icon">${SLOT_ICONS[c.key] || ""}</span><span class="t-val">${escapeHtml(c.label)}</span></div>`;
      }
      const img = c.thumb
        ? `<img class="t-chip-img" src="${escapeHtml(c.thumb)}" alt="" loading="lazy" onerror="this.remove()">`
        : c.avatar ? `<span class="t-chip-avatar">${escapeHtml(c.avatar)}</span>` : "";
      // Filled chips show the thumbnail only, no name text (2026-11-21,
      // Perez: six named chips don't fit in the bar); the name is still
      // there as a hover tooltip. Empty placeholders keep icon + label.
      return `<div class="tray-chip" data-step="${c.step}" data-key="${c.key}" role="button" tabindex="0" title="${escapeHtml(c.name)}">${img}<span class="t-x" data-clear="${c.key}" role="button" aria-label="Remove" title="Remove">×</span></div>`;
    }).join("");
  }
  const c = cost();
  const costEl = $("#sumCost"); if (costEl) costEl.textContent = c.total;

  // submit gating: character present + complete, catalog loaded, balance covers cost
  const btn = $("#generateBtn");
  const msg = $("#createMsg");
  let why = "";
  if (!catalog) why = "Loading the catalog…";
  else if (!sel) why = "Create a character first — generation needs one.";
  else if (!sel.slots || !sel.slots.front || !sel.slots.side) why = `Character "${sel.name}" needs front and side photos first.`;
  else if (!style) why = "Pick a style first.";
  else if (balance === null) why = "Checking your balance…";
  else if (balance < c.total) why = `Not enough credits — this costs ${c.total}, you have ${balance}.`;
  if (btn) {
    btn.disabled = !!why;
    if (!btn.dataset.busy) btn.textContent = generateLabel();
  }
  if (msg && !(btn && btn.dataset.busy)) msg.textContent = why;
}

/* ---------- tray: clear one slot, jump to a step, random, copy ---------- */
function clearTrayItem(key) {
  if (key === "character") { state.characterId = null; renderCharacters(); }
  else if (key === "style") { state.styleId = null; state.styleByTab[state.styleTab] = null; renderStyles(); }
  else if (key === "expression") { state.expressionId = undefined; renderExpressions(); }
  else if (key === "scene") {
    state.sceneId = undefined; state.sceneUploadId = null; state.sceneUpload = null;
    const m = $("#sceneUploadMsg"); if (m) m.textContent = "";
    renderScenes();
  }
  else if (key === "pose") { state.poseId = null; renderPoses(); syncFramingForPose(); return; } // syncFramingForPose re-enables Bust and re-renders
  else if (key === "outfit") { state.outfitId = null; renderOutfits(); }
  renderTray();
}
function clearAllRecipe() {
  state.characterId = null;
  state.styleId = null; state.styleByTab[state.styleTab] = null;
  state.expressionId = undefined;
  state.sceneId = undefined; state.sceneUploadId = null; state.sceneUpload = null;
  const m = $("#sceneUploadMsg"); if (m) m.textContent = "";
  state.poseId = null;
  state.outfitId = null;
  renderCharacters(); renderStyles(); renderExpressions(); renderScenes(); renderPoses(); renderOutfits();
  syncFramingForPose(); // clears the pose, re-enables Bust, re-renders
  renderTray();
}
function gotoStep(key) {
  const map = { character: "stepCharacter", style: "stepStyle", expression: "stepExpression", scene: "stepScene", pose: "stepPose", outfit: "stepOutfit" };
  const el = document.getElementById(map[key] || "");
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}
const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)];
function randomCombo() {
  if (!catalog) return;
  const styles = catalog.styles || [];
  const expressions = catalog.expressions || [];
  const scenes = catalog.scenes || [];
  const poses = Object.values(catalog.pose_groups || {}).flat();
  const outfits = catalog.outfit_slots || [];
  if (!styles.length) return;
  // Character never randomizes (it's the user's own photo); ratio and
  // quality stay as set — the recipe is style/expression/scene/pose/outfit.
  selectStyle(pickOne(styles).id, { render: false });
  state.expressionId = Math.random() < 0.15 ? null : pickOne(expressions).id; // sometimes Neutral
  state.sceneId = Math.random() < 0.2 ? null : pickOne(scenes).id; // sometimes Plain white
  state.sceneUploadId = null; state.sceneUpload = null;
  const upMsg = $("#sceneUploadMsg"); if (upMsg) upMsg.textContent = "";
  state.poseId = poses.length ? pickOne(poses).id : null;
  state.outfitId = (outfits.length && Math.random() >= 0.15) ? pickOne(outfits).id : "own-clothes";
  renderStyles(); renderExpressions(); renderScenes(); renderPoses(); renderOutfits();
  syncFramingForPose(); // a pose forces full body, Bust back off
  renderTray();
  if (window.DVShare) window.DVShare.toast("Random combo — tap again for another");
}
/* ---------- overview (live, Phase 2 2c) ---------- */
const activeJobs = () => jobs.filter((j) => j.status === "queued" || j.status === "running");
function renderOverview() {
  // stats
  $("#statBalance").textContent = balance === null ? "—" : balance;
  $("#statChars").textContent = characters.length;
  $("#statImages").textContent = outputs.length;
  $("#statJobs").textContent = activeJobs().length;
  $("#planNote").textContent = balance === null ? "— credits left" : `${balance} credits left`;
  $("#planBar").style.width = `${Math.min(100, Math.max(0, (balance === null ? 0 : balance) / 30 * 100))}%`;

  // active job card
  const active = [...jobs].sort((a, b) => b.created_at - a.created_at).find((j) => j.status === "queued" || j.status === "running");
  const badge = $("#liveBadge");
  if (active) {
    if (badge) badge.style.display = "";
    const style = findStyle(active.style_id);
    const ch = characters.find((c) => c.id === active.character_id);
    const pose = findPose(active.pose_id);
    $("#activeJobBody").innerHTML = `
      <div class="job-row">
        <div class="thumb ${typeClass(style ? style.type : "line")}">${escapeHtml((style ? style.id : "?"))}</div>
        <div class="job-info">
          <div class="job-title">${escapeHtml(ch ? ch.name : "Character")} · ${escapeHtml(style ? style.name_en : active.style_id)}${pose ? ` · ${escapeHtml(pose.pose.name_en)}` : ""}</div>
          <div class="job-sub">Started ${timeAgo(active.created_at)} · ${active.status === "queued" ? "queued — the next Cron run picks it up" : `generating (stage ${active.stage} of ${active.stage_count})`} · usually ready in ${active.stage_count > 1 ? "3–4" : "1–2"} min · we’ll email you when it’s done</div>
        </div>
        <span class="badge">${active.status === "queued" ? "Queued…" : "Generating…"}</span>
      </div>`;
  } else {
    if (badge) badge.style.display = "none";
    const last = jobs[0];
    $("#activeJobBody").innerHTML = last
      ? `<p class="muted">Nothing generating right now. Latest job: ${escapeHtml((findStyle(last.style_id) || {}).name_en || last.style_id)} — ${last.status}${last.status === "failed" && last.error ? ` (${escapeHtml(last.error)})` : ""} · ${timeAgo(last.created_at)}</p>`
      : `<p class="muted">Nothing generating right now — pick a style and pose in Create to make your first image.</p>`;
  }

  // recent results
  $("#recentOutputs").innerHTML = outputs.length
    ? outputs.slice(0, 4).map(outputCard).join("")
    : `<p class="muted">No images yet — your finished generations will show up here.</p>`;
  // gallery grid (same live list)
  $("#galleryOutputs").innerHTML = outputs.length
    ? outputs.map(outputCard).join("")
    : `<p class="muted">No images yet — your finished generations will show up here.</p>`;
}

function outputCard(o) {
  const style = findStyle(o.style_id);
  const art = o.file_url
    ? `<img class="out-img" src="${escapeHtml(API_BASE + o.file_url)}" alt="" loading="lazy" data-open-output="${escapeHtml(o.id)}" onerror="this.outerHTML='<div class=&quot;art ${typeClass(style ? style.type : "line")}&quot;>${escapeHtml(style ? style.id : "?")}</div>'">`
    : `<div class="art ${typeClass(style ? style.type : "line")}">${escapeHtml(style ? style.id : "?")}</div>`;
  const shareBtn = o.published_at
    ? `<button data-unpublish="${escapeHtml(o.id)}" title="Public in the gallery — click to take it down">Shared ✓ · Undo</button>`
    : `<button data-publish="${escapeHtml(o.id)}" title="Share this image to the public gallery">Share to gallery</button>`;
  return `<div class="output">
    ${art}
    <div class="meta"><b>${escapeHtml(o.style_name || (style ? style.name_en : o.style_id))}</b><span>${timeAgo(o.created_at)}</span></div>
    <div class="ops">
      ${o.file_url ? `<button data-download="${escapeHtml(o.id)}" title="Save the full-size image">Download</button>` : ""}
      <button data-reroll="${escapeHtml(o.style_id)}">Re-roll</button>
      ${shareBtn}
    </div>
  </div>`;
}
document.addEventListener("click", (e) => {
  const opener = e.target.closest("[data-open-output]");
  if (opener) {
    const o = outputs.find((x) => x.id === opener.dataset.openOutput);
    if (o && o.file_url) openOutputLightbox(o);
    return;
  }
  const dl = e.target.closest("[data-download]");
  if (dl) {
    const o = outputs.find((x) => x.id === dl.dataset.download);
    if (o && o.file_url) {
      dl.disabled = true;
      DVShare.downloadImage(o.file_url, `drawvox-${o.id}`)
        .catch((err) => showAlert({ message: DVShare.downloadErrorMessage(err) }))
        .finally(() => { dl.disabled = false; });
    }
    return;
  }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-reroll]");
  if (!b) return;
  selectStyle(b.dataset.reroll);
  goto("create");
});

/* ---------- submissions (public gallery, direct publish) ---------- */
async function publishOutput(id) {
  const name = await showPrompt({ title: "Share to gallery", message: "Display name for the public gallery (optional — leave empty for Anonymous):", placeholder: "Anonymous" });
  if (name === null) return; // cancelled
  const r = await api(`/api/outputs/${encodeURIComponent(id)}/publish`, {
    method: "POST", body: JSON.stringify({ author_name: name.trim() || null }),
  });
  if (!r.ok) { await showAlert({ message: "Couldn't share that image. Please try again." }); return; }
  await loadJobsOutputs();
  renderOverview();
}
async function unpublishOutput(id) {
  const r = await api(`/api/outputs/${encodeURIComponent(id)}/unpublish`, { method: "POST", body: JSON.stringify({}) });
  if (!r.ok) { await showAlert({ message: "Couldn't take that image down. Please try again." }); return; }
  await loadJobsOutputs();
  renderOverview();
}
document.addEventListener("click", (e) => {
  const pub = e.target.closest("[data-publish]");
  if (pub) { publishOutput(pub.dataset.publish); return; }
  const unpub = e.target.closest("[data-unpublish]");
  if (unpub) unpublishOutput(unpub.dataset.unpublish);
});

/* ---------- remix: prefill Create from a public gallery item ---------- */
// Recipe arrives via URL params (?style=&pose=&scene=&expression=&ratio=&framing=)
// or localStorage "dv_remix" (set by the gallery page so it survives the sign-in redirect).
// Only values that exist in the loaded catalog are applied; anything else is ignored.
function applyRemixParams() {
  if (!catalog) return;
  let recipe = null;
  try { recipe = JSON.parse(localStorage.getItem("dv_remix") || "null"); } catch { recipe = null; }
  localStorage.removeItem("dv_remix");
  if (!recipe) {
    const q = new URLSearchParams(location.search);
    if (![...q.keys()].length) return;
    recipe = Object.fromEntries(q.entries());
  }
  let applied = false;
  if (recipe.style && selectStyle(recipe.style, { render: false })) { applied = true; }
  if (recipe.expression && (catalog.expressions || []).some((x) => x.id === recipe.expression)) { state.expressionId = recipe.expression; applied = true; }
  if (recipe.scene && findScene(recipe.scene)) { state.sceneId = recipe.scene; applied = true; }
  if (recipe.pose && findPose(recipe.pose)) { state.poseId = recipe.pose; applied = true; }
  if (recipe.ratio && ["3:4", "1:1", "9:16", "16:9"].includes(recipe.ratio)) { state.ratio = recipe.ratio; applied = true; }
  if (recipe.framing === "upper" || recipe.framing === "full") { state.framing = recipe.framing === "upper" ? "bust" : "full"; applied = true; }
  if (applied) {
    renderStyles(); renderExpressions(); renderScenes(); renderPoses(); renderTray();
    syncRatioUI();
    document.querySelectorAll("#framingSeg .seg").forEach((x) => x.classList.toggle("active", x.dataset.val === state.framing));
    syncFramingForPose();
    goto("create");
  }
}

// Live job status (AJAX): refresh every 5s while the user is watching
// Overview or Create. No gate on the local list — a fresh fetch is what
// discovers a new/changed job, so gating on it can leave the UI stale.
let pollBusy = false;
async function pollJobs() {
  if (document.hidden || pollBusy) return;
  if (currentView !== "overview" && currentView !== "create") return;
  pollBusy = true;
  try {
    await loadJobsOutputs();
    await loadBalance();
    renderOverview();
    renderTray();
  } finally {
    pollBusy = false;
  }
}
setInterval(pollJobs, 5000);
// A tab that was in the background gets its timers throttled to ~1/min:
// refresh immediately when it becomes visible again.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && (currentView === "overview" || currentView === "create")) pollJobs();
});

/* ---------- generate (live, Phase 2 2c) ---------- */
$("#generateBtn").addEventListener("click", async () => {
  const btn = $("#generateBtn");
  const msg = $("#createMsg");
  const sel = selectedCharacter();
  const style = selectedStyle();
  if (!sel || !style) return;
  btn.disabled = true;
  btn.dataset.busy = "1";
  btn.textContent = "Submitting…";
  msg.textContent = "";
  const { ok, status, data } = await api("/api/jobs", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      character_id: sel.id,
      style_id: style.id,
      expression_id: state.expressionId || null,
      scene_id: state.sceneId || null,
      scene_strong: state.sceneId ? true : false,
      scene_upload_id: state.sceneUploadId || null,
      pose_id: state.poseId || null,
      outfit_id: state.outfitId || "own-clothes",
      tier: state.tier || "standard",
      ratio: state.ratio || "3:4",
      framing: (state.framing || "bust") === "bust" ? "upper" : "full",
    }),
  });
  delete btn.dataset.busy;
  btn.disabled = false;
  btn.textContent = generateLabel();
  if (!ok) {
    if (status === 402) msg.textContent = `Not enough credits — this costs ${data.required}, you have ${data.balance}.`;
    else if (status === 429) msg.textContent = data && data.error === "daily_limit" ? "Daily limit reached (50 jobs/day) — try again tomorrow." : "You already have 2 jobs running — wait for one to finish.";
    else if (status === 400 && data && data.error === "character_incomplete") msg.textContent = `Character "${sel.name}" needs front and side photos first.`;
    else if (status === 400 && data && data.error === "content_blocked") msg.textContent = "This combination can't be generated — it was flagged by content screening. Try a different style, pose, or scene.";
    else if (status === 503 && data && data.error === "moderation_unavailable") msg.textContent = "Content screening is temporarily unavailable — please try again in a moment.";
    else if (status === 400) msg.textContent = "That combination didn't work — please pick a style and pose and try again.";
    else msg.textContent = "Couldn't start the job — please try again.";
    renderTray();
    return;
  }
  if (data && typeof data.balance === "number") balance = data.balance;
  msg.textContent = "Job queued ✓ — watch it in Overview, we’ll email you when it’s ready.";
  jobs.unshift(data.job);
  renderOverview();
  renderTray();
  setTimeout(() => goto("overview"), 900);
});

/* ---------- init ---------- */
renderCharacters(); // empty state until the live list loads below
renderStyles();
renderExpressions();
renderScenes();
renderPoses();
renderOutfits();
bindRatioPicker(); syncRatioUI();
bindSegmented("framingSeg", "framing");
bindSegmented("tierSeg", "tier");
$("#randomBtn").addEventListener("click", randomCombo);
$("#clearAllBtn").addEventListener("click", clearAllRecipe);
$("#trayChips").addEventListener("click", (e) => {
  const clearBtn = e.target.closest("[data-clear]");
  if (clearBtn) { e.stopPropagation(); clearTrayItem(clearBtn.dataset.clear); return; }
  const chip = e.target.closest(".tray-chip");
  if (chip) gotoStep(chip.dataset.key);
});
$("#trayChips").addEventListener("keydown", (e) => {
  if ((e.key !== "Enter" && e.key !== " ") || !e.target.classList.contains("tray-chip")) return;
  e.preventDefault(); gotoStep(e.target.dataset.key);
});
bindNewCharacterForm();
bindSceneUpload();
bindLightbox();
bindBilling();
renderTray();
renderOverview();
(async () => {
  await Promise.all([loadCharacters(), loadCatalog(), loadBalance(), loadJobsOutputs()]);
  renderCharacters(); renderStyles(); renderExpressions(); renderScenes(); renderPoses(); renderOutfits(); renderTray(); renderOverview();
  // Deep-link a dashboard view: dashboard.html?view=create (used by the
  // gallery sidebar). Remix params win when both are present.
  const view = new URLSearchParams(location.search).get("view");
  if (view && TITLES[view]) goto(view);
  // Creem checkout bounces back here (?payment=success). Points are credited
  // by the webhook, not by this redirect, so tell the user it can lag a few
  // seconds — then show the live Credits view.
  if (new URLSearchParams(location.search).get("payment") === "success") {
    goto("credits");
    if (window.showAlert) await showAlert({ title: "Payment received", message: "Thanks! Your points are added as soon as Creem confirms the payment — usually within a few seconds. If the balance below hasn't moved yet, give it a moment and reopen Credits & Plan." });
  }
  applyRemixParams();
})();
