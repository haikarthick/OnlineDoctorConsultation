-- 097: clinic rating, clinic verification note, and no accidental loss of clinical records.

-- VPR-006: a clinic's rating was read for ordering but never written. It now follows the ONE reviews table: the reviews of
-- visits booked at that clinic. A trigger, so creating, hiding or removing a review by any path keeps it right.
CREATE OR REPLACE FUNCTION refresh_hospital_rating(p_hospital uuid) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE vet_hospitals h SET rating = x.rating, total_reviews = x.total
    FROM (SELECT COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS rating, COUNT(*) AS total
            FROM reviews r
            JOIN consultations c ON c.id = r.consultation_id
            JOIN bookings b ON b.id = c.booking_id
           WHERE b.hospital_id = p_hospital AND r.status = 'active') x
   WHERE h.id = p_hospital;
END $fn$;

CREATE OR REPLACE FUNCTION reviews_refresh_hospital_rating() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE v_hospital uuid;
BEGIN
  SELECT b.hospital_id INTO v_hospital
    FROM consultations c JOIN bookings b ON b.id = c.booking_id
   WHERE c.id = COALESCE(NEW.consultation_id, OLD.consultation_id);
  IF v_hospital IS NOT NULL THEN PERFORM refresh_hospital_rating(v_hospital); END IF;
  RETURN NULL;
END $fn$;

DROP TRIGGER IF EXISTS reviews_hospital_rating ON reviews;
CREATE TRIGGER reviews_hospital_rating AFTER INSERT OR UPDATE OF rating, status OR DELETE ON reviews
  FOR EACH ROW EXECUTE FUNCTION reviews_refresh_hospital_rating();

SELECT refresh_hospital_rating(h.id) FROM vet_hospitals h
 WHERE EXISTS (SELECT 1 FROM bookings b JOIN consultations c ON c.booking_id = b.id JOIN reviews r ON r.consultation_id = c.id
                WHERE b.hospital_id = h.id);

-- VPR-007: why and by whom a clinic was marked verified or not.
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS verification_note TEXT;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS verification_set_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS verification_set_at TIMESTAMPTZ;

-- VPR-017 (owner decision 2026-12-16: nothing is physically deleted): deleting a person or an animal that has clinical
-- records is refused, so a cascade can never take prescriptions, vaccinations or medical history with it. Accounts and
-- animals are switched off instead, which every screen already does.
CREATE OR REPLACE FUNCTION keep_animal_history() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF EXISTS (SELECT 1 FROM prescriptions WHERE animal_id = OLD.id)
     OR EXISTS (SELECT 1 FROM vaccination_records WHERE animal_id = OLD.id)
     OR EXISTS (SELECT 1 FROM medical_records WHERE animal_id = OLD.id)
     OR EXISTS (SELECT 1 FROM consultations WHERE animal_id = OLD.id)
     OR EXISTS (SELECT 1 FROM lab_results WHERE animal_id = OLD.id) THEN
    RAISE EXCEPTION 'This animal has clinical records and cannot be deleted. Mark it inactive instead.';
  END IF;
  RETURN OLD;
END $fn$;
DROP TRIGGER IF EXISTS animals_keep_history ON animals;
CREATE TRIGGER animals_keep_history BEFORE DELETE ON animals FOR EACH ROW EXECUTE FUNCTION keep_animal_history();

CREATE OR REPLACE FUNCTION keep_person_history() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF EXISTS (SELECT 1 FROM prescriptions WHERE pet_owner_id = OLD.id OR veterinarian_id = OLD.id)
     OR EXISTS (SELECT 1 FROM consultations WHERE user_id = OLD.id OR veterinarian_id = OLD.id)
     OR EXISTS (SELECT 1 FROM medical_records WHERE user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM animals a WHERE a.owner_id = OLD.id AND (
          EXISTS (SELECT 1 FROM vaccination_records v WHERE v.animal_id = a.id)
          OR EXISTS (SELECT 1 FROM prescriptions p WHERE p.animal_id = a.id)
          OR EXISTS (SELECT 1 FROM lab_results l WHERE l.animal_id = a.id))) THEN
    RAISE EXCEPTION 'This person has clinical records and cannot be deleted. Suspend the account instead.';
  END IF;
  RETURN OLD;
END $fn$;
DROP TRIGGER IF EXISTS users_keep_history ON users;
CREATE TRIGGER users_keep_history BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION keep_person_history();
