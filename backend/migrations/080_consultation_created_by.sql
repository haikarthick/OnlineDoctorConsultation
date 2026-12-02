-- Who opened a consultation. A consultation a vet opened alone never gives that vet access (vetClientRule.ts).
-- Existing rows stay NULL: their creator was never recorded, so they keep counting as before.
ALTER TABLE consultations
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;
