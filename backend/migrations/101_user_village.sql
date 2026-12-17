-- 101: the village or area a family lives in, so a clinic desk can find them by name and village (VPR-040, VPR-041).
ALTER TABLE users ADD COLUMN IF NOT EXISTS village VARCHAR(120);
