-- 085: a product batch can say it came from all the farm's milking / laying animals (TEC-13, TRC-001).
ALTER TABLE product_batches ADD COLUMN IF NOT EXISTS source_all_animals BOOLEAN NOT NULL DEFAULT false;
