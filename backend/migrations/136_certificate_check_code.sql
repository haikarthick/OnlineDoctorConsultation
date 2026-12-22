-- 136: a check code on every vet certificate (GR-14, VPR-172). Certificate numbers run in sequence, so a public check by
-- number alone would let anyone walk through other families' certificates. The check needs the number AND this random
-- code, printed on the certificate with a QR of the check link.
ALTER TABLE vet_certificates ADD COLUMN IF NOT EXISTS verify_code VARCHAR(12);
UPDATE vet_certificates SET verify_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)) WHERE verify_code IS NULL;
ALTER TABLE vet_certificates ALTER COLUMN verify_code SET DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
