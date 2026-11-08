// drawvox-api · Cloudflare Worker
// 登录：邮箱验证码（Resend 发送）+ D1 会话（令牌只存哈希）。
// 防滥用：验证码 10 分钟过期 / 最多试 5 次 / 同邮箱 60 秒冷却 + 每小时 5 次 /
//         同 IP 每小时 10 次 / 全站每天 90 次（卡 Resend 免费版 100 封/天）。
// 密钥从 env（Workers Secret）读：RESEND_API_KEY（未配置时发码接口返回 email_not_configured）。

const ALLOWED_ORIGINS = new Set([
  "https://drawvox.com",
  "https://www.drawvox.com",
  "https://drawvox.pages.dev",
]);
const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_CODE_ATTEMPTS = 5;

// ---- Phase 2 2a: 角色与照片 ----
// 内测积分（设计 §0）：新用户注册赠 30 分（够建 1 个角色 + 10 次标准生成），
// Phase 3 上线 starter pack 后关闭赠送。
const BETA_GRANT_POINTS = 30;
const CREATE_CHARACTER_POINTS = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_EXT_BY_TYPE = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const VALID_SLOTS = new Set(["front", "side", "full"]);

// 目录数据：packages/shared/catalog.js 的内联副本（Worker 以单文件部署，无打包步骤，
// 不能 import 共享包）。改目录时两边同步。
const CATALOG = {
  styles: [
    { id: "s092", source: "092", name_en: "Big-Head Deadpan Hand-Drawn", type: "detailed", stages: 1, needsRefImage: true, tested: "male" },
    { id: "s108", source: "108", name_en: "Fine-Line Emotional Sketch", type: "line", stages: 2, needsRefImage: true, tested: "female" },
    { id: "s084", source: "084", name_en: "Quiet Low-Saturation Editorial", type: "flat", stages: 2, needsRefImage: true, tested: "female" },
    { id: "s091", source: "091", name_en: "Classic Rounded Manga", type: "detailed", stages: 1, needsRefImage: true, tested: null },
    { id: "s085", source: "085", name_en: "Minimal Fashion Line Figure", type: "line", stages: 1, needsRefImage: true, tested: null },
    { id: "s086", source: "086", name_en: "Cool Monochrome Minimal Figure", type: "line/flat", stages: 1, needsRefImage: true, tested: null },
    { id: "s088", source: "088", name_en: "Airy Watercolor Figure", type: "detailed", stages: 1, needsRefImage: true, tested: null },
    { id: "s090", source: "090", name_en: "Folklore Ink Cartoon", type: "detailed", stages: 1, needsRefImage: true, tested: null },
    { id: "s001", source: "001", name_en: "Silly Daily Doodle", type: "flat", stages: 1, needsRefImage: false, tested: null },
    { id: "s003", source: "003", name_en: "Fine-Line Urban Vignette", type: "line", stages: 1, needsRefImage: true, tested: null },
  ],
  style_backups: ["089", "002", "006", "124"],
  pose_groups: {
    standing: ["front-stand", "three-quarter-stand", "hands-in-pockets", "walking"],
    sitting: ["chair-sit", "floor-side-sit", "steps-sit", "cross-legged-sit"],
    daily: ["wave-hello", "thumbs-up", "arms-crossed", "chin-rest"],
    props: ["holding-coffee", "holding-book", "headphones", "phone-selfie"],
    mood: ["looking-back", "stretching", "leaning-wall", "wind-hair-gaze"],
  },
  outfit_slots: [
    { id: "casual-1", group: "daily casual" }, { id: "casual-2", group: "daily casual" }, { id: "casual-3", group: "daily casual" },
    { id: "campus-1", group: "campus" }, { id: "campus-2", group: "campus" },
    { id: "street-1", group: "street" }, { id: "street-2", group: "street" },
    { id: "formal-1", group: "formal" }, { id: "formal-2", group: "formal" },
    { id: "traditional-1", group: "traditional" }, { id: "traditional-2", group: "traditional" },
    { id: "seasonal-1", group: "seasonal" },
  ],
  outfit_defaults: [
    { id: "own-clothes", name_en: "Keep the clothes from my photo" },
    { id: "style-decides", name_en: "Let the style decide" },
  ],
};

const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders },
  });

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      Vary: "Origin",
    };
  }
  return {};
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const newId = () => crypto.randomUUID();
const now = () => Date.now();

function sessionCookie(token, maxAgeSec) {
  return `dv_session=${token}; Domain=.drawvox.com; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function readSessionToken(request) {
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(/(?:^|;\s*)dv_session=([^;]+)/);
  return m ? m[1] : null;
}

async function getSessionUser(env, request) {
  const token = readSessionToken(request);
  if (!token) return null;
  const id = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.expires_at AS expires_at, u.id AS user_id, u.email AS email
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).bind(id).first();
  if (!row || row.expires_at < now()) return null;
  return { id: row.user_id, email: row.email };
}

async function countCodes(env, where, param, sinceMs) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auth_codes WHERE ${where} AND created_at > ?`
  ).bind(param, sinceMs).first();
  return row ? row.n : 0;
}

async function requestCode(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return { data: { error: "invalid_email" }, status: 400 };
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const t = now();

  // 限流（先查后写，超限直接 429）
  if (await countCodes(env, "email = ?", email, t - 60 * 1000) >= 1)
    return { data: { error: "rate_limited", retry_after_sec: 60 }, status: 429 };
  if (await countCodes(env, "email = ?", email, t - 3600 * 1000) >= 5)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countCodes(env, "ip = ?", ip, t - 3600 * 1000) >= 10)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countCodes(env, "1 = 1 AND ? != ''", "x", t - 24 * 3600 * 1000) >= 90)
    return { data: { error: "daily_cap_reached" }, status: 429 };

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  const codeHash = await sha256Hex(`${code}:${email}`);
  await env.DB.prepare(
    `INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(newId(), email, codeHash, ip, t, t + CODE_TTL_MS).run();

  if (!env.RESEND_API_KEY) {
    return { data: { error: "email_not_configured" }, status: 503 };
  }
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: "DrawVox <login@drawvox.com>",
      to: [email],
      subject: "Your DrawVox sign-in code",
      text: `Your DrawVox sign-in code is ${code}. It expires in 10 minutes.\nIf you didn't request this, you can ignore this email.`,
    }),
  });
  if (!resp.ok) return { data: { error: "email_send_failed" }, status: 502 };
  return { data: { ok: true, expires_in_sec: CODE_TTL_MS / 1000 }, status: 200 };
}

async function verifyCode(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const code = String(body.code || "").trim();
  if (!email || !/^\d{6}$/.test(code)) return { data: { error: "invalid_input" }, status: 400 };

  const row = await env.DB.prepare(
    `SELECT * FROM auth_codes WHERE email = ? AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`
  ).bind(email).first();
  if (!row) return { data: { error: "code_not_found" }, status: 400 };
  if (row.expires_at < now()) return { data: { error: "code_expired" }, status: 400 };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { data: { error: "too_many_attempts" }, status: 429 };

  const candidate = await sha256Hex(`${code}:${email}`);
  if (candidate !== row.code_hash) {
    await env.DB.prepare(`UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?`).bind(row.id).run();
    return { data: { error: "code_mismatch", attempts_left: MAX_CODE_ATTEMPTS - row.attempts - 1 }, status: 400 };
  }

  await env.DB.prepare(`UPDATE auth_codes SET consumed_at = ? WHERE id = ?`).bind(now(), row.id).run();

  let user = await env.DB.prepare(`SELECT id, email FROM users WHERE email = ?`).bind(email).first();
  if (!user) {
    user = { id: newId(), email };
    const t0 = now();
    // 新用户：建用户行 + 内测赠送 30 积分，同一批写入（设计 §0）。
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)`).bind(user.id, email, t0),
      env.DB.prepare(
        `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
         VALUES (?, ?, ?, 'beta_grant', NULL, NULL, ?, ?)`
      ).bind(newId(), user.id, BETA_GRANT_POINTS, BETA_GRANT_POINTS, t0),
    ]);
  }

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const t = now();
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(tokenHash, user.id, t, t + SESSION_TTL_MS, t).run();

  return {
    data: { ok: true, user: { id: user.id, email: user.email } },
    status: 200,
    headers: { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000) },
  };
}

async function logout(request, env) {
  const token = readSessionToken(request);
  if (token) {
    const id = await sha256Hex(token);
    await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(id).run();
  }
  return { data: { ok: true }, status: 200, headers: { "Set-Cookie": sessionCookie("", 0) } };
}

// ---- Phase 2 2a: 积分 / 角色 / 照片 ----

async function getBalance(env, userId) {
  const row = await env.DB.prepare(
    `SELECT balance_after FROM credit_ledger WHERE user_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  ).bind(userId).first();
  return row ? row.balance_after : 0;
}

function publicCharacter(row, slots) {
  return {
    id: row.id,
    name: row.name,
    created_at: row.created_at,
    slots: { front: !!slots.front, side: !!slots.side, full: !!slots.full },
    anchor_ready: !!row.anchor_key,
  };
}

async function listCharacters(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT c.id AS id, c.name AS name, c.anchor_key AS anchor_key, c.created_at AS created_at,
            p.slot AS slot
       FROM characters c LEFT JOIN photos p ON p.character_id = c.id
      WHERE c.user_id = ? AND c.deleted_at IS NULL
      ORDER BY c.created_at DESC, c.rowid DESC`
  ).bind(user.id).all();
  const byId = new Map();
  for (const r of results || []) {
    if (!byId.has(r.id)) byId.set(r.id, { row: r, slots: {} });
    if (r.slot) byId.get(r.id).slots[r.slot] = true;
  }
  return {
    data: { characters: [...byId.values()].map(({ row, slots }) => publicCharacter(row, slots)) },
    status: 200,
  };
}

async function createCharacter(request, env, user) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const name = String(body.name || "").trim();
  if (!name || name.length > 100) return { data: { error: "invalid_name" }, status: 400 };

  const balance = await getBalance(env, user.id);
  if (balance < CREATE_CHARACTER_POINTS) {
    return { data: { error: "insufficient_points", balance, required: CREATE_CHARACTER_POINTS }, status: 402 };
  }
  const charId = newId();
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO characters (id, user_id, name, created_at) VALUES (?, ?, ?, ?)`)
      .bind(charId, user.id, name, t),
    env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       VALUES (?, ?, ?, 'create_character', NULL, NULL, ?, ?)`
    ).bind(newId(), user.id, -CREATE_CHARACTER_POINTS, balance - CREATE_CHARACTER_POINTS, t),
  ]);
  return {
    data: {
      character: { id: charId, name, created_at: t, slots: { front: false, side: false, full: false }, anchor_ready: false },
      balance: balance - CREATE_CHARACTER_POINTS,
    },
    status: 201,
  };
}

async function getOwnCharacter(env, user, charId) {
  return env.DB.prepare(
    `SELECT * FROM characters WHERE id = ? AND user_id = ? AND deleted_at IS NULL`
  ).bind(charId, user.id).first();
}

async function uploadPhoto(request, env, user, charId) {
  const character = await getOwnCharacter(env, user, charId);
  if (!character) return { data: { error: "not_found" }, status: 404 };

  let form;
  try { form = await request.formData(); } catch { return { data: { error: "bad_file" }, status: 400 }; }
  const slot = String(form.get("slot") || "");
  if (!VALID_SLOTS.has(slot)) return { data: { error: "invalid_slot" }, status: 400 };
  const file = form.get("file");
  if (!file || typeof file !== "object" || typeof file.size !== "number") {
    return { data: { error: "bad_file" }, status: 400 };
  }
  const ext = PHOTO_EXT_BY_TYPE[file.type];
  if (!ext || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    return { data: { error: "bad_file" }, status: 400 };
  }

  const key = `users/${user.id}/characters/${charId}/${slot}.${ext}`;
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: file.type } });

  const t = now();
  const existing = await env.DB.prepare(
    `SELECT id FROM photos WHERE character_id = ? AND slot = ?`
  ).bind(charId, slot).first();
  if (existing) {
    await env.DB.prepare(`UPDATE photos SET r2_key = ?, created_at = ? WHERE id = ?`).bind(key, t, existing.id).run();
    return { data: { photo: { id: existing.id, character_id: charId, slot, r2_key: key, created_at: t } }, status: 201 };
  }
  const photoId = newId();
  await env.DB.prepare(
    `INSERT INTO photos (id, character_id, slot, r2_key, created_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(photoId, charId, slot, key, t).run();
  return { data: { photo: { id: photoId, character_id: charId, slot, r2_key: key, created_at: t } }, status: 201 };
}

async function deleteCharacter(env, user, charId) {
  const character = await getOwnCharacter(env, user, charId);
  if (!character) return { data: { error: "not_found" }, status: 404 };

  const { results } = await env.DB.prepare(
    `SELECT r2_key FROM photos WHERE character_id = ?`
  ).bind(charId).all();
  const keys = (results || []).map((r) => r.r2_key);
  if (character.anchor_key) keys.push(character.anchor_key);
  await Promise.all(keys.map((k) => env.BUCKET.delete(k)));
  await env.DB.prepare(`UPDATE characters SET deleted_at = ? WHERE id = ?`).bind(now(), charId).run();
  return { data: { ok: true }, status: 200 };
}

async function getBillingBalance(env, user) {
  const balance = await getBalance(env, user.id);
  const { results } = await env.DB.prepare(
    `SELECT id, delta, reason, job_id, balance_after, created_at FROM credit_ledger
      WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20`
  ).bind(user.id).all();
  return { data: { balance, ledger: results || [] }, status: 200 };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const cors = corsHeaders(request);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const reply = (data, status = 200, extra = {}) => json(data, status, { ...cors, ...extra });

    if (path === "/api/health") {
      return reply({ ok: true, service: "drawvox-api", ts: Date.now() });
    }

    // ---- 登录 ----
    if (path === "/api/auth/request-code" && request.method === "POST") {
      const r = await requestCode(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/verify" && request.method === "POST") {
      const r = await verifyCode(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/me" && request.method === "GET") {
      const user = await getSessionUser(env, request);
      if (!user) return reply({ error: "unauthorized" }, 401);
      return reply({ user });
    }
    if (path === "/api/auth/logout" && request.method === "POST") {
      const r = await logout(request, env);
      return reply(r.data, r.status, r.headers || {});
    }

    // ---- 以下业务接口必须先登录 ----
    const needsAuth =
      path.startsWith("/api/characters") ||
      path.startsWith("/api/jobs") ||
      path.startsWith("/api/billing/") ||
      path === "/api/catalog" ||
      path === "/api/stripe/webhook";
    if (needsAuth) {
      if (path === "/api/stripe/webhook") return reply({ error: "not_implemented", phase: 3 }, 501);
      const user = await getSessionUser(env, request);
      if (!user) return reply({ error: "unauthorized" }, 401);

      // Phase 2 2a：角色与照片 + 目录 + 余额只读
      if (path === "/api/catalog" && request.method === "GET") return reply(CATALOG);
      if (path === "/api/billing/balance" && request.method === "GET") {
        const r = await getBillingBalance(env, user);
        return reply(r.data, r.status);
      }
      const parts = path.split("/");
      if (parts[1] === "api" && parts[2] === "characters") {
        if (parts.length === 3 && request.method === "POST") {
          const r = await createCharacter(request, env, user);
          return reply(r.data, r.status);
        }
        if (parts.length === 3 && request.method === "GET") {
          const r = await listCharacters(env, user);
          return reply(r.data, r.status);
        }
        if (parts.length === 5 && parts[4] === "photos" && request.method === "POST") {
          const r = await uploadPhoto(request, env, user, parts[3]);
          return reply(r.data, r.status);
        }
        if (parts.length === 4 && request.method === "DELETE") {
          const r = await deleteCharacter(env, user, parts[3]);
          return reply(r.data, r.status);
        }
        return reply({ error: "not_found" }, 404);
      }
      if (path.startsWith("/api/jobs")) return reply({ error: "not_implemented", phase: 2 }, 501);
      if (path.startsWith("/api/billing/")) return reply({ error: "not_implemented", phase: 3 }, 501);
    }

    return reply({ error: "not_found" }, 404);
  },

  // Cron（每分钟）：扫 D1 中 status=running 的任务 → 查 APIMart → 完成则转存 R2 + 更新状态 + Resend 发完成邮件
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pollApimartJobs(env));
  },
};

async function pollApimartJobs(env) {
  if (!env.DB || !env.APIMART_API_KEY) return; // 未接线时静默跳过
  // TODO Phase 2：实现轮询与回图转存
}
