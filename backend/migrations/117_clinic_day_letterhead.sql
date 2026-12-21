-- 117: the family's "I am coming" on an appointment (VPR-095); GST number and letterhead from the practice record (VPR-022).
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS attendance_confirmed_at TIMESTAMP;
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS gstin VARCHAR(20);
CREATE OR REPLACE FUNCTION vet_clinic_gstin(vet uuid, fallback text, hint text) RETURNS text AS $$
  SELECT COALESCE((SELECT NULLIF(h.gstin, '') FROM vet_hospitals h WHERE h.id = vet_practice_id(vet, hint)), fallback)
$$ LANGUAGE sql STABLE;
-- what a clinic prints on its papers: one shape for prescriptions and certificates; null when the paper was not written at a clinic
CREATE OR REPLACE FUNCTION practice_letterhead(practice uuid) RETURNS jsonb AS $$
  SELECT jsonb_build_object('name', h.name, 'tagline', h.tagline, 'address', concat_ws(', ', NULLIF(h.address, ''), NULLIF(h.city, ''), NULLIF(h.state, ''), NULLIF(h.postal_code, '')),
           'phone', h.phone, 'email', h.email, 'website', h.website, 'registrationNumber', h.registration_number, 'logoUrl', h.logo_url)
    FROM vet_hospitals h WHERE h.id = practice
$$ LANGUAGE sql STABLE;
-- the GST number typed on a profile moves to the practice it belongs to
UPDATE vet_hospitals h SET gstin = p.gstin FROM vet_profiles p
 WHERE h.id = vet_practice_id(p.user_id, p.clinic_name) AND NULLIF(h.gstin, '') IS NULL AND NULLIF(p.gstin, '') IS NOT NULL;
