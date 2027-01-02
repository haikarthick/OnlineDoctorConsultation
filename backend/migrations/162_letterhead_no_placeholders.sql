-- 162: the platform letterhead prints only what the admin wrote (launch audit S15, owner decision 2026-12-29).
-- Early builds seeded prescription.* and cert.* with a made-up address, phone, e-mail, website and
-- registration number, which then printed on real prescriptions and certificates. Those exact seeded values
-- are cleared here; anything an admin has typed is left alone. An empty field is left off the paper and is
-- filled in Admin > Prescription settings / Certificate settings.
-- Data only, idempotent, never names a schema. system_settings rows come from the seed, not docker/init.sql.
UPDATE system_settings SET value = '', updated_at = NOW()
 WHERE key IN ('prescription.clinicAddress', 'cert.clinicAddress') AND value = '123 Veterinary Avenue, Chennai, Tamil Nadu 600001, India';
UPDATE system_settings SET value = '', updated_at = NOW()
 WHERE key IN ('prescription.clinicPhone', 'cert.clinicPhone') AND value = '+91 44 1234 5678';
UPDATE system_settings SET value = '', updated_at = NOW()
 WHERE key IN ('prescription.clinicEmail', 'cert.clinicEmail') AND value IN ('care@vetcareplatform.com', 'care@waytovet.com');
UPDATE system_settings SET value = '', updated_at = NOW()
 WHERE key IN ('prescription.clinicWebsite', 'cert.clinicWebsite') AND value IN ('www.vetcareplatform.com', 'www.waytovet.com');
UPDATE system_settings SET value = '', updated_at = NOW()
 WHERE key IN ('prescription.registrationNumber', 'cert.registrationNumber') AND value = 'VET-REG-2024-001';
UPDATE system_settings SET value = 'waytovet', updated_at = NOW()
 WHERE key IN ('prescription.clinicName', 'cert.clinicName') AND value = 'waytovet Platform';
