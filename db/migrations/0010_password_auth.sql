-- drawvox · password auth (track A): password_hash + display_name on users,
-- purpose on auth_codes (login | reset), login_attempts for password-login
-- rate limiting. Old auth_codes rows get purpose='login' via DEFAULT.

ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN display_name TEXT;

ALTER TABLE auth_codes ADD COLUMN purpose TEXT DEFAULT 'login';

CREATE TABLE login_attempts (
  id         TEXT PRIMARY KEY,
  email      TEXT,
  ip         TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_login_attempts_email ON login_attempts(email, created_at);
CREATE INDEX idx_login_attempts_ip ON login_attempts(ip, created_at);
