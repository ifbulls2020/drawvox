-- drawvox · 场景字段（2026-11-10 场景验证）
-- 场景是生成任务的正交选择器：scene_id 指向目录里的场景，scene_strong=1 时
-- 提示词里加"空间主导权 + 落地"强化句（见 prompt-template.js / buildGenerationCall）。
ALTER TABLE jobs ADD COLUMN scene_id TEXT;
ALTER TABLE jobs ADD COLUMN scene_strong INTEGER DEFAULT 0;
