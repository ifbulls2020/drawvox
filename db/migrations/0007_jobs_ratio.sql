-- 0007: jobs.ratio (DrawVox 图片比例选择器，2026-11-10)
-- 比例直接传给 APIMart 的 size 参数。NULL = 默认 3:4。
ALTER TABLE jobs ADD COLUMN ratio TEXT;
