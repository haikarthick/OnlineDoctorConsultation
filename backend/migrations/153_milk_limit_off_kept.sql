-- 153: an admin's "off" for a milk test limit survives a restart (fixes migrations 150 / 151). docker/init.sql re-runs at every
-- boot and fills an EMPTY limit with its default (cattle 200 / 1.5, zebu breeds 1.7, herd 400), so an admin who emptied a limit
-- to switch a warning off - or set a breed back to "use the species' limit" - had it switched back on at the next restart.
-- From now on the admin's empty is stored as 0: 0 = switched off (species) / the species' limit (breed); NULL = never decided,
-- the only value the defaults fill. The rules already treat 0 as no limit; reads turn 0 back into empty for the admin screen.
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_milk_scc_limit_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_milk_scc_limit_check
  CHECK (milk_scc_limit_k IS NULL OR milk_scc_limit_k = 0 OR (milk_scc_limit_k >= 10 AND milk_scc_limit_k <= 5000));
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_milk_fpr_limit_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_milk_fpr_limit_check
  CHECK (milk_fpr_limit IS NULL OR milk_fpr_limit = 0 OR (milk_fpr_limit >= 1 AND milk_fpr_limit <= 3));
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_milk_bulk_scc_limit_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_milk_bulk_scc_limit_check
  CHECK (milk_bulk_scc_limit_k IS NULL OR milk_bulk_scc_limit_k = 0 OR (milk_bulk_scc_limit_k >= 10 AND milk_bulk_scc_limit_k <= 5000));
ALTER TABLE master_breeds DROP CONSTRAINT IF EXISTS master_breeds_milk_fpr_limit_check;
ALTER TABLE master_breeds ADD CONSTRAINT master_breeds_milk_fpr_limit_check
  CHECK (milk_fpr_limit IS NULL OR milk_fpr_limit = 0 OR (milk_fpr_limit >= 1 AND milk_fpr_limit <= 3));
