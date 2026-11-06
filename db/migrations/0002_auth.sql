-- drawvox · 登录系统（邮箱验证码 + 会话）
-- 验证码只存哈希，10 分钟过期，最多尝试 5 次；会话令牌只存哈希，30 天过期。

CREATE TABLE auth_codes (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,      -- sha256(code || ':' || email)
  ip          TEXT,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER
);
CREATE INDEX idx_auth_codes_email ON auth_codes(email, created_at);
CREATE INDEX idx_auth_codes_ip ON auth_codes(ip, created_at);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,  -- sha256(session token)，令牌原文只存在用户 Cookie 里
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
