-- 119: medicines that must not be used in animals (VPR-070). Checked when a vet prescribes, when a clinic bills a medicine and when a
-- pharmacy adds one. The list is the admin's to keep (Master Data > Medicines); a row that was switched off stays off on the next start.
CREATE TABLE IF NOT EXISTS medicine_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  other_names TEXT[] NOT NULL DEFAULT '{}',
  applies_to VARCHAR(10) NOT NULL CHECK (applies_to IN ('all', 'food')),
  basis TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_medicine_rules_name ON medicine_rules (lower(name));
INSERT INTO medicine_rules (name, other_names, applies_to, basis) VALUES
  ('Diclofenac', '{}', 'all', 'Banned for animal use in India since 2008; kills vultures that feed on treated carcasses.'),
  ('Ketoprofen', '{}', 'all', 'Banned for animal use in India, 2023.'),
  ('Aceclofenac', '{}', 'all', 'Banned for animal use in India, 2023; turns into diclofenac in cattle.'),
  ('Nimesulide', '{}', 'all', 'Banned for animal use in India.'),
  ('Colistin', '{"polymyxin e"}', 'food', 'Banned for food-producing animals in India, 2019; a last-resort medicine for people.'),
  ('Chloramphenicol', '{}', 'food', 'Banned for food-producing animals in India.'),
  ('Nitrofurans', '{"furazolidone","furaltadone","nitrofurantoin","nitrofurazone"}', 'food', 'Banned for food-producing animals in India.')
ON CONFLICT DO NOTHING;
