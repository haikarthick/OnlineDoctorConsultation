-- 109: a person can decline a clinic invitation (VPR-206). 'declined' is a status of its own (not 'revoked', which the
-- owner does), and decided_at says when the invitation was accepted, declined or revoked.
ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE hospital_invites DROP CONSTRAINT IF EXISTS hospital_invites_status_check;
ALTER TABLE hospital_invites ADD CONSTRAINT hospital_invites_status_check CHECK (status IN ('pending','accepted','expired','revoked','declined'));
