-- VPR-056 / 241 / 242: an animal not on a farm is handed to a new owner with a one-time code; a completed Buy & Sell deal
-- uses the same owner change. owner_since marks when the current owner took the animal: an appointment made before it
-- no longer opens the animal to that vet (the 30-day window belongs to the family that booked it).
ALTER TABLE animals ADD COLUMN IF NOT EXISTS owner_since TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS animal_handovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  animal_id UUID NOT NULL REFERENCES animals(id) ON DELETE CASCADE,
  from_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  code_hash VARCHAR(64) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'cancelled')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_animal_handovers_open ON animal_handovers (animal_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_animal_handovers_code ON animal_handovers (code_hash) WHERE status = 'open';
