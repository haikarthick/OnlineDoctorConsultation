-- 166: follow-up to 165 (completeness re-audit 2026-12-30). 165 copied the letterhead's old values into the company record
-- without the company screen's own checks. A copied value that fails its check would make the company screen and the home
-- footer use the default while the letterhead kept the old value - two answers again. For each checked field, a copied value
-- that fails is set back to the default on the company record AND on every place it is printed, so all agree.
-- Only rows 165 created are touched (never a value an admin saved on the company screen). Data only, idempotent, no schema.
WITH fix(brand_key, ok_pattern, def, targets) AS (VALUES
  ('brand.website', '^https://[^\s/]+\.[^\s]{2,}$', 'https://waytovet.com', ARRAY['prescription.clinicWebsite', 'cert.clinicWebsite']),
  ('brand.email', '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$', 'contacttreasuremount@gmail.com', ARRAY['prescription.clinicEmail', 'cert.clinicEmail']),
  ('brand.phone', '^\+?[0-9 -]{8,20}$', '', ARRAY['prescription.clinicPhone', 'cert.clinicPhone']),
  ('brand.gstin', '^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$', '33AALCT5038P1ZS', ARRAY['tax.platformGstin'])
), bad AS (
  SELECT f.* FROM fix f JOIN system_settings b ON b.key = f.brand_key
   WHERE b.description = 'Adopted from the letterhead (migration 165)' AND COALESCE(b.value, '') <> ''
     AND NOT (upper(trim(b.value)) ~ f.ok_pattern OR trim(b.value) ~* f.ok_pattern)
), fixed_brand AS (
  UPDATE system_settings s SET value = bad.def, description = 'Reset to the default: the old letterhead value did not pass the check (migration 166)', updated_at = NOW()
    FROM bad WHERE s.key = bad.brand_key RETURNING s.key
)
UPDATE system_settings s SET value = bad.def, updated_at = NOW()
  FROM bad WHERE s.key = ANY(bad.targets);

-- names and addresses have no pattern, only "no < or >" and a length: the same reset for those
WITH fix(brand_key, max_len, def, targets) AS (VALUES
  ('brand.name', 60, 'waytovet', ARRAY['prescription.clinicName', 'cert.clinicName']),
  ('brand.address', 300, 'Chennai, Tamil Nadu, India', ARRAY['prescription.clinicAddress', 'cert.clinicAddress']),
  ('brand.legalName', 120, 'Treasure Mount', ARRAY['tax.platformLegalName'])
), bad AS (
  SELECT f.* FROM fix f JOIN system_settings b ON b.key = f.brand_key
   WHERE b.description = 'Adopted from the letterhead (migration 165)' AND (b.value ~ '[<>]' OR length(b.value) > f.max_len)
), fixed_brand AS (
  UPDATE system_settings s SET value = bad.def, description = 'Reset to the default: the old letterhead value did not pass the check (migration 166)', updated_at = NOW()
    FROM bad WHERE s.key = bad.brand_key RETURNING s.key
)
UPDATE system_settings s SET value = bad.def, updated_at = NOW()
  FROM bad WHERE s.key = ANY(bad.targets);
