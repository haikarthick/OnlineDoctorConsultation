-- 103: a record a practice writes carries that practice (VPR-025). The database decides it from who wrote it, so every
-- writer is covered and nothing a screen sends can choose it. A record nobody at a practice wrote carries none.
CREATE OR REPLACE FUNCTION set_record_practice() RETURNS trigger AS $$
DECLARE
  rec jsonb := to_jsonb(NEW);
  author uuid;
  col text;
BEGIN
  NEW.practice_id := NULL;
  FOREACH col IN ARRAY TG_ARGV LOOP
    author := NULLIF(rec->>col, '')::uuid;
    EXIT WHEN author IS NOT NULL;
  END LOOP;
  IF author IS NULL THEN RETURN NEW; END IF;
  -- The practices this person works in, best first: the appointment's own, then where the animal is a patient
  -- (latest visit), then the person's own practice, then the first they joined.
  SELECT h.id INTO NEW.practice_id
    FROM vet_hospitals h
   WHERE h.is_active = true
     AND (h.owner_id = author OR EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = author AND d.is_active = true))
   ORDER BY
     (h.id = (SELECT b.hospital_id FROM bookings b WHERE b.id = NULLIF(rec->>'booking_id', '')::uuid)) DESC NULLS LAST,
     (SELECT MAX(hp.created_at) FROM hospital_patients hp WHERE hp.hospital_id = h.id AND hp.animal_id = NULLIF(rec->>'animal_id', '')::uuid
         AND hp.source = 'walk_in') DESC NULLS LAST,
     (h.owner_id = author) DESC, h.created_at
   LIMIT 1;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_consultations_practice ON consultations (practice_id, animal_id) WHERE practice_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_consultations_practice ON consultations;
CREATE TRIGGER trg_consultations_practice BEFORE INSERT ON consultations FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id');
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_prescriptions_practice ON prescriptions (practice_id, animal_id) WHERE practice_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_prescriptions_practice ON prescriptions;
CREATE TRIGGER trg_prescriptions_practice BEFORE INSERT ON prescriptions FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id');
ALTER TABLE medical_records ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_medical_records_practice ON medical_records (practice_id, animal_id) WHERE practice_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_medical_records_practice ON medical_records;
CREATE TRIGGER trg_medical_records_practice BEFORE INSERT ON medical_records FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id', 'created_by');
ALTER TABLE vaccination_records ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_vaccination_records_practice ON vaccination_records (practice_id, animal_id) WHERE practice_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_vaccination_records_practice ON vaccination_records;
CREATE TRIGGER trg_vaccination_records_practice BEFORE INSERT ON vaccination_records FOR EACH ROW EXECUTE FUNCTION set_record_practice('administered_by', 'created_by');
ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_lab_results_practice ON lab_results (practice_id, animal_id) WHERE practice_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_lab_results_practice ON lab_results;
CREATE TRIGGER trg_lab_results_practice BEFORE INSERT ON lab_results FOR EACH ROW EXECUTE FUNCTION set_record_practice('ordered_by');
ALTER TABLE vet_certificates ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_vet_certificates_practice ON vet_certificates (practice_id, animal_id) WHERE practice_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_vet_certificates_practice ON vet_certificates;
CREATE TRIGGER trg_vet_certificates_practice BEFORE INSERT ON vet_certificates FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id');
