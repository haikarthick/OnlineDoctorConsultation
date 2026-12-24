-- 150: optional milk test results on the milk entry (NUT-078, owner 2026-12-24): fat %, protein %, SNF % and somatic cell count
-- (thousand cells per mL, as milk-recording and lab reports give it). They sit in a folded "Milk test" section of the same
-- entry, so a farmer who has no test result types nothing more than before. The values are kept in farm_daily_records.detail
-- like every other field of a record type; the field list is master data, so no new table.
--
-- The warning limits are per species and set by the admin (Admin > Nutrition > Species), never read from a species name:
--   milk_scc_limit_k  cell count above which a test reads "possible hidden udder infection"; NULL = no cell-count warning.
--   milk_fpr_limit    fat-to-protein ratio above which a test 7-60 days after giving birth reads "may not be getting
--                     enough energy" (subclinical ketosis risk); NULL = no ratio warning. master_breeds.milk_fpr_limit, when
--                     set, wins for that breed: healthy zebu milk (Sahiwal, Gir ...: about 4.8-5.5% fat, 3.2-3.4% protein) runs
--                     at 1.45-1.65, so the Holstein-derived 1.5 would flag healthy indigenous cows. Zebu breeds start at 1.7.
-- Defaults (platform values pending the owner's vet validation, docs/modules/nutrition.md):
--   cattle 200 (National Mastitis Council cut-point, 200,000 cells/mL) and 1.5 (test-day fat:protein above 1.5, e.g. Heuer et al.
--   1999; 75% sensitivity / 78% specificity against blood BHB); buffalo 200 (Castiglioni 2006, IDF criterion), no ratio - normal
--   buffalo milk (about 7% fat, 4.2% protein) is already above 1.5. Goats and sheep are left empty: their normal cell counts are
--   much higher than a cow's, so a cow's limit would raise false alarms. Only empty values are filled: an admin's later choice
--   is never overwritten. Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS milk_scc_limit_k INT;
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS milk_fpr_limit NUMERIC(4,2);
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_milk_scc_limit_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_milk_scc_limit_check
  CHECK (milk_scc_limit_k IS NULL OR milk_scc_limit_k = 0 OR (milk_scc_limit_k >= 10 AND milk_scc_limit_k <= 5000));
ALTER TABLE master_species DROP CONSTRAINT IF EXISTS master_species_milk_fpr_limit_check;
ALTER TABLE master_species ADD CONSTRAINT master_species_milk_fpr_limit_check
  CHECK (milk_fpr_limit IS NULL OR milk_fpr_limit = 0 OR (milk_fpr_limit >= 1 AND milk_fpr_limit <= 3));
UPDATE master_species SET milk_scc_limit_k = 200 WHERE milk_scc_limit_k IS NULL AND code IN ('Cattle', 'Buffalo');
UPDATE master_species SET milk_fpr_limit = 1.5 WHERE milk_fpr_limit IS NULL AND code = 'Cattle';
ALTER TABLE master_breeds ADD COLUMN IF NOT EXISTS milk_fpr_limit NUMERIC(4,2);
ALTER TABLE master_breeds DROP CONSTRAINT IF EXISTS master_breeds_milk_fpr_limit_check;
ALTER TABLE master_breeds ADD CONSTRAINT master_breeds_milk_fpr_limit_check
  CHECK (milk_fpr_limit IS NULL OR milk_fpr_limit = 0 OR (milk_fpr_limit >= 1 AND milk_fpr_limit <= 3));
UPDATE master_breeds SET milk_fpr_limit = 1.7
 WHERE milk_fpr_limit IS NULL
   AND species_id = (SELECT id FROM master_species WHERE code = 'Cattle')
   AND name IN ('Gir', 'Sahiwal', 'Red Sindhi', 'Tharparkar', 'Ongole', 'Hallikar', 'Khillari', 'Deoni', 'Kangayam', 'Bargur',
                'Umblachery', 'Pulikulam', 'Malnad Gidda', 'Punganur', 'Vechur', 'Hariana', 'Rathi');

-- The optional fields, added once (a milk record type that already has them is left as it is). Protein stops at 6.5%: a
-- dairy society slip prints fat and SNF (about 8.5%), and SNF typed into the protein box would silently switch the ratio off.
UPDATE master_record_types
   SET fields = fields || '[{"key":"fatPct","type":"number","unit":"%","min":0.5,"max":15,"section":"test"},{"key":"proteinPct","type":"number","unit":"%","min":1,"max":6.5,"section":"test"},{"key":"snfPct","type":"number","unit":"%","min":5,"max":12,"section":"test"},{"key":"cellCount","type":"number","min":1,"max":20000,"section":"test"}]'::jsonb,
       updated_at = NOW()
 WHERE code = 'milk' AND NOT (fields @> '[{"key":"fatPct"}]'::jsonb);
