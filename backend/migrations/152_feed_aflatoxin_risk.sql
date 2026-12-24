-- 152: aflatoxin risk of stored feed (NUT-078 remainder, docs/NUTRITION_PLAN.md §5.3 item 5 "aflatoxin risk from storage /
-- season / binder use"). A feed in the farm's stock that moulds easily, held long - and sooner in the humid months - gets a
-- storage caution on the Feed stock screen and when it is picked on a feed entry. Which feeds carry the risk is DATA on the
-- shared feed library, admin-editable (Admin > Nutrition > Foods, "Can carry aflatoxin"), never read from a feed name in code.
-- Defaults: groundnut cake, cottonseed cake, maize grain and compound cattle feed - the main sources of aflatoxin B1 in Indian
-- dairy feed (NDDB booklet on aflatoxin; Indian survey PMC6828985: poor storage and no toxin binder raise the odds of
-- contaminated milk). Aflatoxin B1 eaten by a milking animal passes into its milk as M1. Pending the owner's vet.
-- NULL = not decided (treated as no risk); only NULL is filled, so an admin's later true / false is never overwritten when
-- init.sql re-runs at boot. Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE nutrition_ingredients ADD COLUMN IF NOT EXISTS aflatoxin_risk BOOLEAN;
-- How long the OLDEST feed has been in the store: set when stock comes in while the store was empty, kept across top-ups
-- (a top-up every few weeks must not hide three-month-old bags at the bottom - domain review). NULL = since the item was added.
ALTER TABLE feed_inventory ADD COLUMN IF NOT EXISTS held_since TIMESTAMP;
UPDATE nutrition_ingredients SET aflatoxin_risk = true
 WHERE aflatoxin_risk IS NULL AND owner_id IS NULL AND enterprise_id IS NULL
   AND code IN ('feed_groundnut_cake', 'feed_cottonseed_cake', 'feed_maize_grain', 'feed_cattle_feed');
