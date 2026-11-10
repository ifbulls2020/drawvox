// 落地页脚本：查 API 健康状态 + 示例画廊（公开画廊前 8 张，投稿功能 2026-11-10）
const API = "https://api.drawvox.com";

async function checkApi() {
  const el = document.getElementById("apiStatus");
  try {
    const r = await fetch(`${API}/api/health`);
    const data = await r.json();
    el.textContent = data.ok ? "API: online" : "API: unavailable";
  } catch {
    el.textContent = "API: not connected yet";
  }
}

async function renderGallery() {
  const grid = document.getElementById("galleryGrid");
  try {
    const r = await fetch(`${API}/api/gallery?limit=8`);
    const d = await r.json();
    const items = d.items || [];
    if (!items.length) {
      grid.innerHTML = `<p class="muted">No public submissions yet — be the first to share one from your dashboard.</p>`;
      return;
    }
    grid.innerHTML = items.map((it) =>
      `<div class="cell"><a href="gallery.html"><img src="${API + it.file_url}" alt="${it.style_name}" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block"></a></div>`
    ).join("");
    const more = document.createElement("p");
    more.innerHTML = `<a href="gallery.html">See the full public gallery →</a>`;
    grid.after(more);
  } catch {
    grid.innerHTML = `<p class="muted">Gallery couldn't load — <a href="gallery.html">open the public gallery →</a></p>`;
  }
}

checkApi();
renderGallery();
