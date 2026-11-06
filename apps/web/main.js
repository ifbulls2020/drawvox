// 落地页脚本：查 API 健康状态 + 占位画廊格（Phase 2 换成真实样例数据）
// 生产环境把 API_BASE 改成同域 /api 或 api 子域名
const API_BASE = "";

async function checkApi() {
  const el = document.getElementById("apiStatus");
  try {
    const r = await fetch(`${API_BASE}/api/health`);
    const data = await r.json();
    el.textContent = data.ok ? "API: online" : "API: unavailable";
  } catch {
    el.textContent = "API: not connected yet";
  }
}

function renderGalleryPlaceholders() {
  const grid = document.getElementById("galleryGrid");
  for (let i = 1; i <= 10; i++) {
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.textContent = `Style ${String(i).padStart(2, "0")}`;
    grid.appendChild(cell);
  }
}

checkApi();
renderGalleryPlaceholders();
