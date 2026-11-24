// DrawVox sign-in — email code (default) + password login + register +
// forgot-password, against the API worker.
const API = "https://api.drawvox.com";

const ERRORS = {
  invalid_email: "That email address doesn't look right.",
  invalid_password: "Password must be at least 10 characters and not a commonly used password.",
  rate_limited: "Too many tries. Please wait a bit and try again.",
  daily_cap_reached: "We've hit today's email limit. Please try again tomorrow.",
  email_not_configured: "Email sign-in isn't switched on yet. Please check back soon.",
  email_send_failed: "We couldn't send the email. Please try again.",
  invalid_credentials: "That email and password don't match. Check them and try again.",
  turnstile_required: "Please complete the security check, then try again.",
  turnstile_failed: "The security check didn't pass — please try again.",
  current_password_wrong: "Your current password doesn't match.",
  code_not_found: "No code is waiting for this email. Request a new one.",
  code_expired: "That code has expired. Request a new one.",
  code_mismatch: "That code doesn't match.",
  too_many_attempts: "Too many wrong tries. Request a new code.",
  invalid_input: "Enter the 6-digit code from your email.",
  google_denied: "Google sign-in was cancelled. You can try again or use an email code.",
  google_state: "That Google sign-in expired or doesn't match — please try again.",
  google_email_unverified: "That Google account's email isn't verified. Verify it with Google first, or use an email code.",
  google_not_configured: "Google sign-in isn't switched on yet. Please use an email code for now.",
  google_failed: "Google sign-in didn't go through. Please try again or use an email code.",
};

function say(el, key, ok = false) {
  el.textContent = ERRORS[key] || key || "";
  el.className = "msg " + (ok ? "ok" : "error");
}

function sayText(el, text, ok = false) {
  el.textContent = text || "";
  el.className = "msg " + (ok ? "ok" : "error");
}

async function post(path, body) {
  const r = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

// ---- Turnstile 人机验证（2026-11-12，P0-1 / P0-3 / P1-5）----
// 服务端通过 GET /api/config 下发站点 key；未下发时不渲染、不传 token，
// 注册/发码/登录流程与原来完全一致。widget 用显式渲染（render=explicit），
// 每个表单一个容器，token 由回调保存；提交失败后重置该 widget。
let turnstileSiteKey = null;
let turnstileReady = null;
const turnstileWidgets = {}; // containerId -> widgetId
const turnstileTokens = {}; // containerId -> latest token

function loadTurnstile() {
  if (!turnstileSiteKey || window.turnstile) return Promise.resolve();
  if (turnstileReady) return turnstileReady;
  turnstileReady = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => resolve(); // 脚本加载失败也不阻塞登录
    document.head.appendChild(s);
  });
  return turnstileReady;
}

async function renderTurnstile(containerId) {
  if (!turnstileSiteKey || turnstileWidgets[containerId] != null) return;
  const el = document.getElementById(containerId);
  if (!el) return;
  await loadTurnstile();
  if (!window.turnstile) return;
  turnstileWidgets[containerId] = window.turnstile.render(el, {
    sitekey: turnstileSiteKey,
    callback: (token) => { turnstileTokens[containerId] = token; },
    "expired-callback": () => { turnstileTokens[containerId] = ""; },
    "error-callback": () => { turnstileTokens[containerId] = ""; },
  });
}

function turnstileToken(containerId) {
  return turnstileTokens[containerId] || "";
}

function resetTurnstile(containerId) {
  if (window.turnstile && turnstileWidgets[containerId] != null) {
    window.turnstile.reset(turnstileWidgets[containerId]);
  }
  turnstileTokens[containerId] = "";
}

// 启动时读一次配置；有站点 key 才渲染验证框。
(async () => {
  try {
    const r = await fetch(`${API}/api/config`);
    const data = await r.json();
    if (data && data.turnstile_site_key) {
      turnstileSiteKey = data.turnstile_site_key;
      renderTurnstile("tsEmail");
    }
  } catch { /* 配置读不到就当没配人机验证 */ }
})();

// After login, return to where the user came from (e.g. a gallery "Remix"
// link) instead of always landing on the dashboard.
function goNext() {
  const next = new URLSearchParams(location.search).get("next");
  location.href = (next && next.startsWith("/") && !next.startsWith("//")) ? next : "dashboard.html";
}

// ---- view switching ----
const VIEWS = {
  email: { form: "emailForm", title: "Sign in", sub: "We email you a 6-digit code — no password to remember. New here? Signing in creates your account." },
  code: { form: "codeForm", title: "Sign in", sub: "Enter the 6-digit code we emailed you." },
  password: { form: "passwordForm", title: "Sign in with password", sub: "Use the password on your account." },
  register: { form: "registerForm", title: "Create account", sub: "Pick a password — we'll email you a code to confirm it's really you." },
  resetEmail: { form: "resetEmailForm", title: "Reset password", sub: "We'll email you a 6-digit reset code." },
  resetCode: { form: "resetCodeForm", title: "Reset password", sub: "Enter the code and choose a new password." },
};
const $ = (id) => document.getElementById(id);
let currentEmail = "";
let codeBack = "email"; // which view the code form's "back" returns to

function show(view) {
  for (const key of Object.keys(VIEWS)) $(VIEWS[key].form).hidden = key !== view;
  $("viewTitle").textContent = VIEWS[view].title;
  $("viewSub").textContent = VIEWS[view].sub;
  // 切到哪个视图，就渲染该视图的验证框（隐藏容器里渲染可能失败，所以按需渲染）。
  if (view === "register") renderTurnstile("tsRegister");
  if (view === "email") renderTurnstile("tsEmail");
  if (view === "resetEmail") renderTurnstile("tsReset");
}

// ---- email code flow (default, unchanged behaviour) ----
$("emailForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  say($("emailMsg"), "");
  const btn = $("sendBtn");
  btn.disabled = true;
  try {
    const { ok, data } = await post("/api/auth/request-code", { email: $("email").value, turnstile_token: turnstileToken("tsEmail") });
    if (!ok) {
      if (data.error === "turnstile_failed" || data.error === "turnstile_required") resetTurnstile("tsEmail");
      return say($("emailMsg"), data.error || "email_send_failed");
    }
    currentEmail = $("email").value.trim().toLowerCase();
    codeBack = "email";
    show("code");
    sayText($("codeMsg"), `Code sent to ${currentEmail} — it expires in 10 minutes.`, true);
    $("code").focus();
  } catch {
    say($("emailMsg"), "email_send_failed");
  } finally {
    btn.disabled = false;
  }
});

$("codeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  say($("codeMsg"), "");
  const btn = $("verifyBtn");
  btn.disabled = true;
  try {
    const { ok, data } = await post("/api/auth/verify", { email: currentEmail, code: $("code").value });
    if (!ok) {
      const extra = data.attempts_left != null ? ` ${data.attempts_left} tries left.` : "";
      sayText($("codeMsg"), (ERRORS[data.error] || "Something went wrong.") + extra);
      return;
    }
    goNext();
  } catch {
    say($("codeMsg"), "email_send_failed");
  } finally {
    btn.disabled = false;
  }
});

// ---- Google sign-in: the button navigates to the Worker, which 302s to
// Google; on the way back the Worker signs the user in and redirects here.
// Google 侧回来的错误用 ?error= 带回，显示在默认视图的提示行里。
$("googleBtn").addEventListener("click", () => {
  const next = new URLSearchParams(location.search).get("next");
  const qs = next && next.startsWith("/") && !next.startsWith("//")
    ? "?next=" + encodeURIComponent(next) : "";
  location.href = `${API}/api/auth/google/start${qs}`;
});

const googleError = new URLSearchParams(location.search).get("error");
if (googleError && googleError.startsWith("google_")) say($("emailMsg"), googleError);

$("backBtn").addEventListener("click", () => show(codeBack));

// ---- password sign-in ----
$("toPasswordBtn").addEventListener("click", () => show("password"));
$("pwBackBtn").addEventListener("click", () => show("email"));

$("passwordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  say($("pwMsg"), "");
  const btn = $("pwBtn");
  btn.disabled = true;
  try {
    const { ok, data } = await post("/api/auth/login", {
      email: $("pwEmail").value,
      password: $("pwPassword").value,
      turnstile_token: turnstileToken("tsPassword"),
    });
    if (!ok) {
      if (data.error === "turnstile_failed" || data.error === "turnstile_required") {
        // 同一 (email, ip) 连续失败 5 次后才要求验证：显示验证框，让用户重填一次。
        $("tsPassword").hidden = false;
        renderTurnstile("tsPassword");
        resetTurnstile("tsPassword");
        return say($("pwMsg"), "turnstile_required");
      }
      // P1-4：密码登录失败一律只说“不匹配”；从未设过密码的用户按下述提示改走邮箱验证码。
      if (data.error === "invalid_credentials") {
        return sayText($("pwMsg"), `${ERRORS.invalid_credentials} If this account was created with an email code and never had a password, use "Email me a code" instead.`);
      }
      return say($("pwMsg"), data.error || "invalid_credentials");
    }
    goNext();
  } catch {
    say($("pwMsg"), "invalid_credentials");
  } finally {
    btn.disabled = false;
  }
});

// ---- register (email + password, then email code to confirm) ----
$("toRegisterBtn").addEventListener("click", () => show("register"));
$("regBackBtn").addEventListener("click", () => show("email"));

$("registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  say($("regMsg"), "");
  if ($("regPassword").value !== $("regConfirm").value) {
    return sayText($("regMsg"), "Passwords don't match.");
  }
  const btn = $("regBtn");
  btn.disabled = true;
  try {
    const { ok, data } = await post("/api/auth/register", {
      email: $("regEmail").value,
      password: $("regPassword").value,
      turnstile_token: turnstileToken("tsRegister"),
    });
    if (!ok) {
      if (data.error === "turnstile_failed" || data.error === "turnstile_required") resetTurnstile("tsRegister");
      return say($("regMsg"), data.error || "email_send_failed");
    }
    currentEmail = $("regEmail").value.trim().toLowerCase();
    codeBack = "register";
    show("code");
    sayText($("codeMsg"), "Account created — enter the code we emailed you.", true);
    $("code").focus();
  } catch {
    say($("regMsg"), "email_send_failed");
  } finally {
    btn.disabled = false;
  }
});

// ---- forgot password: email -> reset code -> new password ----
$("toForgotBtn").addEventListener("click", () => show("resetEmail"));
$("resetBackBtn").addEventListener("click", () => show("password"));

$("resetEmailForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  say($("resetEmailMsg"), "");
  const btn = $("resetEmailBtn");
  btn.disabled = true;
  try {
    const { ok, data } = await post("/api/auth/request-reset", { email: $("resetEmail").value, turnstile_token: turnstileToken("tsReset") });
    if (!ok) {
      if (data.error === "turnstile_failed" || data.error === "turnstile_required") resetTurnstile("tsReset");
      return say($("resetEmailMsg"), data.error || "email_send_failed");
    }
    currentEmail = $("resetEmail").value.trim().toLowerCase();
    show("resetCode");
    sayText($("resetCodeMsg"), `If ${currentEmail} has an account, we sent a reset code — it expires in 10 minutes.`, true);
    $("resetCode").focus();
  } catch {
    say($("resetEmailMsg"), "email_send_failed");
  } finally {
    btn.disabled = false;
  }
});

$("resetCodeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  say($("resetCodeMsg"), "");
  if ($("resetPassword").value !== $("resetConfirm").value) {
    return sayText($("resetCodeMsg"), "Passwords don't match.");
  }
  const btn = $("resetCodeBtn");
  btn.disabled = true;
  try {
    const { ok, data } = await post("/api/auth/reset-password", {
      email: currentEmail,
      code: $("resetCode").value,
      new_password: $("resetPassword").value,
    });
    if (!ok) {
      const extra = data.attempts_left != null ? ` ${data.attempts_left} tries left.` : "";
      sayText($("resetCodeMsg"), (ERRORS[data.error] || "Something went wrong.") + extra);
      return;
    }
    location.href = "dashboard.html";
  } catch {
    say($("resetCodeMsg"), "email_send_failed");
  } finally {
    btn.disabled = false;
  }
});

$("resetCodeBackBtn").addEventListener("click", () => show("resetEmail"));
