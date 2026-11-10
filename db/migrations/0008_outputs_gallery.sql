-- 0008: public gallery / submissions (DrawVox 投稿功能，2026-11-10)
-- 投稿 = 把成品图公开发到网站画廊（直接发布模式：投稿即公开）。
-- outputs.published_at: NULL = 未投稿，时间戳 = 已投稿（公开）。
-- outputs.author_name: 投稿时可选的署名，NULL = Anonymous。
-- reports: 举报记录（v1 无后台 UI，管理员通过 D1 / 管理接口查看）。
CREATE TABLE reports (
  id               TEXT PRIMARY KEY,
  output_id        TEXT NOT NULL REFERENCES outputs(id),
  reporter_user_id TEXT,
  reason           TEXT,
  created_at       INTEGER NOT NULL
);
ALTER TABLE outputs ADD COLUMN published_at INTEGER;
ALTER TABLE outputs ADD COLUMN author_name TEXT;
CREATE INDEX idx_reports_output ON reports(output_id);
CREATE INDEX idx_outputs_published ON outputs(published_at);
