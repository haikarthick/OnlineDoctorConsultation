-- 121: animal diseases that must be reported to the government vet (VPR-134). The admin keeps the list (Master Data > Reportable diseases).
CREATE TABLE IF NOT EXISTS reportable_diseases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  other_names TEXT[] NOT NULL DEFAULT '{}',
  spreads_to_people BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reportable_diseases_name ON reportable_diseases (lower(name));
INSERT INTO reportable_diseases (name, other_names, spreads_to_people) VALUES
  ('Foot and mouth disease', '{"FMD"}', false),
  ('Lumpy skin disease', '{"LSD"}', false),
  ('Avian influenza', '{"bird flu","HPAI"}', true),
  ('Rabies', '{"rabid"}', true),
  ('Anthrax', '{}', true),
  ('Peste des petits ruminants', '{"PPR"}', false),
  ('Classical swine fever', '{"CSF"}', false),
  ('African swine fever', '{"ASF"}', false),
  ('Glanders', '{}', true),
  ('Brucellosis', '{"brucella"}', true)
ON CONFLICT DO NOTHING;
