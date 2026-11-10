-- 0006: jobs.expression_id (DrawVox 表情选择器，2026-11-10)
-- 表情是第六个正交选择器：固定英文描述进同一次生成，不加成本、不需要参考图。
-- NULL = 中性表情（照片里本来的表情）。
ALTER TABLE jobs ADD COLUMN expression_id TEXT;
