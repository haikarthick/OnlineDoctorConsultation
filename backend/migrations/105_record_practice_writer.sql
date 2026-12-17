-- 105: who a record is credited to (audit of 103). The WRITER is the signed-in person the app recorded (created_by),
-- never a name chosen in the form; only a practice the writer owns or accepted an invitation to; never a network record or
-- a network hospital; a consultation only once it has actually taken place.
ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE OR REPLACE FUNCTION set_record_practice() RETURNS trigger AS $$
DECLARE
  rec jsonb := to_jsonb(NEW);
  author uuid;
  col text;
  booked uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.practice_id IS NOT NULL THEN NEW.practice_id := OLD.practice_id; RETURN NEW; END IF;
  END IF;
  NEW.practice_id := NULL;
  IF rec->>'network_id' IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'consultations' AND COALESCE(rec->>'status', '') NOT IN ('in_progress', 'completed') THEN RETURN NEW; END IF;
  -- the columns in order of trust: the first one filled is the writer
  FOREACH col IN ARRAY TG_ARGV LOOP
    author := NULLIF(rec->>col, '')::uuid;
    EXIT WHEN author IS NOT NULL;
  END LOOP;
  IF author IS NULL THEN RETURN NEW; END IF;
  SELECT b.hospital_id INTO booked FROM bookings b
   WHERE b.id = COALESCE(NULLIF(rec->>'booking_id', '')::uuid,
                         (SELECT c.booking_id FROM consultations c WHERE c.id = NULLIF(rec->>'consultation_id', '')::uuid));
  SELECT h.id INTO NEW.practice_id
    FROM vet_hospitals h JOIN users u ON u.id = author
   WHERE h.is_active = true AND NOT (h.is_network_branch IS TRUE OR EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true))
     AND (h.owner_id = author
          -- being added to a clinic is not agreeing to it: an accepted invitation, or an appointment booked there
          OR (EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.hospital_id = h.id AND d.doctor_id = author AND d.is_active = true)
              AND (h.id = booked OR EXISTS (SELECT 1 FROM hospital_invites i WHERE i.hospital_id = h.id AND i.status = 'accepted' AND lower(i.email) = lower(u.email)))))
   ORDER BY
     (h.id = booked) DESC NULLS LAST,
     (SELECT MAX(hp.created_at) FROM hospital_patients hp WHERE hp.hospital_id = h.id AND hp.animal_id = NULLIF(rec->>'animal_id', '')::uuid
         AND hp.source = 'walk_in') DESC NULLS LAST,
     (h.owner_id = author) DESC, h.created_at
   LIMIT 1;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_consultations_practice ON consultations;
CREATE TRIGGER trg_consultations_practice BEFORE INSERT OR UPDATE ON consultations FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id');
DROP TRIGGER IF EXISTS trg_prescriptions_practice ON prescriptions;
CREATE TRIGGER trg_prescriptions_practice BEFORE INSERT ON prescriptions FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id');
DROP TRIGGER IF EXISTS trg_medical_records_practice ON medical_records;
CREATE TRIGGER trg_medical_records_practice BEFORE INSERT ON medical_records FOR EACH ROW EXECUTE FUNCTION set_record_practice('created_by', 'veterinarian_id');
DROP TRIGGER IF EXISTS trg_vaccination_records_practice ON vaccination_records;
CREATE TRIGGER trg_vaccination_records_practice BEFORE INSERT ON vaccination_records FOR EACH ROW EXECUTE FUNCTION set_record_practice('created_by', 'administered_by');
DROP TRIGGER IF EXISTS trg_lab_results_practice ON lab_results;
CREATE TRIGGER trg_lab_results_practice BEFORE INSERT ON lab_results FOR EACH ROW EXECUTE FUNCTION set_record_practice('created_by');
DROP TRIGGER IF EXISTS trg_vet_certificates_practice ON vet_certificates;
CREATE TRIGGER trg_vet_certificates_practice BEFORE INSERT ON vet_certificates FOR EACH ROW EXECUTE FUNCTION set_record_practice('veterinarian_id');
UPDATE consultations SET practice_id = NULL WHERE practice_id IS NOT NULL AND (network_id IS NOT NULL OR status NOT IN ('in_progress', 'completed'));
