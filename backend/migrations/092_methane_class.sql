-- 092: which IPCC 2019 methane row a species uses (Vol 4 Ch 10, Tables 10.12 and 10.13). Set by the admin per species
-- (Admin > Nutrition > Species), never read from a species name. Only rows still empty are filled, so an admin's later
-- choice is never overwritten. Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS methane_class VARCHAR(20);
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_methane_class_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_methane_class_check
  CHECK (methane_class IS NULL OR methane_class IN ('cattle_buffalo', 'sheep', 'goat', 'other_ruminant'));
UPDATE master_species SET methane_class = 'cattle_buffalo' WHERE methane_class IS NULL AND code IN ('Cattle', 'Buffalo', 'Yak');
UPDATE master_species SET methane_class = 'sheep' WHERE methane_class IS NULL AND code = 'Sheep';
UPDATE master_species SET methane_class = 'goat' WHERE methane_class IS NULL AND code = 'Goat';
UPDATE master_species SET methane_class = 'other_ruminant' WHERE methane_class IS NULL AND code IN ('Camel', 'Deer', 'Llama', 'Alpaca');
