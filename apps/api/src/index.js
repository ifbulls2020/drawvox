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
    await env.DB.prepare(`INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)`).bind(user.id, email, now()).run();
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

    // ---- 以下业务接口必须先登录（Phase 2/3 逻辑逐步填入）----
    const needsAuth =
      path.startsWith("/api/characters") ||
      path.startsWith("/api/jobs") ||
      path.startsWith("/api/billing/") ||
      path === "/api/stripe/webhook";
    if (needsAuth) {
      if (path === "/api/stripe/webhook") return reply({ error: "not_implemented", phase: 3 }, 501);
      const user = await getSessionUser(env, request);
      if (!user) return reply({ error: "unauthorized" }, 401);
      if (path.startsWith("/api/characters")) return reply({ error: "not_implemented", phase: 2 }, 501);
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
