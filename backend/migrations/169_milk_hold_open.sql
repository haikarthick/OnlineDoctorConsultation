-- 169: a "not for milking or laying animals" medicine given anyway holds milk and eggs back with no end date (HP-041, WP-18).
-- A campaign marked not_for_milk_or_eggs writes its group hold with milk_hold_open: milk and eggs of the group stay held
-- back (every milk, egg and product check reads it through WithdrawalService) until a person of the farm clears it on the
-- vet's word; who cleared it and on which day is kept. Meat follows the label's days as before. Idempotent, never names a
-- schema. Mirrored at the end of docker/init.sql.
ALTER TABLE treatment_campaigns ADD COLUMN IF NOT EXISTS not_for_milk_or_eggs BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE self_treatments ADD COLUMN IF NOT EXISTS milk_hold_open BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE self_treatments ADD COLUMN IF NOT EXISTS milk_hold_cleared_on DATE;
ALTER TABLE self_treatments ADD COLUMN IF NOT EXISTS milk_hold_cleared_by UUID REFERENCES users(id) ON DELETE SET NULL;
-- Evidence a dairy or an inspector asks for: the vet whose word it was and a note (a milk test result), both optional.
ALTER TABLE self_treatments ADD COLUMN IF NOT EXISTS milk_hold_vet_name VARCHAR(120);
ALTER TABLE self_treatments ADD COLUMN IF NOT EXISTS milk_hold_clear_note VARCHAR(500);
