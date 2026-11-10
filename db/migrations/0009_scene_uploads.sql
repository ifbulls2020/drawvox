-- 0009: user-uploaded scenes (DrawVox 自定义场景上传，2026-11-10)
-- 场景图是生成调用的参考图（不是底图）：用户上传的照片存在 R2（users/<uid>/scenes/），
-- 提交时经 uploadR2ImageToApimart 换 URL 进 image_urls；只进第二段 / 一段型，
-- 第一段锚图不带场景（同预设场景规则）。scene_upload_id 与 scene_id 互斥（一次一个场景）。
CREATE TABLE scene_uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  mime TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_scene_uploads_user ON scene_uploads (user_id, created_at);
ALTER TABLE jobs ADD COLUMN scene_upload_id TEXT;
