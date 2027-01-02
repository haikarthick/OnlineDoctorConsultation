-- 108: a clinic invitation carries the position (VPR-206). A receptionist, nurse or other staff member is invited by email
-- with a position; accepting it attaches clinic staff access to the account the email already has (owner decision 2026-12-18).
-- Only an accepted VET invitation counts as a vet's agreement to the clinic (see set_record_practice below).
ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS staff_position VARCHAR(50) NOT NULL DEFAULT 'veterinarian';
ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS accepted_by UUID REFERENCES users(id) ON DELETE SET NULL;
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
              AND (h.id = booked OR EXISTS (SELECT 1 FROM hospital_invites i WHERE i.hospital_id = h.id AND i.status = 'accepted' AND i.staff_position IN ('veterinarian', 'surgeon') AND lower(i.email) = lower(u.email)))))
   ORDER BY
     (h.id = booked) DESC NULLS LAST,
     (SELECT MAX(hp.created_at) FROM hospital_patients hp WHERE hp.hospital_id = h.id AND hp.animal_id = NULLIF(rec->>'animal_id', '')::uuid
         AND hp.source = 'walk_in') DESC NULLS LAST,
     (h.owner_id = author) DESC, h.created_at
   LIMIT 1;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
