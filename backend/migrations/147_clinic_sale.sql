-- 147: a clinic changes hands (VPR-118). The clinic and everything it wrote stay with the clinic; only its owner changes.
-- The owner makes a one-time code; a verified vet accepts it; an admin approves when Admin > Settings says so (default on).
-- Defaults: docs/modules/practice-defaults-2026-12-23.md. Never qualify tables with a schema here.
CREATE TABLE IF NOT EXISTS clinic_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
  from_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  code_hash VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting_admin', 'done', 'cancelled', 'refused')),
  expires_at TIMESTAMP NOT NULL,
  accepted_at TIMESTAMP,
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMP,
  decided_note TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- one sale under way per clinic; a code is looked up by its hash
CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_transfers_open ON clinic_transfers (hospital_id) WHERE status IN ('open', 'waiting_admin');
CREATE INDEX IF NOT EXISTS idx_clinic_transfers_code ON clinic_transfers (code_hash) WHERE status = 'open';

INSERT INTO system_settings (key, value, description, category) VALUES
  ('clinic.transfer.adminApproval', 'true', 'A clinic sale waits for an admin', 'clinics'),
  ('clinic.transfer.tellFamilies', 'true', 'Tell families when a clinic changes owner', 'clinics')
ON CONFLICT (key) DO NOTHING;
