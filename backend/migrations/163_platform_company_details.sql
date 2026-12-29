-- 163: the platform's real company details (owner, 2026-12-29), so the platform letterhead and invoices carry them.
-- waytovet is run by Treasure Mount, Chennai, Tamil Nadu, India (CIN U46101TN2025OPC176006, GSTIN 33AALCT5038P1ZS).
-- Only an EMPTY setting is filled: anything an admin has already typed is left alone, and every value stays editable
-- in Admin > Prescription settings, Certificate settings and System settings > tax. A clinic's own letterhead still
-- replaces the platform's on papers written there.
-- Data only, idempotent, never names a schema. Fresh databases get the same values from the seed defaults
-- (seed/phase1GeneralSafetyNets.ts, ensurePaymentModuleSchema.ts), because these rows are inserted after migrations.
UPDATE system_settings SET value = 'Treasure Mount, Chennai, Tamil Nadu, India', updated_at = NOW()
 WHERE key IN ('prescription.clinicAddress', 'cert.clinicAddress') AND COALESCE(value, '') = '';
UPDATE system_settings SET value = 'contacttreasuremount@gmail.com', updated_at = NOW()
 WHERE key IN ('prescription.clinicEmail', 'cert.clinicEmail') AND COALESCE(value, '') = '';
UPDATE system_settings SET value = 'https://waytovet.com', updated_at = NOW()
 WHERE key IN ('prescription.clinicWebsite', 'cert.clinicWebsite') AND COALESCE(value, '') = '';
UPDATE system_settings SET value = 'CIN U46101TN2025OPC176006 · GSTIN 33AALCT5038P1ZS', updated_at = NOW()
 WHERE key IN ('prescription.registrationNumber', 'cert.registrationNumber') AND COALESCE(value, '') = '';
UPDATE system_settings SET value = 'Treasure Mount', updated_at = NOW()
 WHERE key = 'tax.platformLegalName' AND COALESCE(value, '') = '';
UPDATE system_settings SET value = '33AALCT5038P1ZS', updated_at = NOW()
 WHERE key = 'tax.platformGstin' AND COALESCE(value, '') = '';
