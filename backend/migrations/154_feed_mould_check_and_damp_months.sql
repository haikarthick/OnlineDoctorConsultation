-- 154: stored-feed mould caution, part two (NUT-259..261, domain review of NUT-256).
--  * master_states.damp_months: the months stored feed counts as damp in that state (a set of 1-12, any order). Defaults,
--    pending the owner's vet: all year for Kerala, Lakshadweep, the Andaman and Nicobar Islands, Goa and the eight
--    north-eastern states; June to January for Tamil Nadu and Puducherry (north-east monsoon October-December, bags damp
--    into January); April to December for West Bengal and Odisha (pre-monsoon storms); every other state June to December
--    (NULL = that default). Sources: IMD monsoon onset and withdrawal; NDDB aflatoxin booklet (warm, humid storage is the
--    risk). Only NULL is filled, so an admin's months in Admin > Farm advice & rules are never undone when init.sql re-runs
--    at boot; an empty set (no damp months) is the admin's choice too and is kept.
--  * feed_inventory.mould_checked_at: the farmer looked at the oldest bags and they were dry with no mould. The caution
--    rests for farm.feed.mould_check_pause_days (never longer than the damp-month days) and then asks again. A look cannot
--    clear the poison, so the feed entry keeps its one-line reminder while it rests.
--  * farm.feed.* rules: days a mould-prone feed may sit in store before the caution (dry and damp months) and the rest
--    after a check, edited by the admin (FarmRules.ts keeps them inside safe limits).
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE master_states ADD COLUMN IF NOT EXISTS damp_months SMALLINT[];
ALTER TABLE master_states DROP CONSTRAINT IF EXISTS master_states_damp_months_check;
ALTER TABLE master_states ADD CONSTRAINT master_states_damp_months_check
  CHECK (damp_months IS NULL OR damp_months <@ ARRAY[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]::smallint[]);
UPDATE master_states SET damp_months = ARRAY[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]::smallint[]
 WHERE damp_months IS NULL AND code IN (32, 31, 35, 30, 12, 18, 14, 17, 15, 13, 11, 16);
UPDATE master_states SET damp_months = ARRAY[1, 6, 7, 8, 9, 10, 11, 12]::smallint[]
 WHERE damp_months IS NULL AND code IN (33, 34);
UPDATE master_states SET damp_months = ARRAY[4, 5, 6, 7, 8, 9, 10, 11, 12]::smallint[]
 WHERE damp_months IS NULL AND code IN (19, 21);
ALTER TABLE feed_inventory ADD COLUMN IF NOT EXISTS mould_checked_at TIMESTAMP;
INSERT INTO system_settings (key, value, category, description) VALUES
  ('farm.feed.mould_days', '30', 'farm',
   'Stored feed mould caution: days a mould-prone feed (groundnut cake, maize, compound feed...) may be in store, in the dry months, before the farm is asked to check it.'),
  ('farm.feed.mould_damp_days', '14', 'farm',
   'Stored feed mould caution: the same, in the damp months of the farm''s state (never more than the dry-month days).'),
  ('farm.feed.mould_check_pause_days', '7', 'farm',
   'Stored feed mould caution: after the farmer taps "dry, no mould", days before the caution asks again (never more than the damp-month days in the damp months).')
ON CONFLICT (key) DO NOTHING;
