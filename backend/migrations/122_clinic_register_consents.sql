-- 122: the controlled-drug register (VPR-071) and signed consent (VPR-132) of a clinic outside a network. Both only grow: a mistake in the
-- register is put right by a new entry, a consent is never edited.
CREATE OR REPLACE FUNCTION clinic_paper_is_final() RETURNS trigger AS $$
BEGIN
  -- only a link to an animal that no longer exists may be emptied
  IF TG_OP = 'UPDATE' AND NEW.animal_id IS NULL AND (to_jsonb(NEW) - 'animal_id') = (to_jsonb(OLD) - 'animal_id') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'This clinic record cannot be changed or deleted';
END $$ LANGUAGE plpgsql;
CREATE TABLE IF NOT EXISTS clinic_drug_register (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_no BIGSERIAL,
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id),
  drug VARCHAR(120) NOT NULL,
  unit VARCHAR(20) NOT NULL CHECK (unit IN ('ml', 'mg', 'tablet', 'ampoule', 'vial')),
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('received', 'used', 'correction')),
  quantity NUMERIC(12,3) NOT NULL,
  wasted NUMERIC(12,3) NOT NULL DEFAULT 0,
  balance NUMERIC(12,3) NOT NULL CHECK (balance >= 0),
  batch VARCHAR(80),
  animal_id UUID REFERENCES animals(id) ON DELETE SET NULL,
  animal_name VARCHAR(150),
  owner_name VARCHAR(200),
  reason VARCHAR(500),
  recorded_by UUID NOT NULL REFERENCES users(id),
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_clinic_drug_register ON clinic_drug_register (hospital_id, lower(drug), unit, entry_no DESC);
DROP TRIGGER IF EXISTS clinic_drug_register_final ON clinic_drug_register;
CREATE TRIGGER clinic_drug_register_final BEFORE UPDATE OR DELETE ON clinic_drug_register FOR EACH ROW EXECUTE FUNCTION clinic_paper_is_final();
CREATE TABLE IF NOT EXISTS clinic_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id),
  animal_id UUID REFERENCES animals(id) ON DELETE SET NULL,
  owner_id UUID NOT NULL REFERENCES users(id),
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('surgery', 'anaesthesia', 'euthanasia', 'other')),
  procedure_name VARCHAR(300) NOT NULL,
  statement TEXT NOT NULL,
  signed_by VARCHAR(150) NOT NULL,
  signer_phone VARCHAR(20),
  signer_is_owner BOOLEAN NOT NULL,
  relation VARCHAR(80),
  owner_agreed_how VARCHAR(300),
  signature TEXT NOT NULL,
  recorded_by UUID NOT NULL REFERENCES users(id),
  signed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_clinic_consents_animal ON clinic_consents (animal_id, signed_at DESC);
DROP TRIGGER IF EXISTS clinic_consents_final ON clinic_consents;
CREATE TRIGGER clinic_consents_final BEFORE UPDATE OR DELETE ON clinic_consents FOR EACH ROW EXECUTE FUNCTION clinic_paper_is_final();
