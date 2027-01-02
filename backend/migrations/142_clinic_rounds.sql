-- 142: a village round or vaccination camp of a clinic outside a network (VPR-138). Smallholder families with no farm
-- account are seen house by house; each household gets the clinic's own receipt, tagged to the round, with the visit
-- charge as its first line. A flock is one receipt line with the number of birds as its quantity.
CREATE TABLE IF NOT EXISTS clinic_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE RESTRICT,
  kind VARCHAR(10) NOT NULL DEFAULT 'round' CHECK (kind IN ('round', 'camp')),
  village VARCHAR(120) NOT NULL,
  round_date DATE NOT NULL,
  visit_charge NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (visit_charge >= 0),
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinic_rounds_hospital ON clinic_rounds (hospital_id, round_date DESC);

ALTER TABLE clinic_visits ADD COLUMN IF NOT EXISTS round_id UUID REFERENCES clinic_rounds(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_visits_round ON clinic_visits (round_id) WHERE round_id IS NOT NULL;
