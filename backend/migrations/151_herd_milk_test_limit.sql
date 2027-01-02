-- 151: herd / bulk-milk cell count alert (NUT-255, owner 2026-12-24: "build the herd milk alert with 400,000").
-- A cell count written on a HERD's own milk entry (the herd's pooled milk: a test of this farm's own milk, not the whole society cooler, which pools many farms)
-- is judged against the species' bulk-milk limit, not the single-animal one: pooled milk mixes healthy and infected udders, so
-- its limit is higher. NULL = no herd alert for that species. Admin-editable (Admin > Nutrition > Species), never read from a
-- species name in code.
-- Default 400 (thousand cells per mL) for cattle and buffalo: the EU raw-milk limit for cows' milk (Regulation (EC)
-- No 853/2004, Annex III Section IX: 400,000 cells/mL, rolling three-month geometric mean). Applied to buffalo too, as a
-- lenient platform default (the EU limit is for cows; healthy buffalo counts run lower) - for the owner's vet to confirm. Goats and sheep are left empty: the EU sets no cell-count limit for their milk.
-- Only empty values are filled: an admin's later choice is never overwritten. Idempotent, never names a schema. Mirrored at the
-- end of docker/init.sql.
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS milk_bulk_scc_limit_k INT;
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_milk_bulk_scc_limit_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_milk_bulk_scc_limit_check
  CHECK (milk_bulk_scc_limit_k IS NULL OR milk_bulk_scc_limit_k = 0 OR (milk_bulk_scc_limit_k >= 10 AND milk_bulk_scc_limit_k <= 5000));
UPDATE master_species SET milk_bulk_scc_limit_k = 400 WHERE milk_bulk_scc_limit_k IS NULL AND code IN ('Cattle', 'Buffalo');
