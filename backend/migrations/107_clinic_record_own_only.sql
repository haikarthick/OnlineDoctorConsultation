-- 107: (audit of 106) a clinic the profile does not name never replaces it, unless it is the vet's own practice; and
-- renaming that record in My Hospital updates the profile, so the two cannot drift either way.
CREATE OR REPLACE FUNCTION vet_practice_id(vet uuid, hint text) RETURNS uuid AS $$
  SELECT h.id FROM vet_hospitals h
   WHERE h.owner_id = vet AND h.is_active = true AND h.is_network_branch IS NOT TRUE
     AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)
     AND (COALESCE(hint, '') = '' OR lower(h.name) = lower(hint) OR h.metadata->>'ownPractice' = 'true')
   ORDER BY (lower(h.name) = lower(COALESCE(hint, ''))) DESC, h.created_at
   LIMIT 1
$$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION carry_practice_to_clinic() RETURNS trigger AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE vet_profiles SET clinic_name = NEW.name WHERE user_id = NEW.owner_id AND lower(clinic_name) = lower(OLD.name);
  END IF;
  IF NEW.address IS DISTINCT FROM OLD.address AND COALESCE(NEW.address, '') <> '' THEN
    UPDATE vet_profiles SET clinic_address = NEW.address WHERE user_id = NEW.owner_id AND lower(clinic_name) = lower(NEW.name);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_vet_hospitals_clinic ON vet_hospitals;
CREATE TRIGGER trg_vet_hospitals_clinic AFTER UPDATE OF name, address ON vet_hospitals
  FOR EACH ROW EXECUTE FUNCTION carry_practice_to_clinic();
