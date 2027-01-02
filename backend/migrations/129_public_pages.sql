-- Public vet and clinic pages (VPR-121..129; owner approved building them 2026-12-22).
-- A verified vet and a verified clinic each get one public page at /vet/<slug> and /clinic/<slug>: factual only, never a
-- personal phone, email or home address. The vet (or the clinic's owner-vet) switches the page off; an admin takes it down
-- with a reason the vet is told. Reviews of a clinic come only from a recorded visit (VPR-125) and never count toward one
-- vet's own rating.

-- The address of a page: the name in Latin letters plus a short piece of the id, so it is unique and never changes when the
-- name is edited (a printed QR poster keeps working). A name with no Latin letters gives just 'vet-<id>' / 'clinic-<id>'.
CREATE OR REPLACE FUNCTION public_slug_of(label TEXT, prefix TEXT, rid UUID) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT left(COALESCE(NULLIF(trim(both '-' from regexp_replace(lower(COALESCE(label, '')), '[^a-z0-9]+', '-', 'g')), ''), prefix), 80)
         || '-' || left(replace(rid::text, '-', ''), 8)
$$;

ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS public_slug VARCHAR(100);
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS public_page_on BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS public_districts TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS public_down_reason TEXT;
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS public_down_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS public_down_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uq_vet_profiles_public_slug ON vet_profiles (public_slug);

ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS public_slug VARCHAR(100);
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS public_page_on BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS public_down_reason TEXT;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS public_down_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS public_down_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uq_vet_hospitals_public_slug ON vet_hospitals (public_slug);

CREATE OR REPLACE FUNCTION vet_profile_public_slug() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.public_slug IS NULL THEN
    NEW.public_slug := public_slug_of((SELECT concat_ws(' ', 'dr', u.first_name, u.last_name) FROM users u WHERE u.id = NEW.user_id), 'vet', NEW.user_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vet_profile_public_slug ON vet_profiles;
CREATE TRIGGER trg_vet_profile_public_slug BEFORE INSERT OR UPDATE ON vet_profiles FOR EACH ROW EXECUTE FUNCTION vet_profile_public_slug();

CREATE OR REPLACE FUNCTION vet_hospital_public_slug() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.public_slug IS NULL THEN
    NEW.public_slug := public_slug_of(concat_ws(' ', NEW.name, NEW.city), 'clinic', NEW.id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vet_hospital_public_slug ON vet_hospitals;
CREATE TRIGGER trg_vet_hospital_public_slug BEFORE INSERT OR UPDATE ON vet_hospitals FOR EACH ROW EXECUTE FUNCTION vet_hospital_public_slug();

UPDATE vet_profiles vp SET public_slug = public_slug_of((SELECT concat_ws(' ', 'dr', u.first_name, u.last_name) FROM users u WHERE u.id = vp.user_id), 'vet', vp.user_id)
 WHERE vp.public_slug IS NULL;
UPDATE vet_hospitals h SET public_slug = public_slug_of(concat_ws(' ', h.name, h.city), 'clinic', h.id) WHERE h.public_slug IS NULL;

-- A clinic's review comes from one recorded visit of the family that writes it; the clinic's owner-vet answers it.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS hospital_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS visit_id UUID REFERENCES clinic_visits(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_visit_reviewer ON reviews (visit_id, reviewer_id) WHERE visit_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reviews_hospital ON reviews (hospital_id) WHERE hospital_id IS NOT NULL;

INSERT INTO system_settings (key, value, category, description)
VALUES ('public_pages.enabled', 'true', 'growth',
        'Public vet and clinic pages (/vet, /clinic, /vets). Off hides every public page at once; each vet and clinic can also switch its own page off.')
ON CONFLICT (key) DO NOTHING;
