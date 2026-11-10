// DrawVox sign-in — email code flow against the API worker.
const API = "https://api.drawvox.com";

const emailForm = document.getElementById("emailForm");
const codeForm = document.getElementById("codeForm");
const emailInput = document.getElementById("email");
const codeInput = document.getElementById("code");
const emailMsg = document.getElementById("emailMsg");
const codeMsg = document.getElementById("codeMsg");
const sendBtn = document.getElementById("sendBtn");
const verifyBtn = document.getElementById("verifyBtn");

const ERRORS = {
  invalid_email: "That email address doesn't look right.",
  rate_limited: "Too many codes requested. Please wait a bit and try again.",
  daily_cap_reached: "We've hit today's email limit. Please try again tomorrow.",
  email_not_configured: "Email sign-in isn't switched on yet. Please check back soon.",
  email_send_failed: "We couldn't send the email. Please try again.",
  code_not_found: "No code is waiting for this email. Request a new one.",
  code_expired: "That code has expired. Request a new one.",
  code_mismatch: "That code doesn't match.",
  too_many_attempts: "Too many wrong tries. Request a new code.",
  invalid_input: "Enter the 6-digit code from your email.",
};

function say(el, key, ok = false) {
  el.textContent = ERRORS[key] || key || "";
  el.className = "msg " + (ok ? "ok" : "error");
}

let currentEmail = "";

emailForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  say(emailMsg, "");
  sendBtn.disabled = true;
  try {
    const r = await fetch(`${API}/api/auth/request-code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email: emailInput.value }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return say(emailMsg, data.error || "email_send_failed");
    currentEmail = emailInput.value.trim().toLowerCase();
    emailForm.hidden = true;
    codeForm.hidden = false;
    say(codeMsg, `Code sent to ${currentEmail} — it expires in 10 minutes.`, true);
    codeMsg.textContent = `Code sent to ${currentEmail} — it expires in 10 minutes.`;
    codeInput.focus();
  } catch {
    say(emailMsg, "email_send_failed");
  } finally {
    sendBtn.disabled = false;
  }
});

codeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  say(codeMsg, "");
  verifyBtn.disabled = true;
  try {
    const r = await fetch(`${API}/api/auth/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email: currentEmail, code: codeInput.value }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const extra = data.attempts_left != null ? ` ${data.attempts_left} tries left.` : "";
      say(codeMsg, (ERRORS[data.error] || "Something went wrong.") + extra);
      codeMsg.textContent = (ERRORS[data.error] || "Something went wrong.") + extra;
      return;
    }
    // After login, return to where the user came from (e.g. a gallery "Remix"
    // link) instead of always landing on the dashboard.
    const next = new URLSearchParams(location.search).get("next");
    location.href = (next && next.startsWith("/") && !next.startsWith("//")) ? next : "dashboard.html";
  } catch {
    say(codeMsg, "email_send_failed");
  } finally {
    verifyBtn.disabled = false;
  }
});

document.getElementById("backBtn").addEventListener("click", () => {
  codeForm.hidden = true;
  emailForm.hidden = false;
  say(emailMsg, "");
});
