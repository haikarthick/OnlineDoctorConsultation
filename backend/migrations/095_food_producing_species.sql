-- 095: which species are used for food (milk, eggs or meat). Food animals need the label's withdrawal days on every
-- medicine and are warned before produce leaves the farm. It was guessed from farm_segment, which left donkey milk and
-- rabbit meat out; it is now one explicit answer per species that an admin must give. Horses and pets stay off
-- (owner decision 2026-12-16). Filled only where still unanswered, so an admin's choice is never overwritten.
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS is_food_producing BOOLEAN;
UPDATE master_species SET is_food_producing = (farm_segment NOT IN ('pet', 'equine') OR code IN ('Donkey', 'Rabbit'))
 WHERE is_food_producing IS NULL;
ALTER TABLE master_species ALTER COLUMN is_food_producing SET DEFAULT false;
ALTER TABLE master_species ALTER COLUMN is_food_producing SET NOT NULL;
