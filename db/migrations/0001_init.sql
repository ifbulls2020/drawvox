-- photo-manga-app · D1 初始表结构（对应 MVP 计划 §6 核心数据表）
-- 执行：npx wrangler d1 migrations apply photo-manga-db --remote

CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT UNIQUE,
  google_sub  TEXT UNIQUE,
  created_at  INTEGER NOT NULL
);

CREATE TABLE characters (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  name        TEXT NOT NULL,
  anchor_key  TEXT,               -- R2 key：身份锚图
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);

CREATE TABLE photos (
  id           TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters(id),
  slot         TEXT NOT NULL,     -- front | side | full
  r2_key       TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE TABLE jobs (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  character_id   TEXT NOT NULL REFERENCES characters(id),
  style_id       TEXT NOT NULL,
  pose_id        TEXT,
  outfit_id      TEXT,
  tier           TEXT NOT NULL,   -- standard | hd
  stage_count    INTEGER NOT NULL DEFAULT 1,  -- 一段型=1，两段型=2（配方卡决定）
  status         TEXT NOT NULL,   -- queued | running | done | failed
  apimart_task_id TEXT,
  points_cost    INTEGER NOT NULL,
  recipe_version TEXT,
  error          TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX idx_jobs_status ON jobs(status);

CREATE TABLE outputs (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES jobs(id),
  r2_key      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE credit_ledger (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  delta         INTEGER NOT NULL,  -- 正=入账，负=消费
  reason        TEXT NOT NULL,     -- starter_pack | subscription | create_character | generate | hd | reroll | refund
  job_id        TEXT,
  order_id      TEXT,
  balance_after INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE orders (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  stripe_session_id TEXT UNIQUE,
  kind              TEXT NOT NULL,  -- starter | subscription
  amount_cents      INTEGER NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'usd',
  status            TEXT NOT NULL,  -- pending | paid | failed | refunded
  created_at        INTEGER NOT NULL
);
