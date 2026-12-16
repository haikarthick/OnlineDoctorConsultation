-- 094: India defaults (VPR-011). A clinic, a clinic service, a farm, a listing or a farm finance record created without a country
-- or currency was stored as US / USD. The app code now sends IN / INR when the field is empty; these column defaults match it.
-- Only defaults change: existing rows are left as they are (the demo seed has genuine US addresses). Idempotent, never names a
-- schema. vet_profiles, payments and wallets were already moved to INR by 012. Mirrored in docker/init.sql's CREATE TABLEs.
ALTER TABLE IF EXISTS vet_hospitals ALTER COLUMN country SET DEFAULT 'IN';
ALTER TABLE IF EXISTS enterprises ALTER COLUMN country SET DEFAULT 'IN';
ALTER TABLE IF EXISTS hospital_services ALTER COLUMN currency SET DEFAULT 'INR';
ALTER TABLE IF EXISTS marketplace_listings ALTER COLUMN currency SET DEFAULT 'INR';
ALTER TABLE IF EXISTS financial_records ALTER COLUMN currency SET DEFAULT 'INR';
