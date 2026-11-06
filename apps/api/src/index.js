// photo-manga-api · Cloudflare Worker
// 路由先行，业务逻辑按 Phase 2/3 逐步填入。所有密钥从 env（Workers Secret）读。

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      return json({ ok: true, service: "photo-manga-api", ts: Date.now() });
    }

    // Phase 2：登录（邮箱验证码 / Google）、角色与照片（R2 预签名直传）
    if (path.startsWith("/api/auth/")) return json({ error: "not_implemented", phase: 2 }, 501);
    if (path.startsWith("/api/characters")) return json({ error: "not_implemented", phase: 2 }, 501);

    // Phase 2：创建生成任务 → 拼模板（packages/shared/prompt-template）→ 提交 APIMart 异步接口 → 落 D1
    if (path === "/api/jobs" && request.method === "POST") return json({ error: "not_implemented", phase: 2 }, 501);
    if (path.startsWith("/api/jobs/")) return json({ error: "not_implemented", phase: 2 }, 501);

    // Phase 3：Stripe Checkout / Webhook / 点数余额
    if (path.startsWith("/api/billing/")) return json({ error: "not_implemented", phase: 3 }, 501);
    if (path === "/api/stripe/webhook") return json({ error: "not_implemented", phase: 3 }, 501);

    return json({ error: "not_found" }, 404);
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
