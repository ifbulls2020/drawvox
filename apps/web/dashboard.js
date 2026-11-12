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
// Gallery/Credits still use placeholder content (Phase 3), except the
// gallery grid, which is fed by the same live outputs list as Overview.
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
  invalid_password: "Password must be 8–128 characters.",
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
      if (window.showAlert) await showAlert({ title: "Password saved", body: "Your password has been set. You can use it to sign in from now on." });
    } catch {
      acctSay($("#pwMsg"), "Couldn't save. Try again.", "error");
    } finally {
      btn.disabled = false;
    }
  });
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
  if (!characters.find((c) => c.id === state.characterId)) {
    state.characterId = characters.length ? characters[0].id : null;
  }
}
const selectedCharacter = () => characters.find((c) => c.id === state.characterId) || null;

async function loadCatalog() {
  const { ok, data } = await api("/api/catalog");
  if (ok && data && Array.isArray(data.styles)) {
    catalog = data;
    if (!findStyle(state.styleId)) selectStyle(catalog.styles[0].id, { render: false });
    else { state.styleTab = styleTabOf(findStyle(state.styleId)); state.styleByTab[state.styleTab] = state.styleId; }
    const firstGroup = Object.values(catalog.pose_groups || {})[0] || [];
    if (!findPose(state.poseId) && firstGroup.length) state.poseId = firstGroup[0].id;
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
  if (render) { renderStyles(); renderSummary(); }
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
  expressionId: null, // null = neutral (as in the photo; free, default)
  sceneId: null, // null = plain white background (free, default)
  sceneUploadId: null, // user-uploaded scene (free; mutually exclusive with sceneId)
  sceneUpload: null, // { id, previewUrl, width, height } of the uploaded scene photo
  poseId: null,
  outfitId: "own-clothes",
  framing: "bust", // UI value; sent to the API as "upper"
  ratio: "3:4", // default; sent to the API as-is (APIMart size)
  tier: "standard",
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
  $("#viewTitle").textContent = TITLES[view];
  window.scrollTo({ top: 0 });
  if (view === "overview") {
    renderOverview();
    // Don't just re-render stale state: fetch fresh jobs/outputs on arrival.
    loadJobsOutputs().then(() => { renderOverview(); renderSummary(); });
  }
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
    characters.map((c) => `<button class="chip ${state.characterId === c.id ? "active" : ""}" data-char="${c.id}">${escapeHtml(c.name)}</button>`).join("") +
    `<button class="chip dashed" data-goto="characters">+ New character · 10 credits</button>`;
  document.querySelectorAll("#charChips [data-char]").forEach((b) =>
    b.addEventListener("click", () => { state.characterId = b.dataset.char; renderCharacters(); renderSummary(); }));
  document.querySelectorAll('#charChips [data-goto]').forEach((b) => b.addEventListener("click", () => goto(b.dataset.goto)));

  $("#charGrid").innerHTML = characters.length ? characters.map((c) => `
    <div class="char-card">
      <div class="thumb t-detail">${escapeHtml((c.name || "?")[0])}</div>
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
        await loadCharacters(); renderCharacters(); renderSummary();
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
        if (ok) { await loadCharacters(); renderCharacters(); renderSummary(); }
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
    renderCharacters(); renderSummary();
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
    <button class="style-tile ${state.styleId === s.id ? "active" : ""}" data-style="${s.id}">
      <div class="art ${typeClass(s.type)}">${escapeHtml(s.id)}${s.refImage
        ? `<img src="${escapeHtml(s.refImage)}" alt="" loading="lazy" onerror="this.remove()">`
        : ""}</div>
      <div class="s-meta"><b>${escapeHtml(s.name_en)}</b>
        <span class="tag">${escapeHtml(s.type)}</span>${s.stage_count > 1 ? '<span class="tag stages">two-stage</span>' : ""}
      </div>
    </button>`).join("");
  document.querySelectorAll("[data-style]").forEach((b) =>
    b.addEventListener("click", () => selectStyle(b.dataset.style)));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("#styleTabs .seg");
  if (!b || state.styleTab === b.dataset.tab) return;
  state.styleTab = b.dataset.tab;
  const remembered = state.styleByTab[state.styleTab];
  const first = catalog.styles.find((s) => styleTabOf(s) === state.styleTab);
  state.styleId = (remembered && findStyle(remembered)) ? remembered : (first ? first.id : null);
  renderStyles(); renderSummary();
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
function setRatio(id) {
  state.ratio = id;
  document.querySelectorAll("#ratioSeg .seg").forEach((x) => x.classList.toggle("active", x.dataset.val === id));
  renderSummary(); renderScenes();
}
function renderScenes() {
  if (!catalog) { $("#sceneGroups").innerHTML = ""; return; }
  const scenes = catalog.scenes || [];
  const groups = {};
  for (const s of scenes) (groups[s.group] = groups[s.group] || []).push(s);
  const plainTile = `
    <button class="scene-tile plain ${state.sceneId === null && !state.sceneUploadId ? "active" : ""}" data-scene="">
      <div class="art"><span class="scene-emoji">⬜</span></div>
      <div class="s-meta"><b>Plain white</b><span class="tag">sticker / avatar</span></div>
    </button>`;
  const uploadTile = state.sceneUpload ? `
    <button class="scene-tile upload active" data-scene-upload="1">
      <div class="art"><img src="${escapeHtml(state.sceneUpload.previewUrl)}" alt="" loading="lazy" onerror="this.remove()"></div>
      <div class="s-meta"><b>Your upload</b><span class="tag">${escapeHtml(aspectLabel(state.sceneUpload.width, state.sceneUpload.height))} · custom</span></div>
    </button>` : `
    <button class="scene-tile upload" data-scene-upload="1">
      <div class="art"><span class="scene-emoji">➕</span></div>
      <div class="s-meta"><b>Upload your own</b><span class="tag">jpg / png / webp</span></div>
    </button>`;
  let hint = "";
  if (state.sceneUpload && state.sceneUpload.width && state.sceneUpload.height) {
    const upAspect = state.sceneUpload.width / state.sceneUpload.height;
    const outAspect = RATIO_ASPECTS[state.ratio] || 3 / 4;
    const mismatch = (upAspect > 1) !== (outAspect > 1) || Math.abs(Math.log(upAspect / outAspect)) > 0.7;
    if (mismatch) {
      const upWord = upAspect > 1 ? "landscape" : upAspect < 1 ? "portrait" : "square";
      const outWord = outAspect > 1 ? "landscape" : outAspect < 1 ? "portrait" : "square";
      const closest = closestRatio(upAspect);
      hint = `<div class="scene-hint">Your scene photo is ${upWord} ${aspectLabel(state.sceneUpload.width, state.sceneUpload.height)}, but the output is ${outWord} ${state.ratio} — the model will recompose the scene to fill the frame.${closest !== state.ratio ? ` <button class="link-btn" data-switch-ratio="${closest}">Switch output to ${closest}</button>` : ""}</div>`;
    }
  }
  $("#sceneGroups").innerHTML = `
    <div class="scene-group"><div class="g-name">Background</div>
      <div class="scene-grid">${plainTile}${uploadTile}</div>
    </div>${hint}` + Object.entries(groups).map(([group, list]) => `
    <div class="scene-group"><div class="g-name">${escapeHtml(SCENE_GROUP_LABELS[group] || group)}</div>
      <div class="scene-grid">${list.map((s) => `
        <button class="scene-tile ${state.sceneId === s.id ? "active" : ""}" data-scene="${escapeHtml(s.id)}">
          <div class="art"><span class="scene-emoji">${SCENE_EMOJI[s.id] || "🖼️"}</span><img src="scenes/${escapeHtml(s.id)}.jpg" alt="" loading="lazy" onerror="this.remove()"></div>
          <div class="s-meta"><b>${escapeHtml(s.name_en)}</b><span class="tag">${escapeHtml(s.name_cn)}</span></div>
        </button>`).join("")}</div>
    </div>`).join("");
  document.querySelectorAll("[data-scene]").forEach((b) =>
    b.addEventListener("click", () => { state.sceneId = b.dataset.scene || null; state.sceneUploadId = null; state.sceneUpload = null; renderScenes(); renderSummary(); }));
  document.querySelectorAll("[data-scene-upload]").forEach((b) =>
    b.addEventListener("click", () => { const i = $("#sceneUploadInput"); if (i) i.click(); }));
  document.querySelectorAll("[data-switch-ratio]").forEach((b) =>
    b.addEventListener("click", () => setRatio(b.dataset.switchRatio)));
}

/* ---------- hover zoom preview (style / scene / expression tiles + pose chips) ----------
   Rest the mouse on a tile or pose chip (still for ~400ms) -> a floating
   card shows the full thumbnail + name. For poses it shows the original
   Shisei reference figure, enlarged. The stillness check is the
   anti-misfire: a moving mouse never triggers it, so a deliberate hover
   feels near-instant (the original 2s fixed delay felt sluggish).
   Delegated on document, so re-renders don't matter. Hover-capable
   pointers only; on touch, a tap still just selects the tile. */
function bindZoomPreview() {
  if (!window.matchMedia || !window.matchMedia("(hover: hover)").matches) return;
  const preview = $("#zoomPreview");
  const previewImg = $("#zoomPreviewImg");
  const previewName = $("#zoomPreviewName");
  if (!preview || !previewImg || !previewName) return;
  let zoomTimer = null;
  let zoomTile = null;
  let lastX = 0, lastY = 0;
  function hideZoom() {
    if (zoomTimer) { clearTimeout(zoomTimer); zoomTimer = null; }
    zoomTile = null;
    preview.hidden = true;
  }
  function armZoom(tile) {
    if (zoomTimer) clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => { if (zoomTile === tile) showZoom(tile); }, 400);
  }
  function showZoom(tile) {
    const img = tile.querySelector("img");
    if (!img || !img.src) return;
    const nameEl = tile.querySelector(".s-meta b") || tile.querySelector("span");
    previewImg.src = img.src;
    previewName.textContent = nameEl ? nameEl.textContent : "";
    preview.hidden = false;
    const r = tile.getBoundingClientRect();
    const W = 320, gap = 12;
    let left = r.right + gap;
    if (left + W > window.innerWidth - 8) left = Math.max(8, r.left - gap - W);
    const H = preview.offsetHeight;
    let top = Math.min(Math.max(8, r.top), window.innerHeight - H - 8);
    preview.style.left = `${left}px`;
    preview.style.top = `${top}px`;
  }
  document.addEventListener("mouseover", (e) => {
    const tile = e.target && e.target.closest ? e.target.closest(".style-tile, .scene-tile, .pose-chip") : null;
    if (!tile) { if (zoomTile) hideZoom(); return; }
    if (tile === zoomTile) return;
    hideZoom();
    zoomTile = tile;
    lastX = e.clientX; lastY = e.clientY;
    armZoom(tile);
  });
  document.addEventListener("mousemove", (e) => {
    const tile = e.target && e.target.closest ? e.target.closest(".style-tile, .scene-tile, .pose-chip") : null;
    if (!tile || tile !== zoomTile) return;
    if (Math.abs(e.clientX - lastX) > 2 || Math.abs(e.clientY - lastY) > 2) {
      lastX = e.clientX; lastY = e.clientY;
      armZoom(tile);
    }
  });
  document.addEventListener("mouseout", (e) => {
    const tile = e.target && e.target.closest ? e.target.closest(".style-tile, .scene-tile, .pose-chip") : null;
    if (tile && !(e.relatedTarget && tile.contains(e.relatedTarget))) hideZoom();
  });
  document.addEventListener("click", hideZoom, true);
  document.addEventListener("scroll", hideZoom, true);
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
        : "Couldn't upload that scene — please try again.");
      return;
    }
    state.sceneUploadId = data.scene_upload.id;
    state.sceneUpload = { id: data.scene_upload.id, previewUrl: API_BASE + data.scene_upload.preview_url, width: data.scene_upload.width, height: data.scene_upload.height };
    state.sceneId = null;
    setMsg("");
    renderScenes(); renderSummary();
  });
}

/* ---------- expressions (live catalog; thumbnails generated with the pipeline) ---------- */
/* Reuses the scene tile classes (scene-groups / scene-grid / scene-tile) — same look. */
const EXPR_EMOJI = { happy: "😊", laughing: "😂", sad: "😢", angry: "😡", surprised: "😲", shy: "😳", thinking: "🤔", wink: "😉", determined: "😤" };
function renderExpressions() {
  if (!catalog) { $("#exprGroups").innerHTML = ""; return; }
  const exprs = catalog.expressions || [];
  const neutralTile = `
    <button class="scene-tile plain ${state.expressionId === null ? "active" : ""}" data-expression="">
      <div class="art"><span class="scene-emoji">🙂</span></div>
      <div class="s-meta"><b>Neutral</b><span class="tag">as in photo</span></div>
    </button>`;
  $("#exprGroups").innerHTML = `
    <div class="scene-group"><div class="g-name">Face</div>
      <div class="scene-grid">${neutralTile}${exprs.map((e) => `
        <button class="scene-tile ${state.expressionId === e.id ? "active" : ""}" data-expression="${escapeHtml(e.id)}">
          <div class="art"><span class="scene-emoji">${EXPR_EMOJI[e.id] || "🙂"}</span><img src="expressions/${escapeHtml(e.id)}.jpg" alt="" loading="lazy" onerror="this.remove()"></div>
          <div class="s-meta"><b>${escapeHtml(e.name_en)}</b><span class="tag">${escapeHtml(e.name_cn)}</span></div>
        </button>`).join("")}</div>
    </div>`;
  document.querySelectorAll("[data-expression]").forEach((b) =>
    b.addEventListener("click", () => { state.expressionId = b.dataset.expression || null; renderExpressions(); renderSummary(); }));
}

function renderPoses() {
  if (!catalog) { $("#poseGroups").innerHTML = ""; return; }
  $("#poseGroups").innerHTML = Object.entries(catalog.pose_groups || {}).map(([group, poses]) => `
    <div class="pose-group"><div class="g-name">${escapeHtml(POSE_GROUP_LABELS[group] || group)}</div>
      <div class="chip-row">${poses.map((p) => `<button class="chip pose-chip ${state.poseId === p.id ? "active" : ""}" data-pose="${p.id}" title="${escapeHtml(p.desc_en || "")}">${p.image
        ? `<img class="pose-thumb" src="${escapeHtml(p.image)}" alt="" loading="lazy" onerror="this.remove()">`
        : ""}<span>${escapeHtml(p.name_en)}</span></button>`).join("")}</div>
    </div>`).join("");
  document.querySelectorAll("[data-pose]").forEach((b) =>
    b.addEventListener("click", () => { state.poseId = b.dataset.pose; renderPoses(); renderSummary(); }));
}

function renderOutfits() {
  if (!catalog) { $("#outfitChips").innerHTML = ""; return; }
  // Only the two real defaults are shown. The 12 outfit_slots are
  // placeholders with no real content (same prompt word within each group),
  // hidden at Perez's request 2026-11-11 until outfits are properly sourced;
  // the slot data stays in the catalog so it can be filled in later.
  const all = [...(catalog.outfit_defaults || [])];
  $("#outfitChips").innerHTML = all.map((o) =>
    `<button class="chip ${state.outfitId === o.id ? "active" : ""}" data-outfit="${o.id}">${escapeHtml(o.name_en || outfitLabel(o.id))}</button>`).join("");
  document.querySelectorAll("[data-outfit]").forEach((b) =>
    b.addEventListener("click", () => { state.outfitId = b.dataset.outfit; renderOutfits(); renderSummary(); }));
}

/* ---------- framing / tier segmented ---------- */
function bindSegmented(id, key) {
  document.querySelectorAll(`#${id} .seg`).forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll(`#${id} .seg`).forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state[key] = b.dataset.val;
      renderSummary();
    }));
}

/* ---------- summary + points ---------- */
function cost() {
  const style = selectedStyle();
  if (state.tier === "hd") return { total: POINTS.hd, note: "HD final · sunburst quality · 1 generation call" };
  const stages = style ? style.stage_count : 1;
  const total = POINTS.standard + (stages > 1 ? POINTS.extraStage : 0);
  return { total, note: stages > 1 ? "Two-stage style · 2 generation calls" : "One-stage style · 1 generation call" };
}
function renderSummary() {
  const sel = selectedCharacter();
  const style = selectedStyle();
  const expression = selectedExpression();
  const scene = selectedScene();
  const pose = selectedPose();
  $("#sumCharacter").textContent = sel ? sel.name : "—";
  $("#sumStyle").textContent = style ? style.name_en : "—";
  $("#sumExpression").textContent = expression ? expression.name_en : "Neutral";
  $("#sumScene").textContent = state.sceneUpload
    ? `Your upload · ${aspectLabel(state.sceneUpload.width, state.sceneUpload.height)}`
    : (scene ? scene.name_en : "Plain white");
  $("#sumPose").textContent = pose ? pose.name_en : "—";
  $("#sumOutfit").textContent = outfitLabel(state.outfitId);
  $("#sumFraming").textContent = state.framing === "bust" ? "Bust / upper body" : "Full body";
  $("#sumRatio").textContent = { "3:4": "3:4 Portrait", "1:1": "1:1 Square", "9:16": "9:16 Tall", "16:9": "16:9 Wide" }[state.ratio] || state.ratio;
  $("#sumTier").textContent = state.tier === "hd" ? "HD final" : "Standard";
  const c = cost();
  $("#sumCost").textContent = c.total;
  $("#sumNote").textContent = c.note;

  // submit gating: character present + complete, catalog loaded, balance covers cost
  const btn = $("#generateBtn");
  const msg = $("#createMsg");
  let why = "";
  if (!catalog) why = "Loading the catalog…";
  else if (!sel) why = "Create a character first — generation needs one.";
  else if (!sel.slots || !sel.slots.front || !sel.slots.side) why = `Character "${sel.name}" needs front and side photos first.`;
  else if (balance === null) why = "Checking your balance…";
  else if (balance < c.total) why = `Not enough credits — this costs ${c.total}, you have ${balance}.`;
  btn.disabled = !!why;
  if (msg && !btn.dataset.busy) msg.textContent = why;
}

/* ---------- overview (live, Phase 2 2c) ---------- */
const activeJobs = () => jobs.filter((j) => j.status === "queued" || j.status === "running");
function renderOverview() {
  // stats
  $("#statBalance").textContent = balance === null ? "—" : balance;
  $("#statChars").textContent = characters.length;
  $("#statImages").textContent = outputs.length;
  $("#statJobs").textContent = activeJobs().length;
  $("#creditsPill").textContent = `● ${balance === null ? "—" : balance} credits`;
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
    ? `<img class="out-img" src="${escapeHtml(API_BASE + o.file_url)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=&quot;art ${typeClass(style ? style.type : "line")}&quot;>${escapeHtml(style ? style.id : "?")}</div>'">`
    : `<div class="art ${typeClass(style ? style.type : "line")}">${escapeHtml(style ? style.id : "?")}</div>`;
  const shareBtn = o.published_at
    ? `<button data-unpublish="${escapeHtml(o.id)}" title="Public in the gallery — click to take it down">Shared ✓ · Undo</button>`
    : `<button data-publish="${escapeHtml(o.id)}" title="Share this image to the public gallery">Share to gallery</button>`;
  return `<div class="output">
    ${art}
    <div class="meta"><b>${escapeHtml(o.style_name || (style ? style.name_en : o.style_id))}</b><span>${timeAgo(o.created_at)}</span></div>
    <div class="ops">
      ${o.file_url ? `<a class="out-link" href="${escapeHtml(API_BASE + o.file_url)}" target="_blank" rel="noopener">Download</a>` : ""}
      <button data-reroll="${escapeHtml(o.style_id)}">Re-roll</button>
      ${shareBtn}
    </div>
  </div>`;
}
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
    renderStyles(); renderExpressions(); renderScenes(); renderPoses(); renderSummary();
    document.querySelectorAll("#ratioSeg .seg").forEach((x) => x.classList.toggle("active", x.dataset.val === state.ratio));
    document.querySelectorAll("#framingSeg .seg").forEach((x) => x.classList.toggle("active", x.dataset.val === state.framing));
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
    renderSummary();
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
      outfit_id: state.outfitId || null,
      tier: state.tier,
      ratio: state.ratio,
      framing: state.framing === "bust" ? "upper" : "full",
    }),
  });
  delete btn.dataset.busy;
  btn.disabled = false;
  btn.textContent = "Generate";
  if (!ok) {
    if (status === 402) msg.textContent = `Not enough credits — this costs ${data.required}, you have ${data.balance}.`;
    else if (status === 429) msg.textContent = data && data.error === "daily_limit" ? "Daily limit reached (50 jobs/day) — try again tomorrow." : "You already have 2 jobs running — wait for one to finish.";
    else if (status === 400 && data && data.error === "character_incomplete") msg.textContent = `Character "${sel.name}" needs front and side photos first.`;
    else if (status === 400 && data && data.error === "content_blocked") msg.textContent = "This combination can't be generated — it was flagged by content screening. Try a different style, pose, or scene.";
    else if (status === 503 && data && data.error === "moderation_unavailable") msg.textContent = "Content screening is temporarily unavailable — please try again in a moment.";
    else if (status === 400) msg.textContent = "That combination didn't work — please pick a style and pose and try again.";
    else msg.textContent = "Couldn't start the job — please try again.";
    renderSummary();
    return;
  }
  if (data && typeof data.balance === "number") balance = data.balance;
  msg.textContent = "Job queued ✓ — watch it in Overview, we’ll email you when it’s ready.";
  jobs.unshift(data.job);
  renderOverview();
  renderSummary();
  setTimeout(() => goto("overview"), 900);
});

/* ---------- init ---------- */
renderCharacters(); // empty state until the live list loads below
renderStyles();
renderExpressions();
renderScenes();
renderPoses();
renderOutfits();
bindSegmented("ratioSeg", "ratio");
bindSegmented("framingSeg", "framing");
bindSegmented("tierSeg", "tier");
bindNewCharacterForm();
bindSceneUpload();
bindZoomPreview();
renderSummary();
renderOverview();
(async () => {
  await Promise.all([loadCharacters(), loadCatalog(), loadBalance(), loadJobsOutputs()]);
  renderCharacters(); renderStyles(); renderExpressions(); renderScenes(); renderPoses(); renderOutfits(); renderSummary(); renderOverview();
  // Deep-link a dashboard view: dashboard.html?view=create (used by the
  // gallery sidebar). Remix params win when both are present.
  const view = new URLSearchParams(location.search).get("view");
  if (view && TITLES[view]) goto(view);
  applyRemixParams();
})();
