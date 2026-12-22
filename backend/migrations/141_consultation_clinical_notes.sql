-- 141: structured consultation notes (VPR-130). The vet writes what the owner reported (S), what the examination found
-- (O, with the vitals), and the plan (P); the assessment stays the consultation's diagnosis, so it is still in one place.
-- Weight and body condition go to weight_history, the one body-measurement history, not here.
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS clinical_notes JSONB;

-- A vet's own note templates (for example "Routine vaccination visit"), used to fill the four sections in one tap.
CREATE TABLE IF NOT EXISTS vet_note_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vet_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  subjective TEXT,
  objective TEXT,
  assessment TEXT,
  plan TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT vet_note_templates_name_uq UNIQUE (vet_id, name)
);
