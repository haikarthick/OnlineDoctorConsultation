-- 099: the starter set held the same vaccine twice for dogs and cats (VPR-015). One plan each stays; the second copy is
-- switched off, unless an animal is already on it. Annual boosters are kept; a vet should confirm the intervals.
UPDATE vaccine_protocols p SET is_active = false, updated_at = NOW()
 WHERE p.id IN ('a9000000-0000-0000-0000-000000000020', 'a9000000-0000-0000-0000-000000000021', 'a9000000-0000-0000-0000-000000000022',
                'a9000000-0000-0000-0000-000000000023', 'a9000000-0000-0000-0000-000000000025', 'a9000000-0000-0000-0000-000000000026',
                'a9000000-0000-0000-0000-000000000027')
   AND p.is_active = true
   AND NOT EXISTS (SELECT 1 FROM animal_vaccine_assignments a WHERE a.protocol_id = p.id);
