-- 102: every vet has one own practice (VPR-020, 021, 038). The switch is off while the practice module is being built.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vet_hospitals_own_practice ON vet_hospitals (owner_id) WHERE (metadata->>'ownPractice') = 'true';
INSERT INTO system_settings (key, value, category, description) VALUES
  ('practice.enabled', 'false', 'features', 'Give every vet their own practice (clinic) record and the practice screens.')
ON CONFLICT (key) DO NOTHING;
