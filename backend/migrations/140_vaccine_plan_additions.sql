-- 140: the vaccine plans an Indian practice still missed (VPR-135). Lumpy skin disease, enterotoxaemia, sheep pox,
-- goat pox, classical swine fever, theileriosis, and the chicken plans (Ranikhet in three steps, Marek's, Gumboro,
-- fowl pox). Values follow DAHD/NADCP, IVRI, ICAR and the vaccine labels; a vet confirms them in Admin, Vaccine
-- protocols. Each plan is added once: an admin's edits, and plans an admin switched off, are never undone.
-- Rabies after a bite starts on the bite date, not at an age, so it is not an age plan here.

-- Chicken vaccines go in the eye, in the drinking water or in the wing web.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
     WHERE rel.relname = 'vaccine_protocols' AND rel.relnamespace = current_schema()::regnamespace
       AND con.contype = 'c' AND pg_get_constraintdef(con.oid) ILIKE '%route%'
  LOOP
    EXECUTE format('ALTER TABLE vaccine_protocols DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE vaccine_protocols ADD CONSTRAINT vaccine_protocols_route_check
    CHECK (route IN ('intramuscular','subcutaneous','intranasal','oral','intravenous','topical',
                     'ocular','drinking_water','wing_web'));
END $$;

-- A plan is skipped when an admin already keeps one for the same disease and one of the same species.
INSERT INTO vaccine_protocols (
  id, kind, name, disease, species, applicable_gender, min_age_weeks, max_age_weeks,
  vaccine_category, is_zoonotic, initial_dose_age_weeks, booster_interval_days,
  series_dose_count, series_interval_days, route, regulatory_standard, seasonal_window, country, notes
)
SELECT v.id::uuid, v.kind, v.name, v.disease, v.species, v.applicable_gender, v.min_age_weeks, v.max_age_weeks,
       v.vaccine_category, v.is_zoonotic, v.initial_dose_age_weeks, v.booster_interval_days,
       v.series_dose_count, v.series_interval_days, v.route, v.regulatory_standard, v.seasonal_window, v.country, v.notes
  FROM (VALUES
('a9000000-0000-0000-0000-0000000e0001', 'vaccine', 'Lumpy Skin Disease Vaccine (Goat pox Uttarkashi or Lumpi-ProVacInd)', 'Lumpy Skin Disease (LSD)',
 ARRAY['cattle','buffalo'], 'all', 16, NULL, 'mandatory_govt', false, 16, 365, 1, 0, 'subcutaneous',
 'DAHD LSD advisory, IVRI', 'Before the fly and mosquito season (pre-monsoon)', 'IN',
 'Every year before the rains. A new needle for every animal. Keep flies and mosquitoes down. Do not vaccinate a sick animal. Lumpi-ProVacInd can be given from 3 months.'),
('a9000000-0000-0000-0000-0000000e0002', 'vaccine', 'Enterotoxaemia Vaccine (ET)', 'Enterotoxaemia (pulpy kidney)',
 ARRAY['sheep','goat'], 'all', 16, NULL, 'core', false, 16, 365, 2, 21, 'subcutaneous',
 'ICAR-CSWRI, IVRI', 'May, before the monsoon', 'IN',
 'One dose does not protect: give the second dose 3 weeks later. Avoid sudden grain or lush grass. Vaccinating ewes and does 2 to 4 weeks before lambing or kidding protects the young.'),
('a9000000-0000-0000-0000-0000000e0003', 'vaccine', 'Sheep Pox Vaccine', 'Sheep pox',
 ARRAY['sheep'], 'all', 12, NULL, 'core', false, 12, 365, 1, 0, 'subcutaneous',
 'IVRI', 'Any season, not during an outbreak', 'IN',
 'Sheep vaccine for sheep only; goats need the goat pox vaccine.'),
('a9000000-0000-0000-0000-0000000e0004', 'vaccine', 'Goat Pox Vaccine (Uttarkashi)', 'Goat pox',
 ARRAY['goat'], 'all', 12, NULL, 'core', false, 12, 365, 1, 0, 'subcutaneous',
 'IVRI', 'Any season', 'IN',
 'Goats only. Ask your vet before vaccinating a doe in the last month of pregnancy.'),
('a9000000-0000-0000-0000-0000000e0005', 'vaccine', 'Classical Swine Fever Vaccine (IVRI cell culture)', 'Classical Swine Fever (CSF)',
 ARRAY['pig'], 'all', 8, NULL, 'mandatory_govt', false, 8, 365, 1, 0, 'subcutaneous',
 'DAHD CSF control programme, IVRI', 'Any season', 'IN',
 'Vaccinate sows before mating, not while pregnant. African swine fever has no vaccine: keep visitors out and never feed swill.'),
('a9000000-0000-0000-0000-0000000e0006', 'vaccine', 'Theileriosis Vaccine (Rakshavac-T)', 'Tropical theileriosis',
 ARRAY['cattle'], 'all', 8, NULL, 'non_core', false, 8, 0, 1, 0, 'subcutaneous',
 'IIL label', 'Before the tick season', 'IN',
 'For crossbred and exotic cattle only; local breeds rarely need it. Given once. Do not give buparvaquone or oxytetracycline for 3 weeks after. The vaccine needs a liquid-nitrogen cold chain.'),
('a9000000-0000-0000-0000-0000000e0007', 'vaccine', 'Ranikhet Disease Vaccine, first dose (Lasota F1)', 'Ranikhet disease (Newcastle disease)',
 ARRAY['chicken'], 'all', NULL, 2, 'core', false, 1, 0, 1, 0, 'ocular',
 'DAHD poultry vaccination schedule', 'Any season', 'IN',
 'One drop in the eye or nostril at 5 to 7 days old. Vaccinate the whole batch on the same day.'),
('a9000000-0000-0000-0000-0000000e0008', 'vaccine', 'Ranikhet Disease Vaccine, second dose (Lasota)', 'Ranikhet disease (Newcastle disease)',
 ARRAY['chicken'], 'all', 3, 8, 'core', false, 4, 0, 1, 0, 'drinking_water',
 'DAHD poultry vaccination schedule', 'Any season', 'IN',
 'In drinking water with no chlorine, used up within 2 hours; hold back water for an hour first so every bird drinks. Broilers sold at about 6 weeks need only the first two doses.'),
('a9000000-0000-0000-0000-0000000e0009', 'vaccine', 'Ranikhet Disease Vaccine, booster (R2B Mukteswar)', 'Ranikhet disease (Newcastle disease)',
 ARRAY['chicken'], 'all', 8, NULL, 'core', false, 8, 0, 1, 0, 'subcutaneous',
 'DAHD poultry vaccination schedule', 'Any season', 'IN',
 'For layers and backyard birds at 8 to 9 weeks. Afterwards your vet may repeat Lasota in the water every 2 to 3 months.'),
('a9000000-0000-0000-0000-0000000e0010', 'vaccine', 'Marek''s Disease Vaccine', 'Marek''s disease',
 ARRAY['chicken'], 'all', NULL, 1, 'core', false, 0, 0, 1, 0, 'subcutaneous',
 'Hatchery practice', 'Any season', 'ALL',
 'Given at the hatchery on the day of hatch; it cannot be given later at home. Ask the hatchery for the vaccination certificate when the chicks arrive.'),
('a9000000-0000-0000-0000-0000000e0011', 'vaccine', 'Gumboro Vaccine (IBD, intermediate strain)', 'Gumboro (infectious bursal disease)',
 ARRAY['chicken'], 'all', 1, 6, 'core', false, 2, 0, 2, 12, 'drinking_water',
 'DAHD poultry vaccination schedule', 'Any season', 'IN',
 'Two doses 10 to 14 days apart, in drinking water with no chlorine, used up within 2 hours.'),
('a9000000-0000-0000-0000-0000000e0012', 'vaccine', 'Fowl Pox Vaccine', 'Fowl pox',
 ARRAY['chicken'], 'all', 6, NULL, 'core', false, 6, 0, 1, 0, 'wing_web',
 'DAHD poultry vaccination schedule', 'Any season', 'IN',
 'Pricked into the wing web. Layers are given it again at 16 to 18 weeks, before laying starts.')
) AS v(id, kind, name, disease, species, applicable_gender, min_age_weeks, max_age_weeks, vaccine_category, is_zoonotic, initial_dose_age_weeks, booster_interval_days, series_dose_count, series_interval_days, route, regulatory_standard, seasonal_window, country, notes)
 WHERE NOT EXISTS (SELECT 1 FROM vaccine_protocols p WHERE p.id = v.id::uuid)
   AND NOT EXISTS (SELECT 1 FROM vaccine_protocols p
                    WHERE LOWER(p.disease) = LOWER(v.disease)
                      AND p.id::text NOT LIKE 'a9000000-0000-0000-0000-0000000e%'
                      AND EXISTS (SELECT 1 FROM unnest(p.species) ps WHERE LOWER(ps) = ANY(v.species)))
ON CONFLICT (id) DO NOTHING;
