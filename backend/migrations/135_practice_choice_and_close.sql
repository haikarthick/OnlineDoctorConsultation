-- VPR-024: a vet who works at more than one practice says where they are working; the one stamping rule reads it right
-- after an appointment booked at a clinic. VPR-117: a clinic outside a network can close and open again; nothing is deleted
-- and the team's seats are paused (not removed) while it is closed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS working_practice_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS closed_reason TEXT;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS closed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE staff_positions ADD COLUMN IF NOT EXISTS paused_by_close BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE hospital_doctors ADD COLUMN IF NOT EXISTS paused_by_close BOOLEAN NOT NULL DEFAULT false;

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
     -- VPR-024: the practice the vet said they are working in today, when it is one they may write for
     (h.id = u.working_practice_id) DESC NULLS LAST,
     (SELECT MAX(hp.created_at) FROM hospital_patients hp WHERE hp.hospital_id = h.id AND hp.animal_id = NULLIF(rec->>'animal_id', '')::uuid
         AND hp.source = 'walk_in') DESC NULLS LAST,
     (h.owner_id = author) DESC, h.created_at
   LIMIT 1;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
