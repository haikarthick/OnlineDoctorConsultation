-- 087: sharing a product batch with a buyer (EN-01). Nothing is public unless a person publishes it here.
ALTER TABLE enterprises ADD COLUMN IF NOT EXISTS district VARCHAR(100);
CREATE TABLE IF NOT EXISTS batch_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL UNIQUE REFERENCES product_batches(id) ON DELETE CASCADE,
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  public_code VARCHAR(40) NOT NULL UNIQUE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  stopped_at TIMESTAMPTZ,
  stopped_by UUID REFERENCES users(id) ON DELETE SET NULL
);
