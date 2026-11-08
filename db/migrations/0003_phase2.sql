-- drawvox · Phase 2 2a：jobs 补三列（两段式进度 + 完工时间）
-- D1 的 ALTER TABLE 一次只能加一列，分三条执行。

ALTER TABLE jobs ADD COLUMN stage INTEGER DEFAULT 1;
ALTER TABLE jobs ADD COLUMN stage_ref TEXT;
ALTER TABLE jobs ADD COLUMN finished_at INTEGER;
