-- 096: a starter set of vaccine plans on every install (VPR-015). They lived only in the demo seed, so a real install had
-- none. Filled only when the table is empty, so an admin's edits and removals are never undone. A vet should review the
-- values in Admin, Vaccine protocols.
DO $vp$ BEGIN
IF NOT EXISTS (SELECT 1 FROM vaccine_protocols) THEN
INSERT INTO vaccine_protocols (
  id, name, disease, species, applicable_gender, min_age_weeks, max_age_weeks,
  vaccine_category, is_zoonotic, initial_dose_age_weeks, booster_interval_days,
  series_dose_count, series_interval_days, route, dosage_ml, site,
  regulatory_body, regulatory_standard, seasonal_window, country, notes
) VALUES

-- ── INDIA LIVESTOCK ──────────────────────────────────────────────

-- FMD (Foot and Mouth Disease) - cattle/buffalo/sheep/goat - mandatory biannual
('a9000000-0000-0000-0000-000000000001',
 'FMD Vaccine (O+A+Asia1)', 'Foot and Mouth Disease (FMD)',
 ARRAY['cattle','buffalo','sheep','goat','pig'], 'all', 12, NULL,
 'mandatory_govt', false, 12, 182, 1, 0,
 'intramuscular', '2 ml', 'Neck muscle',
 'DAHD (India)', 'DAHD Policy 2019, Animal Husbandry Commissioner Circular',
 'May-June and November-December', 'IN',
 'Mandatory biannual vaccination drive under GoI FMD-CP. Trivalent O+A+Asia1 strains. Cold chain required.'),

-- Black Quarter (BQ / Blackleg) - cattle/buffalo - annual pre-monsoon
('a9000000-0000-0000-0000-000000000002',
 'BQ Vaccine (Black Quarter)', 'Black Quarter (Blackleg)',
 ARRAY['cattle','buffalo'], 'all', 6, NULL,
 'mandatory_govt', false, 6, 365, 1, 0,
 'subcutaneous', '2 ml', 'Shoulder',
 'DAHD (India)', 'DAHD Annual Vaccination Schedule',
 'Pre-monsoon (April-May)', 'IN',
 'Annual pre-monsoon vaccination. Particularly important for calves 6 months-3 years. Combined HS+BQ vaccines available.'),

-- Haemorrhagic Septicaemia (HS) - cattle/buffalo - annual pre-monsoon
('a9000000-0000-0000-0000-000000000003',
 'HS Vaccine (Haemorrhagic Septicaemia)', 'Haemorrhagic Septicaemia (HS)',
 ARRAY['cattle','buffalo'], 'all', 6, NULL,
 'mandatory_govt', false, 6, 365, 1, 0,
 'subcutaneous', '2 ml', 'Shoulder',
 'DAHD (India)', 'DAHD Annual Vaccination Schedule',
 'Pre-monsoon (April-May)', 'IN',
 'Annual pre-monsoon. High endemicity in India. Pasteurella multocida types B:2 and E:2. Often combined with BQ.'),

-- PPR (Peste des Petits Ruminants) - sheep/goat - once every 3 years
('a9000000-0000-0000-0000-000000000004',
 'PPR Vaccine', 'Peste des Petits Ruminants (PPR)',
 ARRAY['sheep','goat'], 'all', 4, NULL,
 'mandatory_govt', false, 4, 1095, 1, 0,
 'subcutaneous', '1 ml', 'Neck or shoulder',
 'DAHD (India)', 'DAHD PPR Eradication Programme 2021',
 'Any season', 'IN',
 'Single dose provides immunity for 3 years. National eradication programme target: 2030. OIE-listed disease.'),

-- Brucellosis S19 - heifers only (female cattle 4-8 months)
('a9000000-0000-0000-0000-000000000005',
 'Brucellosis S19 (Conjunctival)', 'Brucellosis (Contagious Abortion)',
 ARRAY['cattle'], 'female', 16, 32,
 'mandatory_govt', true, 16, 0, 1, 0,
 'intranasal', '2 ml', 'Conjunctival sac',
 'DAHD (India)', 'DAHD Brucellosis Control Programme',
 'Any season', 'IN',
 'One-time vaccination for female calves 4-8 months only. Zoonotic - precautions required. Do NOT vaccinate pregnant animals.'),

-- Anthrax - endemic areas, various species
('a9000000-0000-0000-0000-000000000006',
 'Anthrax Spore Vaccine', 'Anthrax',
 ARRAY['cattle','buffalo','sheep','goat','horse'], 'all', 8, NULL,
 'mandatory_govt', true, 8, 365, 1, 0,
 'subcutaneous', '1 ml', 'Shoulder or neck',
 'DAHD (India)', 'DAHD Regional Outbreak Protocol',
 'Pre-monsoon (April-May)', 'IN',
 'Annual vaccination in endemically affected districts. Sterne strain spore vaccine. Zoonotic - high risk.'),

-- Rabies - all species, zoonotic, legally mandated
('a9000000-0000-0000-0000-000000000007',
 'Rabies Vaccine (Annual)', 'Rabies',
 ARRAY['dog','cat','cattle','buffalo','sheep','goat','horse','rabbit'], 'all', 12, NULL,
 'legally_mandated', true, 12, 365, 1, 0,
 'intramuscular', '1 ml', 'Neck muscle',
 'DAHD / AHL (India)', 'Prevention of Cruelty to Animals Act 1960, NHM Rabies Control',
 'Any season', 'IN',
 'Annual booster mandatory for dogs and cats. Zoonotic - 100% fatal without prophylaxis. PrEP for high-risk exposure.'),

-- Etec/Rota Calf Scours - dairy calves
('a9000000-0000-0000-0000-000000000008',
 'Calf Scours Vaccine (Rotavirus/Coronavirus/E.coli)', 'Calf Scours (Neonatal Diarrhea)',
 ARRAY['cattle','buffalo'], 'female', 28, NULL,
 'non_core', false, 28, 365, 1, 0,
 'intramuscular', '2 ml', 'Neck muscle',
 'Manufacturer / IVRI', 'IVRI Recommendations',
 'Any season - vaccinate dry cows 3-6 weeks before calving', 'IN',
 'Vaccinate dry cows. Colostral antibodies protect newborn calves. Recommended for intensive dairy farms.'),

-- ── COMPANION ANIMALS ────────────────────────────────────────────

-- DA2PP (Core dogs) - distemper, adenovirus type 2, parvovirus, parainfluenza
('a9000000-0000-0000-0000-000000000009',
 'DA2PP (Core Dog Vaccine)', 'Canine Distemper / Parvovirus / Adenovirus-2 / Parainfluenza',
 ARRAY['dog'], 'all', 6, NULL,
 'core', false, 6, 365, 4, 28,
 'subcutaneous', '1 ml', 'Scruff of neck',
 'WSAVA', 'WSAVA Vaccination Guidelines 2022',
 'Any season', 'ALL',
 'Puppy series: doses at 6-8wk, 10-12wk, 14-16wk, 18-20wk. First adult booster at 1 year, then every 3 years (triennial). Killed or MLV.'),

-- FVRCP (Core cats) - feline viral rhinotracheitis, calicivirus, panleukopenia
('a9000000-0000-0000-0000-000000000010',
 'FVRCP (Core Cat Vaccine)', 'Feline Viral Rhinotracheitis / Calicivirus / Panleukopenia',
 ARRAY['cat'], 'all', 6, NULL,
 'core', false, 6, 365, 3, 28,
 'subcutaneous', '1 ml', 'Scruff of neck',
 'WSAVA', 'WSAVA Vaccination Guidelines 2022',
 'Any season', 'ALL',
 'Kitten series: doses at 6-8wk, 10-12wk, 14-16wk. Adult booster at 1 year, then triennial. Panleukopenia immunity may last 7+ years.'),

-- Bordetella (dogs) - kennel cough, non-core but recommended for social dogs
('a9000000-0000-0000-0000-000000000011',
 'Bordetella (Kennel Cough)', 'Canine Infectious Respiratory Disease (Bordetella bronchiseptica)',
 ARRAY['dog'], 'all', 8, NULL,
 'non_core', false, 8, 365, 1, 0,
 'intranasal', '1 ml', 'Nasal instillation',
 'WSAVA', 'WSAVA Non-Core Vaccination Recommendations 2022',
 'Any season - ideally 1-2 weeks before boarding/kennels', 'ALL',
 'Annual. Recommended for dogs attending kennels, dog shows, doggy daycare. Intranasal preferred over injectable.'),

-- Leptospirosis (dogs) - non-core but recommended in India
('a9000000-0000-0000-0000-000000000012',
 'Leptospirosis (Lepto4)', 'Leptospirosis',
 ARRAY['dog'], 'all', 8, NULL,
 'non_core', true, 8, 365, 2, 21,
 'subcutaneous', '1 ml', 'Scruff of neck',
 'WSAVA', 'WSAVA Non-Core + DAHD Zoonotic Risk Assessment India',
 'Any season - pre-monsoon ideal', 'ALL',
 'Annual. Zoonotic. High risk in India monsoon flooding areas. 2-dose primary series 3 weeks apart.'),

-- Feline Leukemia (FeLV) - non-core cats
('a9000000-0000-0000-0000-000000000013',
 'FeLV (Feline Leukemia Virus)', 'Feline Leukemia',
 ARRAY['cat'], 'all', 8, NULL,
 'non_core', false, 8, 365, 2, 21,
 'subcutaneous', '1 ml', 'Left hind limb',
 'WSAVA', 'WSAVA Non-Core Vaccination Recommendations 2022',
 'Any season', 'ALL',
 'For cats with outdoor access or in multi-cat households. 2-dose primary series then annual. Test before vaccinating.'),

-- ── EQUINE ───────────────────────────────────────────────────────

-- Equine Tetanus - annual
('a9000000-0000-0000-0000-000000000014',
 'Equine Tetanus Toxoid', 'Tetanus (Clostridium tetani)',
 ARRAY['horse'], 'all', 12, NULL,
 'core', false, 12, 365, 1, 0,
 'intramuscular', '1 ml', 'Neck muscle',
 'BEVA / AAEP', 'BEVA Vaccination Guidelines 2023',
 'Any season', 'ALL',
 'Annual core vaccination for all horses. Primary series: 2 doses 4 weeks apart. Foals: start at 3 months.'),

-- EHV-1/4 (Equine Herpesvirus) - biannual
('a9000000-0000-0000-0000-000000000015',
 'EHV-1/4 (Equine Herpesvirus)', 'Equine Herpesvirus Rhinopneumonitis',
 ARRAY['horse'], 'all', 12, NULL,
 'core', false, 12, 182, 1, 0,
 'intramuscular', '1 ml', 'Neck muscle',
 'BEVA / AAEP', 'BEVA Vaccination Guidelines 2023',
 'Any season - booster every 6 months', 'ALL',
 'Biannual. Particularly important for pregnant mares (booster at 5, 7, and 9 months gestation).'),

-- Equine Influenza - biannual
('a9000000-0000-0000-0000-000000000016',
 'Equine Influenza', 'Equine Influenza',
 ARRAY['horse'], 'all', 24, NULL,
 'core', false, 24, 182, 2, 21,
 'intramuscular', '1 ml', 'Neck muscle',
 'BEVA / OIE', 'OIE Terrestrial Animal Health Code, BEVA Guidelines 2023',
 'Any season', 'ALL',
 'Biannual. Primary series: 2 doses 3-6 weeks apart. Required for most competition events.'),

-- ── DOGS ─────────────────────────────────────────────────────

-- Rabies - dog - annual/triennial (required by law in most countries)
('a9000000-0000-0000-0000-000000000020',
 'Rabies (Canine)', 'Rabies',
 ARRAY['dog'], 'all', 12, NULL,
 'mandatory_govt', true, 12, 365, 1, 0,
 'subcutaneous', '1 ml', 'Right rear leg',
 'WSAVA / BVA', 'WSAVA Vaccination Guidelines 2022, Local Rabies Control Act',
 'Any season', 'ALL',
 'Core vaccine. Legally mandatory in most countries. First dose at 12 weeks, booster at 1 year, then annually or every 3 years depending on vaccine label and local law.'),

-- DHPP (Distemper-Hepatitis-Parvovirus-Parainfluenza) - core puppy series
('a9000000-0000-0000-0000-000000000021',
 'DHPP (Distemper, Hepatitis, Parvo, Para-Influenza)', 'Canine Distemper / Hepatitis / Parvovirus / Parainfluenza',
 ARRAY['dog'], 'all', 6, NULL,
 'core', false, 6, 1095, 3, 21,
 'subcutaneous', '1 ml', 'Right shoulder',
 'WSAVA / AAHA', 'WSAVA Vaccination Guidelines 2022, AAHA Canine Vaccination Guidelines 2022',
 'Any season', 'ALL',
 'Core. Puppy series: 6, 9, 12 weeks then booster at 1 year, then every 3 years. Do not skip - parvovirus is highly fatal in unvaccinated puppies.'),

-- Bordetella (Kennel Cough) - annual
('a9000000-0000-0000-0000-000000000022',
 'Bordetella bronchiseptica (Kennel Cough)', 'Infectious Tracheobronchitis',
 ARRAY['dog'], 'all', 8, NULL,
 'non_core', false, 8, 365, 1, 0,
 'intranasal', '1 ml', 'Intranasal',
 'WSAVA / AAHA', 'WSAVA Vaccination Guidelines 2022',
 'Any season - required before boarding/kenneling', 'ALL',
 'Non-core but recommended for all social dogs. Intranasal preferred. Required by most boarding facilities and dog parks.'),

-- Leptospirosis - annual
('a9000000-0000-0000-0000-000000000023',
 'Leptospirosis (L4)', 'Leptospirosis',
 ARRAY['dog'], 'all', 8, NULL,
 'non_core', true, 8, 365, 2, 21,
 'subcutaneous', '1 ml', 'Left shoulder',
 'WSAVA / AAHA', 'WSAVA Vaccination Guidelines 2022',
 'Any season - higher risk in monsoon/wet season', 'ALL',
 'Zoonotic. Non-core but strongly recommended in endemic areas. Annual boosters required for maintained immunity. L4 covers 4 serovars.'),

-- Canine Influenza (H3N2/H3N8) - biannual
('a9000000-0000-0000-0000-000000000024',
 'Canine Influenza (H3N2/H3N8)', 'Canine Influenza',
 ARRAY['dog'], 'all', 6, NULL,
 'non_core', false, 6, 182, 2, 21,
 'subcutaneous', '1 ml', 'Right shoulder',
 'AAHA', 'AAHA Canine Vaccination Guidelines 2022',
 'Any season', 'ALL',
 'Non-core. Recommended for dogs with frequent exposure (shows, boarding, shelters). Primary 2-dose series 3 weeks apart, then biannual boosters.'),

-- ── CATS ─────────────────────────────────────────────────────

-- Rabies (Feline) - annual
('a9000000-0000-0000-0000-000000000025',
 'Rabies (Feline)', 'Rabies',
 ARRAY['cat'], 'all', 12, NULL,
 'mandatory_govt', true, 12, 365, 1, 0,
 'subcutaneous', '1 ml', 'Right rear leg',
 'WSAVA / ABCD', 'WSAVA Vaccination Guidelines 2022, ABCD Guidelines 2023',
 'Any season', 'ALL',
 'Core. Legally mandatory in most jurisdictions. Annual or 3-year vaccine depending on product label.'),

-- FVRCP (Feline Distemper+Calici+Herpes) - triennial
('a9000000-0000-0000-0000-000000000026',
 'FVRCP (Feline Panleukopenia, Herpesvirus, Calicivirus)', 'Feline Panleukopenia / Herpesvirus / Calicivirus',
 ARRAY['cat'], 'all', 6, NULL,
 'core', false, 6, 1095, 3, 21,
 'subcutaneous', '1 ml', 'Right shoulder',
 'WSAVA / ABCD', 'WSAVA Vaccination Guidelines 2022',
 'Any season', 'ALL',
 'Core. Kitten series at 6, 9, 12 weeks. Booster at 1 year then every 3 years. Highly effective. Panleukopenia (feline parvo) is often fatal without vaccination.'),

-- FeLV (Feline Leukemia) - annual
('a9000000-0000-0000-0000-000000000027',
 'FeLV (Feline Leukemia Virus)', 'Feline Leukemia',
 ARRAY['cat'], 'all', 8, NULL,
 'non_core', false, 8, 365, 2, 21,
 'subcutaneous', '1 ml', 'Left rear leg',
 'WSAVA / ABCD', 'WSAVA Vaccination Guidelines 2022, ABCD Guidelines 2023',
 'Any season', 'ALL',
 'Non-core but recommended for outdoor or multi-cat household cats. Primary 2-dose series 3-4 weeks apart. Annual boosters for at-risk cats.')

ON CONFLICT (id) DO NOTHING;
END IF;
END $vp$;
