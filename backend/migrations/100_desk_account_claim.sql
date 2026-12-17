-- 100: an account a clinic desk made for a walk-in family is theirs to claim (VPR-002, VPR-048).
ALTER TABLE users ADD COLUMN IF NOT EXISTS desk_unclaimed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS desk_hospital_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
-- Once only (this file runs again at every start): only the first run marks accounts, so one claimed since is never marked again.
WITH first_run AS (
  INSERT INTO system_settings (key, value, category, description)
  VALUES ('migration.desk_claim_backfill', 'done', 'system', 'Desk accounts marked unclaimed once.')
  ON CONFLICT (key) DO NOTHING RETURNING key
)
UPDATE users u SET desk_unclaimed = true
 WHERE EXISTS (SELECT 1 FROM first_run) AND u.email LIKE 'walkin-%@placeholder.local' AND u.desk_unclaimed = false;
-- Desk accounts made before the clinic was recorded on them.
UPDATE users u SET desk_hospital_id = (SELECT hp.hospital_id FROM animals a JOIN hospital_patients hp ON hp.animal_id = a.id
                                        WHERE a.owner_id = u.id AND hp.source = 'walk_in' ORDER BY hp.created_at LIMIT 1)
 WHERE u.desk_unclaimed = true AND u.desk_hospital_id IS NULL;
INSERT INTO system_settings (key, value, category, description) VALUES
  ('sms.template.account_claim.id',   '', 'sms', 'DLT-approved template / MSG91 flow id for the message that lets a walk-in family set their password.'),
  ('sms.template.account_claim.text', 'Your animals are registered on WayToVet. Set your password: {link}', 'sms', 'Message text (Twilio) - must match the DLT-approved template. Variable: {link}.')
ON CONFLICT (key) DO NOTHING;
