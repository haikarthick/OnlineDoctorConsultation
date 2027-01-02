-- 149: a vet's check of a vaccine plan's values (VPR-135). The values are a vet's call, not the platform's: each check records which
-- vet checked the plan (name, registration number), on which day, and a note. Checks are kept as a history, never overwritten; a plan
-- edited after its latest check reads "changed since the check" (vaccine_protocols.updated_at is kept by its trigger). No schema prefix.
CREATE TABLE IF NOT EXISTS vaccine_protocol_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id UUID NOT NULL REFERENCES vaccine_protocols(id) ON DELETE CASCADE,
  vet_name VARCHAR(150) NOT NULL,
  registration VARCHAR(80) NOT NULL,
  checked_on DATE NOT NULL,
  note TEXT,
  recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_vaccine_protocol_checks_plan ON vaccine_protocol_checks (protocol_id, recorded_at DESC);
