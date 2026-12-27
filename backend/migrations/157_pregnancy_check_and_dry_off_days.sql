-- 157: owner decision 2026-12-27 - use the defaults, do not wait for the vet. The farm's "coming up" list gains two
-- reminders that waited for vet-confirmed values (TEC-07): a pregnancy check after a mating, and drying off a cow in
-- milk before her next birth. The days are master data per species (admin-editable on the species form), never a
-- species name in code. NULL = not set (filled below); 0 = the admin switched the reminder off - kept on every restart.
--   pregnancy_check_days: days after the mating. Cattle and buffalo 60 (rectal or ultrasound diagnosis, routinely 60
--     to 90 days after AI - NDDB / ICAR practice); sheep and goats 45 (transabdominal ultrasound from about 40 days,
--     MSD Veterinary Manual); pigs 28 (real-time ultrasound 24-35 days, MSD); horses and donkeys 16 (ultrasound at 14 to
--     16 days, which also finds twins, MSD); camels and yaks 60.
--   dry_off_days: days before the expected birth. Cattle, buffalo, goats and sheep 60 - the standard two-month dry
--     period (NDDB; NRC Dairy 2001: 40 to 60 days, 60 the common default). Other milk species: not set.
-- Idempotent, never names a schema. Mirrored in docker/init.sql.
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS pregnancy_check_days INTEGER;
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS dry_off_days INTEGER;
DO $$ BEGIN
  ALTER TABLE master_species ADD CONSTRAINT master_species_check_dry_days_ck
    CHECK ((pregnancy_check_days IS NULL OR pregnancy_check_days BETWEEN 0 AND 200) AND (dry_off_days IS NULL OR dry_off_days BETWEEN 0 AND 120));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
UPDATE master_species SET pregnancy_check_days = v.days
  FROM (VALUES ('Cattle', 60), ('Buffalo', 60), ('Sheep', 45), ('Goat', 45), ('Pig', 28), ('Horse', 16), ('Donkey', 16),
               ('Camel', 60), ('Yak', 60)) AS v(code, days)
 WHERE master_species.code = v.code AND master_species.pregnancy_check_days IS NULL;
UPDATE master_species SET dry_off_days = 60
 WHERE code IN ('Cattle', 'Buffalo', 'Goat', 'Sheep') AND dry_off_days IS NULL;
