// --- Auth guard (Phase 2): the dashboard requires a session cookie. ---
(async () => {
  const API = "https://api.drawvox.com";
  try {
    const r = await fetch(`${API}/api/auth/me`, { credentials: "include" });
    if (!r.ok) throw new Error("unauthorized");
    const { user } = await r.json();
    const nameEl = document.querySelector(".user-name");
    if (nameEl) nameEl.textContent = user.email;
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
    location.href = "sign-in.html";
  }
})();

// DrawVox dashboard — design prototype with mock data.
// Catalog + pricing mirror packages/shared (catalog.js / points.js); wire to the API in Phase 2.

const STYLES = [
  { id: "s092", name: "Big-Head Deadpan Hand-Drawn", type: "detailed", stages: 1 },
  { id: "s108", name: "Fine-Line Emotional Sketch", type: "line", stages: 2 },
  { id: "s084", name: "Quiet Low-Saturation Editorial", type: "flat", stages: 2 },
  { id: "s091", name: "Classic Rounded Manga", type: "detailed", stages: 1 },
  { id: "s085", name: "Minimal Fashion Line Figure", type: "line", stages: 1 },
  { id: "s086", name: "Cool Monochrome Minimal Figure", type: "line", stages: 1 },
  { id: "s088", name: "Airy Watercolor Figure", type: "detailed", stages: 1 },
  { id: "s090", name: "Folklore Ink Cartoon", type: "detailed", stages: 1 },
  { id: "s001", name: "Silly Daily Doodle", type: "flat", stages: 1 },
  { id: "s003", name: "Fine-Line Urban Vignette", type: "line", stages: 1 },
];

const POSE_GROUPS = {
  Standing: ["Front stand", "Three-quarter stand", "Hands in pockets", "Walking"],
  Sitting: ["Chair sit", "Floor side-sit", "Steps sit", "Cross-legged sit"],
  Everyday: ["Wave hello", "Thumbs up", "Arms crossed", "Chin rest"],
  "With props": ["Holding coffee", "Holding a book", "Headphones on", "Phone selfie angle"],
  Mood: ["Looking back", "Stretching", "Leaning on wall", "Wind in hair, gazing away"],
};

const OUTFITS = [
  "Keep my clothes", "Let the style decide",
  "Casual 1", "Casual 2", "Casual 3", "Campus 1", "Campus 2",
  "Street 1", "Street 2", "Formal 1", "Formal 2",
  "Traditional 1", "Traditional 2", "Seasonal 1",
];

const CHARACTERS = [
  { name: "Yuki", type: "detailed", slots: { front: true, side: true, full: false } },
  { name: "Alex", type: "flat", slots: { front: true, side: true, full: true } },
];

const POINTS = { standard: 2, extraStage: 2, hd: 8 }; // draft — pending billing calibration

const state = {
  character: "Yuki",
  style: STYLES[0],
  pose: "Front stand",
  outfit: "Keep my clothes",
  framing: "bust",
  tier: "standard",
};

const typeClass = (t) => (t === "detailed" ? "t-detail" : t === "line" ? "t-line" : "t-flat");
const $ = (s) => document.querySelector(s);

/* ---------- view switching ---------- */
const TITLES = { overview: "Overview", create: "Create", characters: "My Characters", gallery: "My Gallery", credits: "Credits & Plan", settings: "Settings" };
function goto(view) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === view));
  $("#viewTitle").textContent = TITLES[view];
  window.scrollTo({ top: 0 });
}
document.querySelectorAll(".nav-item").forEach((n) => n.addEventListener("click", () => goto(n.dataset.view)));
document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => goto(b.dataset.goto)));

/* ---------- characters ---------- */
function renderCharacters() {
  $("#charChips").innerHTML =
    CHARACTERS.map((c) => `<button class="chip ${state.character === c.name ? "active" : ""}" data-char="${c.name}">${c.name}</button>`).join("") +
    `<button class="chip dashed" data-goto="characters">+ New character · 10 credits</button>`;
  document.querySelectorAll("#charChips [data-char]").forEach((b) =>
    b.addEventListener("click", () => { state.character = b.dataset.char; renderCharacters(); renderSummary(); }));
  document.querySelectorAll('#charChips [data-goto]').forEach((b) => b.addEventListener("click", () => goto(b.dataset.goto)));

  $("#charGrid").innerHTML = CHARACTERS.map((c) => `
    <div class="char-card">
      <div class="thumb ${typeClass(c.type)}">${c.name[0]}</div>
      <div>
        <b>${c.name}</b>
        <div class="slot-status">
          Front face <span class="${c.slots.front ? "ok" : ""}">${c.slots.front ? "✓" : "—"}</span> ·
          Side <span class="${c.slots.side ? "ok" : ""}">${c.slots.side ? "✓" : "—"}</span> ·
          Full body <span class="${c.slots.full ? "ok" : ""}">${c.slots.full ? "✓" : "missing"}</span>
        </div>
        <div class="slot-status">Identity anchor ready</div>
      </div>
    </div>`).join("");
}

/* ---------- styles / poses / outfits ---------- */
function renderStyles() {
  $("#styleGrid").innerHTML = STYLES.map((s) => `
    <button class="style-tile ${state.style.id === s.id ? "active" : ""}" data-style="${s.id}">
      <div class="art ${typeClass(s.type)}">${s.id.slice(1)}</div>
      <div class="s-meta"><b>${s.name}</b>
        <span class="tag">${s.type}</span>${s.stages > 1 ? '<span class="tag stages">two-stage</span>' : ""}
      </div>
    </button>`).join("");
  document.querySelectorAll("[data-style]").forEach((b) =>
    b.addEventListener("click", () => { state.style = STYLES.find((s) => s.id === b.dataset.style); renderStyles(); renderSummary(); }));
}

function renderPoses() {
  $("#poseGroups").innerHTML = Object.entries(POSE_GROUPS).map(([group, poses]) => `
    <div class="pose-group"><div class="g-name">${group}</div>
      <div class="chip-row">${poses.map((p) => `<button class="chip ${state.pose === p ? "active" : ""}" data-pose="${p}">${p}</button>`).join("")}</div>
    </div>`).join("");
  document.querySelectorAll("[data-pose]").forEach((b) =>
    b.addEventListener("click", () => { state.pose = b.dataset.pose; renderPoses(); renderSummary(); }));
}

function renderOutfits() {
  $("#outfitChips").innerHTML = OUTFITS.map((o) =>
    `<button class="chip ${state.outfit === o ? "active" : ""}" data-outfit="${o}">${o}</button>`).join("");
  document.querySelectorAll("[data-outfit]").forEach((b) =>
    b.addEventListener("click", () => { state.outfit = b.dataset.outfit; renderOutfits(); renderSummary(); }));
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
  if (state.tier === "hd") return { total: POINTS.hd, note: "HD final · sunburst quality · 1 generation call" };
  const total = POINTS.standard + (state.style.stages > 1 ? POINTS.extraStage : 0);
  return { total, note: state.style.stages > 1 ? "Two-stage style · 2 generation calls" : "One-stage style · 1 generation call" };
}
function renderSummary() {
  $("#sumCharacter").textContent = state.character;
  $("#sumStyle").textContent = state.style.name;
  $("#sumPose").textContent = state.pose;
  $("#sumOutfit").textContent = state.outfit;
  $("#sumFraming").textContent = state.framing === "bust" ? "Bust / upper body" : "Full body";
  $("#sumTier").textContent = state.tier === "hd" ? "HD final" : "Standard";
  const c = cost();
  $("#sumCost").textContent = c.total;
  $("#sumNote").textContent = c.note;
}

/* ---------- outputs (mock) ---------- */
const OUTPUTS = [
  { style: STYLES[0], pose: "Front stand", when: "2h ago" },
  { style: STYLES[2], pose: "Leaning on wall", when: "3h ago" },
  { style: STYLES[7], pose: "Holding coffee", when: "Yesterday" },
  { style: STYLES[1], pose: "Chin rest", when: "Yesterday" },
  { style: STYLES[8], pose: "Wave hello", when: "Nov 5" },
  { style: STYLES[3], pose: "Walking", when: "Nov 5" },
];
function outputCard(o) {
  return `<div class="output">
    <div class="art ${typeClass(o.style.type)}">${o.style.id.slice(1)}</div>
    <div class="meta"><b>${o.style.name}</b><span>${o.pose} · ${o.when}</span></div>
    <div class="ops"><button>Download HD</button><button>Re-roll</button></div>
  </div>`;
}
$("#recentOutputs").innerHTML = OUTPUTS.slice(0, 4).map(outputCard).join("");
$("#galleryOutputs").innerHTML = OUTPUTS.map(outputCard).join("");

/* ---------- generate (prototype feedback) ---------- */
$("#generateBtn").addEventListener("click", () => {
  const btn = $("#generateBtn");
  btn.textContent = "Queued ✓ — we’ll email you when it’s ready";
  btn.disabled = true;
  setTimeout(() => goto("overview"), 900);
});

/* ---------- init ---------- */
renderCharacters();
renderStyles();
renderPoses();
renderOutfits();
bindSegmented("framingSeg", "framing");
bindSegmented("tierSeg", "tier");
renderSummary();
