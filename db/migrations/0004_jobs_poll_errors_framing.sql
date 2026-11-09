-- drawvox · Phase 2 2b：jobs 补两列（轮询异常计数 + 取景）
-- D1 的 ALTER TABLE 一次只能加一列，分两条执行。

ALTER TABLE jobs ADD COLUMN poll_errors INTEGER DEFAULT 0;
ALTER TABLE jobs ADD COLUMN framing TEXT;
