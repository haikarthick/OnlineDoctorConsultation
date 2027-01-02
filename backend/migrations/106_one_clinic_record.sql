-- 106: one place for a clinic's name and address (VPR-022). A vet who has their own practice is described by that
-- record everywhere; the profile columns only cover vets who do not have one yet. Editing them on a profile carries
-- the change into the practice, so the two cannot drift.
CREATE OR REPLACE FUNCTION vet_practice_id(vet uuid, hint text) RETURNS uuid AS $$
  SELECT h.id FROM vet_hospitals h
   WHERE h.owner_id = vet AND h.is_active = true AND h.is_network_branch IS NOT TRUE
     AND NOT EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = h.id AND j.is_active = true)
   ORDER BY (lower(h.name) = lower(COALESCE(hint, ''))) DESC, h.created_at
   LIMIT 1
$$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION vet_clinic_name(vet uuid, fallback text) RETURNS text AS $$
  SELECT COALESCE((SELECT NULLIF(h.name, '') FROM vet_hospitals h WHERE h.id = vet_practice_id(vet, fallback)), fallback)
$$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION vet_clinic_address(vet uuid, fallback text, hint text) RETURNS text AS $$
  SELECT COALESCE((SELECT NULLIF(h.address, '') FROM vet_hospitals h WHERE h.id = vet_practice_id(vet, hint)), fallback)
$$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION carry_clinic_to_practice() RETURNS trigger AS $$
DECLARE practice uuid := vet_practice_id(NEW.user_id, OLD.clinic_name);
BEGIN
  IF practice IS NULL THEN RETURN NEW; END IF;
  IF NEW.clinic_name IS DISTINCT FROM OLD.clinic_name AND COALESCE(NEW.clinic_name, '') <> '' THEN
    UPDATE vet_hospitals SET name = NEW.clinic_name, updated_at = NOW() WHERE id = practice;
  END IF;
  IF NEW.clinic_address IS DISTINCT FROM OLD.clinic_address AND COALESCE(NEW.clinic_address, '') <> '' THEN
    UPDATE vet_hospitals SET address = NEW.clinic_address, updated_at = NOW() WHERE id = practice;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_vet_profiles_clinic ON vet_profiles;
CREATE TRIGGER trg_vet_profiles_clinic AFTER UPDATE OF clinic_name, clinic_address ON vet_profiles
  FOR EACH ROW EXECUTE FUNCTION carry_clinic_to_practice();
