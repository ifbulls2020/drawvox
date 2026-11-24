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

function cardHtml(it) {
  // Image only on the gallery grid — no title, author, tags or buttons.
  // Clicking the image still opens the detail modal (document click
  // handler on #galGrid .output), where Remix / Share / Download live.
  return `<div class="output" data-id="${escapeHtml(it.id)}">
    <img class="out-img" src="${escapeHtml(API + it.file_url)}" alt="" loading="lazy">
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

let loading = false;

async function loadGallery(reset) {
  if (loading) return;
  loading = true;
  const btn = $("#loadMoreBtn");
  btn.disabled = true;
  btn.textContent = "Loading…";
  try {
    if (reset) { items = []; offset = 0; total = 0; }
    const q = new URLSearchParams({ limit: String(LIMIT), offset: String(offset) });
    const r = await fetch(`${API}/api/gallery?${q}`);
    const d = await r.json().catch(() => ({}));
    const prevLen = items.length;
    items = items.concat(d.items || []);
    total = d.total || 0;
    offset = items.length;
    renderGrid(prevLen);
  } finally {
    loading = false;
    btn.disabled = false;
    btn.textContent = "Load more";
  }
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

function galleryShareOpts(it) {
  return {
    title: it.style_name,
    text: `${it.style_name} — made with DrawVox`,
    deepLink: (() => { const u = new URL(location.href); u.searchParams.set("img", it.id); return u.href; })(),
    photoUrl: API + it.file_url,
    fileUrl: it.file_url,
    filenameBase: `drawvox-${it.id}`,
    unpublished: false,
  };
}

function setDeepLink(id) {
  const u = new URL(location.href);
  if (id) u.searchParams.set("img", id);
  else u.searchParams.delete("img");
  history.replaceState(null, "", u);
}

function openModal(it) {
  current = it;
  $("#modalImg").innerHTML = `<img src="${escapeHtml(API + it.file_url)}" alt="">`;
  $("#modalTitle").textContent = it.style_name;
  $("#modalAuthor").textContent = `Shared by ${it.author}`;
  $("#modalTags").innerHTML = recipeTags(it).map((t) => `<span>${escapeHtml(t)}</span>`).join("");
  $("#removeBtn").hidden = !isAdmin;
  $("#detailModal").hidden = false;
  setDeepLink(it.id);
  DVShare.bindImageMenu($("#modalImg img"), galleryShareOpts(it));
}

function closeModal() {
  $("#detailModal").hidden = true;
  current = null;
  setDeepLink(null);
}

// Deep link (?img=<submission id>): the item may sit past the first page,
// so keep loading pages until it shows up, the list ends, or 8 pages pass.
async function openDeepLink(id) {
  let found = items.find((x) => x.id === id);
  let pages = 0;
  while (!found && items.length < total && pages < 8) {
    pages++;
    await loadGallery(false);
    found = items.find((x) => x.id === id);
  }
  if (found) openModal(found);
  else $("#galStatus").textContent = "That image isn't in the public gallery anymore.";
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
$("#shareBtn").addEventListener("click", (e) => { if (current) DVShare.openShareMenu(e.currentTarget, galleryShareOpts(current)); });
$("#downloadBtn").addEventListener("click", async () => {
  if (!current) return;
  const btn = $("#downloadBtn");
  btn.disabled = true;
  try { await DVShare.downloadImage(current.file_url, `drawvox-${current.id}`); }
  catch (err) { await showAlert({ message: DVShare.downloadErrorMessage(err) }); }
  btn.disabled = false;
});
$("#reportBtn").addEventListener("click", () => { if (current) doReport(current.id); });
$("#removeBtn").addEventListener("click", () => { if (current) doRemove(current.id); });
$("#loadMoreBtn").addEventListener("click", () => loadGallery(false));

// Infinite scroll: when the Load more button scrolls near the viewport
// (600px head start), load the next page automatically. The button stays
// clickable as a fallback. The loading guard in loadGallery prevents
// double-fetch when the observer fires repeatedly.
const io = new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && items.length < total) loadGallery(false);
}, { rootMargin: "600px" });
io.observe($("#loadMoreBtn"));

(async () => {
  await checkMe();
  await loadGallery(true);
  const deepId = new URLSearchParams(location.search).get("img");
  if (deepId) await openDeepLink(deepId);
})();
