-- 165: one company record (home-page-ledger HP-030, completeness audit 2026-12-30). Admin > Home page and brand owns the
-- company details; the letterhead and invoice settings are copies of it. This lines up a database where they drifted:
-- 1. a brand field never saved adopts what the letterhead already prints (an admin's earlier typing is kept, not lost);
-- 2. migration 163's address (which repeated the company name) becomes the brand default, and the registration line
--    names the company, so the name still appears on the letterhead;
-- 3. the certificate and invoice copies are set to the brand value.
-- Data only, idempotent, never names a schema.
UPDATE system_settings SET value = 'Chennai, Tamil Nadu, India', updated_at = NOW()
 WHERE key IN ('prescription.clinicAddress', 'cert.clinicAddress') AND value = 'Treasure Mount, Chennai, Tamil Nadu, India';
UPDATE system_settings SET value = 'Treasure Mount · CIN U46101TN2025OPC176006 · GSTIN 33AALCT5038P1ZS', updated_at = NOW()
 WHERE key IN ('prescription.registrationNumber', 'cert.registrationNumber') AND value = 'CIN U46101TN2025OPC176006 · GSTIN 33AALCT5038P1ZS';

INSERT INTO system_settings (key, value, category, description, updated_at)
SELECT m.brand_key, s.value, 'brand', 'Adopted from the letterhead (migration 165)', NOW()
  FROM (VALUES ('brand.name', 'prescription.clinicName'), ('brand.address', 'prescription.clinicAddress'),
               ('brand.email', 'prescription.clinicEmail'), ('brand.phone', 'prescription.clinicPhone'),
               ('brand.website', 'prescription.clinicWebsite'), ('brand.legalName', 'tax.platformLegalName'),
               ('brand.gstin', 'tax.platformGstin')) AS m(brand_key, source_key)
  JOIN system_settings s ON s.key = m.source_key AND COALESCE(s.value, '') <> ''
 WHERE NOT EXISTS (SELECT 1 FROM system_settings b WHERE b.key = m.brand_key)
ON CONFLICT (key) DO NOTHING;

UPDATE system_settings t SET value = b.value, updated_at = NOW()
  FROM (VALUES ('brand.name', 'cert.clinicName'), ('brand.address', 'cert.clinicAddress'), ('brand.email', 'cert.clinicEmail'),
               ('brand.phone', 'cert.clinicPhone'), ('brand.website', 'cert.clinicWebsite'),
               ('brand.name', 'prescription.clinicName'), ('brand.address', 'prescription.clinicAddress'),
               ('brand.email', 'prescription.clinicEmail'), ('brand.phone', 'prescription.clinicPhone'),
               ('brand.website', 'prescription.clinicWebsite'),
               ('brand.legalName', 'tax.platformLegalName'), ('brand.gstin', 'tax.platformGstin')) AS m(brand_key, target_key)
  JOIN system_settings b ON b.key = m.brand_key
 WHERE t.key = m.target_key AND t.value IS DISTINCT FROM b.value;
