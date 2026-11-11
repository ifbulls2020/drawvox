// DrawVox public gallery — no login needed to browse.
// Remix: stores the recipe in localStorage AND in the URL so the dashboard
// can prefill Create (localStorage survives the sign-in redirect).
const API = "https://api.drawvox.com";
const LIMIT = 24;

const $ = (s) => document.querySelector(s);
const escapeHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let items = [];
let offset = 0;
let total = 0;
let styleFilter = null;
let isAdmin = false;
let loggedIn = false;
let current = null;

async function checkMe() {
  try {
    const r = await fetch(`${API}/api/auth/me`, { credentials: "include" });
    if (!r.ok) return;
    const d = await r.json();
    loggedIn = true;
    isAdmin = !!d.user && d.user.is_admin === true;
    document.body.classList.add("logged-in");
    // Sidebar user chip (same as the dashboard's).
    const email = d.user.email || "";
    $("#galUserName").textContent = email;
    $("#galAvatar").textContent = (email[0] || "P").toUpperCase();
    const chip = document.querySelector("#galSidebar .user-chip");
    if (chip && !document.getElementById("galSignOutBtn")) {
      const btn = document.createElement("button");
      btn.id = "galSignOutBtn";
      btn.textContent = "Sign out";
      btn.style.cssText = "margin-top:8px;background:none;border:1px solid #d9d2c4;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:12px;";
      btn.addEventListener("click", async () => {
        await fetch(`${API}/api/auth/logout`, { method: "POST", credentials: "include" });
        location.reload();
      });
      chip.appendChild(btn);
    }
    // Sidebar credits (best effort — the gallery works fine without it).
    try {
      const br = await fetch(`${API}/api/billing/balance`, { credentials: "include" });
      if (br.ok) {
        const bd = await br.json();
        const bal = bd.balance;
        if (bal !== null && bal !== undefined) {
          $("#planNote").textContent = `${bal} credits left`;
          $("#planBar").style.width = `${Math.min(100, Math.max(0, bal / 30 * 100))}%`;
        }
      }
    } catch { /* ignore */ }
    const link = $("#signInLink");
    if (link) { link.textContent = email; link.href = "dashboard.html"; }
  } catch { /* logged out — gallery still works */ }
}

function recipeTags(it) {
  const tags = [it.style_name];
  if (it.pose_name) tags.push(it.pose_name);
  if (it.scene_name) tags.push(it.scene_name);
  if (it.expression_name) tags.push(it.expression_name);
  if (it.ratio && it.ratio !== "3:4") tags.push(it.ratio);
  return tags;
}

function renderChips() {
  const styles = new Map();
  for (const it of items) if (!styles.has(it.style_id)) styles.set(it.style_id, it.style_name);
  const chips = [`<button class="chip ${!styleFilter ? "active" : ""}" data-style="">All</button>`]
    .concat([...styles.entries()].map(([id, name]) =>
      `<button class="chip ${styleFilter === id ? "active" : ""}" data-style="${escapeHtml(id)}">${escapeHtml(name)}</button>`));
  $("#styleChips").innerHTML = chips.join("");
  document.querySelectorAll("#styleChips .chip").forEach((b) =>
    b.addEventListener("click", () => { styleFilter = b.dataset.style || null; loadGallery(true); }));
}

function cardHtml(it) {
  const tags = recipeTags(it).slice(0, 3).join(" · ");
  return `<div class="output" data-id="${escapeHtml(it.id)}">
    <img class="out-img" src="${escapeHtml(API + it.file_url)}" alt="" loading="lazy">
    <div class="meta"><b>${escapeHtml(it.style_name)}</b><span>${escapeHtml(it.author)}${tags ? ` · ${escapeHtml(tags)}` : ""}</span></div>
    <div class="ops">
      <button data-remix="${escapeHtml(it.id)}">Remix this →</button>
      <button data-report="${escapeHtml(it.id)}">Report</button>
      ${isAdmin ? `<button data-remove="${escapeHtml(it.id)}">Remove</button>` : ""}
    </div>
  </div>`;
}

function renderGrid(append) {
  const grid = $("#galGrid");
  grid.innerHTML = append ? grid.innerHTML + items.slice(append).map(cardHtml).join("") : items.map(cardHtml).join("");
  $("#galStatus").textContent = total
    ? `Showing ${items.length} of ${total} shared images.`
    : "No public submissions yet — be the first to share one from your dashboard.";
  $("#loadMoreBtn").hidden = items.length >= total;
}

async function loadGallery(reset) {
  if (reset) { items = []; offset = 0; total = 0; }
  const q = new URLSearchParams({ limit: String(LIMIT), offset: String(offset) });
  if (styleFilter) q.set("style", styleFilter);
  const r = await fetch(`${API}/api/gallery?${q}`);
  const d = await r.json().catch(() => ({}));
  const prevLen = items.length;
  items = items.concat(d.items || []);
  total = d.total || 0;
  offset = items.length;
  renderChips();
  renderGrid(prevLen);
}

function remixRecipe(it) {
  const recipe = {};
  if (it.style_id) recipe.style = it.style_id;
  if (it.pose_id) recipe.pose = it.pose_id;
  if (it.scene_id) recipe.scene = it.scene_id;
  if (it.expression_id) recipe.expression = it.expression_id;
  if (it.ratio) recipe.ratio = it.ratio;
  if (it.framing) recipe.framing = it.framing;
  return recipe;
}

function doRemix(it) {
  const recipe = remixRecipe(it);
  try { localStorage.setItem("dv_remix", JSON.stringify(recipe)); } catch { /* private mode */ }
  const q = new URLSearchParams(recipe);
  location.href = `dashboard.html?${q}`;
}

async function doReport(id) {
  if (!loggedIn) {
    if (await showConfirm({ title: "Sign in?", message: "Sign in to report this image?", confirmLabel: "Sign in" })) {
      location.href = "sign-in.html?next=" + encodeURIComponent("gallery.html");
    }
    return;
  }
  const reason = await showPrompt({ title: "Report image", message: "Why are you reporting this image? (optional)", placeholder: "Reason (optional)" });
  if (reason === null) return;
  const r = await fetch(`${API}/api/gallery/${encodeURIComponent(id)}/report`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: reason.trim() || null }),
  });
  await showAlert({ message: r.ok ? "Thanks — we've received your report." : "Couldn't send that report. Please try again." });
}

async function doRemove(id) {
  if (!(await showConfirm({ title: "Remove from gallery?", message: "Remove this image from the public gallery? The owner keeps their own copy.", confirmLabel: "Remove", danger: true }))) return;
  const r = await fetch(`${API}/api/outputs/${encodeURIComponent(id)}/unpublish`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
  });
  if (!r.ok) { await showAlert({ message: "Couldn't remove that image." }); return; }
  closeModal();
  await loadGallery(true);
}

function openModal(it) {
  current = it;
  $("#modalImg").innerHTML = `<img src="${escapeHtml(API + it.file_url)}" alt="">`;
  $("#modalTitle").textContent = it.style_name;
  $("#modalAuthor").textContent = `Shared by ${it.author}`;
  $("#modalTags").innerHTML = recipeTags(it).map((t) => `<span>${escapeHtml(t)}</span>`).join("");
  $("#removeBtn").hidden = !isAdmin;
  $("#detailModal").hidden = false;
}

function closeModal() {
  $("#detailModal").hidden = true;
  current = null;
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) { closeModal(); return; }
  const remix = e.target.closest("[data-remix]");
  if (remix) { const it = items.find((x) => x.id === remix.dataset.remix); if (it) doRemix(it); return; }
  const report = e.target.closest("[data-report]");
  if (report) { doReport(report.dataset.report); return; }
  const remove = e.target.closest("[data-remove]");
  if (remove) { doRemove(remove.dataset.remove); return; }
  const card = e.target.closest("#galGrid .output");
  if (card) { const it = items.find((x) => x.id === card.dataset.id); if (it) openModal(it); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
$("#remixBtn").addEventListener("click", () => { if (current) doRemix(current); });
$("#reportBtn").addEventListener("click", () => { if (current) doReport(current.id); });
$("#removeBtn").addEventListener("click", () => { if (current) doRemove(current.id); });
$("#loadMoreBtn").addEventListener("click", () => loadGallery(false));

(async () => {
  await checkMe();
  await loadGallery(true);
})();
