-- 126: a Pashu Aadhaar ear tag (12 digits) and an ISO microchip (15 digits) are kept digits-only, however they were typed
-- (VPR-054). Every screen shows them grouped (4-4-4, 3-4-4-4); every search compares digits. Other tags, such as a farm's
-- own "KA-01-123", are kept exactly as written. One trigger covers every path that writes an animal.
CREATE OR REPLACE FUNCTION animals_tag_digits() RETURNS trigger AS $$
BEGIN
  IF NEW.ear_tag_id IS NOT NULL AND regexp_replace(NEW.ear_tag_id, '[\s-]', '', 'g') ~ '^\d{12}$' THEN
    NEW.ear_tag_id := regexp_replace(NEW.ear_tag_id, '[\s-]', '', 'g');
  END IF;
  IF NEW.microchip_id IS NOT NULL AND regexp_replace(NEW.microchip_id, '[\s-]', '', 'g') ~ '^\d{15}$' THEN
    NEW.microchip_id := regexp_replace(NEW.microchip_id, '[\s-]', '', 'g');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_animals_tag_digits ON animals;
CREATE TRIGGER trg_animals_tag_digits BEFORE INSERT OR UPDATE OF ear_tag_id, microchip_id ON animals
  FOR EACH ROW EXECUTE FUNCTION animals_tag_digits();

UPDATE animals SET ear_tag_id = regexp_replace(ear_tag_id, '[\s-]', '', 'g')
 WHERE ear_tag_id ~ '[\s-]' AND regexp_replace(ear_tag_id, '[\s-]', '', 'g') ~ '^\d{12}$';
UPDATE animals SET microchip_id = regexp_replace(microchip_id, '[\s-]', '', 'g')
 WHERE microchip_id ~ '[\s-]' AND regexp_replace(microchip_id, '[\s-]', '', 'g') ~ '^\d{15}$';

-- VPR-049: two records of one animal become one. The record that is folded in is kept (switched off) and says which
-- animal it became, so a link from a printed card or an old message still finds the animal.
ALTER TABLE animals ADD COLUMN IF NOT EXISTS merged_into UUID REFERENCES animals(id) ON DELETE SET NULL;
ALTER TABLE animals ADD COLUMN IF NOT EXISTS merged_at TIMESTAMP;
-- "These are not the same animal": the owner said so once, the suggestion does not come back
CREATE TABLE IF NOT EXISTS animal_merge_dismissed (
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_id UUID NOT NULL REFERENCES animals(id) ON DELETE CASCADE,
  second_id UUID NOT NULL REFERENCES animals(id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (first_id, second_id),
  CHECK (first_id < second_id)
);
