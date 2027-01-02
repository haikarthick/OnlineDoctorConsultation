-- 167: protected wildlife leaves the master data (owner decision 2026-12-30, HP-035: "align according to the govt rules").
-- India's Wild Life (Protection) Act 1972, as amended in 2022, forbids keeping, breeding and trading native wild animals in
-- its Schedules I and II. legal_hold names the reason: a held species or breed is switched off, never sold, cannot be added
-- as anyone's own animal (services/WildlifeRule.ts) and the admin cannot switch it back on. Animals already recorded keep
-- their history (a vet may still treat a rescued bird). Open marketplace listings of these animals are closed with a reason.
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE master_species ADD COLUMN IF NOT EXISTS legal_hold TEXT;
ALTER TABLE master_breeds ADD COLUMN IF NOT EXISTS legal_hold TEXT;

UPDATE master_species SET legal_hold = 'Indian and green peafowl, Schedule I of the Wild Life (Protection) Act 1972 as amended in 2022'
 WHERE code = 'Peacock' AND legal_hold IS NULL;
UPDATE master_species SET legal_hold = 'native Indian mynas, protected under the Wild Life (Protection) Act 1972; may not be caught or kept as pets'
 WHERE code = 'Mynah' AND legal_hold IS NULL;
UPDATE master_species SET legal_hold = 'native wild deer (chital, sambar, barking deer), protected under the Wild Life (Protection) Act 1972; keeping one needs the Chief Wildlife Warden''s permission'
 WHERE code = 'Deer' AND legal_hold IS NULL;
UPDATE master_breeds b SET legal_hold = 'Indian star tortoise, Schedule I of the Wild Life (Protection) Act 1972 as amended in 2022'
  FROM master_species s WHERE s.id = b.species_id AND s.code = 'Tortoise' AND b.name = 'Indian Star Tortoise' AND b.legal_hold IS NULL;
UPDATE master_breeds b SET legal_hold = 'native Indian parakeet, Schedule II of the Wild Life (Protection) Act 1972 as amended in 2022'
  FROM master_species s WHERE s.id = b.species_id AND s.code = 'Parrot' AND b.name IN ('Alexandrine Parakeet', 'Rose-ringed Parakeet') AND b.legal_hold IS NULL;
UPDATE master_breeds b SET legal_hold = 'Tokay gecko, native to north-east India, protected under the Wild Life (Protection) Act 1972 (and CITES Appendix II)'
  FROM master_species s WHERE s.id = b.species_id AND s.code = 'Gecko' AND b.name = 'Tokay' AND b.legal_hold IS NULL;
-- Every breed of a held species is held too, so no list offers one by breed.
UPDATE master_breeds b SET legal_hold = s.legal_hold
  FROM master_species s WHERE s.id = b.species_id AND s.legal_hold IS NOT NULL AND b.legal_hold IS NULL;

UPDATE master_species SET is_active = false, is_marketplace_eligible = false, updated_at = NOW()
 WHERE legal_hold IS NOT NULL AND (is_active OR is_marketplace_eligible);
UPDATE master_breeds SET is_active = false, updated_at = NOW() WHERE legal_hold IS NOT NULL AND is_active;

-- HP-040: two breed names that can mean a protected wild animal leave the lists (not held: the farmed or captive-bred
-- form is allowed). Quail "Coturnix" is also the wild common quail; farmed Japanese quail stays as "Japanese". Hedgehog
-- "Long-eared" is also the native Indian long-eared hedgehog; the African pygmy hedgehog stays.
UPDATE master_breeds b SET is_active = false, updated_at = NOW()
  FROM master_species s WHERE s.id = b.species_id AND b.is_active
   AND ((s.code = 'Quail' AND b.name = 'Coturnix') OR (s.code = 'Hedgehog' AND b.name = 'Long-eared'));

-- HP-038: owners who already had one recorded are told once by WildlifeRule.noticeExistingKeepers() at server start.
-- HP-037: exotic pets India's Living Animal Species (Reporting and Registration) Rules 2024 ask holders to register on
-- PARIVESH (CITES-listed species, Schedule IV). Legal to keep and sell, so never held: the person is told when one is
-- added, and a Buy & Sell listing of one carries its registration number (marketplace_listings.wildlife_registration_no).
ALTER TABLE master_breeds ADD COLUMN IF NOT EXISTS needs_registration TEXT;
ALTER TABLE marketplace_listings ADD COLUMN IF NOT EXISTS wildlife_registration_no VARCHAR(100);
UPDATE master_breeds b SET needs_registration = 'CITES Appendix I'
  FROM master_species s WHERE s.id = b.species_id AND b.needs_registration IS NULL AND b.legal_hold IS NULL
   AND ((s.code = 'Parrot' AND b.name IN ('African Grey', 'Scarlet Macaw', 'Yellow-naped Amazon'))
     OR (s.code = 'Arowana' AND b.name IN ('Golden', 'Red')));
UPDATE master_breeds b SET needs_registration = 'CITES Appendix II'
  FROM master_species s WHERE s.id = b.species_id AND b.needs_registration IS NULL AND b.legal_hold IS NULL
   AND ((s.code = 'Parrot' AND b.name IN ('Blue and Gold Macaw', 'Green Wing Macaw', 'Cockatoo', 'Blue-fronted Amazon', 'Eclectus', 'Sun Conure', 'Green Cheek Conure', 'Caique'))
     OR (s.code = 'Lovebird' AND b.name IN ('Fischer', 'Black-masked', 'Nyasa', 'Black-cheeked'))
     OR (s.code = 'Finch' AND b.name = 'Java Sparrow')
     OR (s.code = 'Tortoise' AND b.name IN ('Russian Tortoise', 'Hermann', 'Sulcata', 'Red-footed'))
     OR (s.code = 'Turtle' AND b.name = 'Box Turtle')
     OR (s.code = 'Gecko' AND b.name = 'Day Gecko')
     OR (s.code = 'Chameleon' AND b.name IN ('Veiled', 'Panther', 'Jackson', 'Fischer'))
     OR (s.code = 'Snake' AND b.name IN ('Ball Python', 'Boa Constrictor'))
     OR (s.code = 'Axolotl' AND b.name NOT IN ('Mixed', 'Other')));

UPDATE marketplace_listings l
   SET status = 'rejected', updated_at = NOW(),
       rejection_reason = 'This animal is protected wildlife under India''s Wild Life (Protection) Act, so it cannot be offered for sale. The listing was closed.'
 WHERE l.status NOT IN ('deleted', 'rejected', 'rehomed', 'sold', 'expired')
   AND EXISTS (
     SELECT 1 FROM master_species s
       LEFT JOIN master_breeds b ON b.species_id = s.id AND b.legal_hold IS NOT NULL AND LOWER(b.name) = LOWER(COALESCE(l.breed, ''))
      WHERE (LOWER(s.code) = LOWER(COALESCE(l.species, '')) OR LOWER(s.label) = LOWER(COALESCE(l.species, '')))
        AND (s.legal_hold IS NOT NULL OR b.id IS NOT NULL));
