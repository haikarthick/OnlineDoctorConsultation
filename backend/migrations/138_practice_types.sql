-- 138: one master list of practice types (VPR-021). The type of a practice used to be a fixed list repeated in the
-- validation, a service and four screens (two of them with English-only labels, one with keys that did not exist). Now
-- this table decides, per type, whether the practice has a fixed address and which documents its verification asks for;
-- code reads these answers and never branches on a type's name. An admin edits them in Admin, Master data.
CREATE TABLE IF NOT EXISTS practice_types (
  key VARCHAR(50) PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  needs_address BOOLEAN NOT NULL DEFAULT true,
  required_documents TEXT[] NOT NULL DEFAULT '{vet_council}',
  sort_order SMALLINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO practice_types (key, label, needs_address, required_documents, sort_order) VALUES
  ('solo_clinic',      'Solo clinic',            true,  '{vet_council}', 1),
  ('tele_practice',    'Online-only practice',   false, '{vet_council}', 2),
  ('mobile_vet',       'Mobile vet (farm visits)', false, '{vet_council}', 3),
  ('clinic',           'Clinic',                 true,  '{vet_council,trade_license}', 4),
  ('multi_specialty',  'Multi-specialty hospital', true, '{vet_council,trade_license}', 5),
  ('specialty',        'Specialty hospital',     true,  '{vet_council,trade_license}', 6),
  ('emergency_center', 'Emergency centre',       true,  '{vet_council,trade_license}', 7),
  ('teaching',         'Teaching hospital',      true,  '{vet_council}', 8),
  ('research',         'Research centre',        true,  '{vet_council}', 9),
  ('other',            'Other',                  true,  '{vet_council}', 10)
ON CONFLICT (key) DO NOTHING;
-- a practice saved with a type nobody listed keeps working: its type is added (switched off for new practices) so every
-- screen can still name it
INSERT INTO practice_types (key, label, is_active, sort_order)
SELECT DISTINCT h.hospital_type, initcap(replace(h.hospital_type, '_', ' ')), false, 99
  FROM vet_hospitals h WHERE h.hospital_type IS NOT NULL
ON CONFLICT (key) DO NOTHING;
