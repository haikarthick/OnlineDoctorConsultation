-- 137: deworming plans on the same plan engine as vaccines (VPR-097), so due dates, reminders, the farm's due list and the
-- card come from one source. A protocol is now of a kind: 'vaccine' (every existing row) or 'deworming'.
ALTER TABLE vaccine_protocols ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'vaccine';
DO $k$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vaccine_protocols_kind_ck') THEN
    ALTER TABLE vaccine_protocols ADD CONSTRAINT vaccine_protocols_kind_ck CHECK (kind IN ('vaccine', 'deworming'));
  END IF;
END $k$;

-- One row per dose. Recording series dose 1 used to add a second "dose 2" a booster interval later next to the one the
-- series had already made (the insert relied on a unique key that did not exist). Waiting duplicates are removed, keeping
-- the first one made; the key is added only when no duplicate is left, so old data can never stop a deploy.
DELETE FROM vaccine_schedule d
 USING vaccine_schedule k
 WHERE d.animal_id = k.animal_id AND d.protocol_id = k.protocol_id AND d.dose_number = k.dose_number
   AND d.status IN ('pending', 'overdue') AND d.vaccination_record_id IS NULL
   AND (k.status NOT IN ('pending', 'overdue') OR k.created_at < d.created_at OR (k.created_at = d.created_at AND k.id < d.id));
DO $u$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM vaccine_schedule GROUP BY animal_id, protocol_id, dose_number HAVING COUNT(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_vaccine_schedule_dose ON vaccine_schedule (animal_id, protocol_id, dose_number);
  END IF;
END $u$;

-- Starter deworming plans, added once (an admin's edits, and plans an admin switched off, are never undone). Values follow
-- CAPC/ESCCAP for dogs and cats and TNAU/NDDB/ICAR-CSWRI practice for livestock; a vet confirms them in Admin, Vaccine
-- protocols (VPR-135). Poultry, pigs and horses are left for a vet to add: flock deworming belongs with batch records.
DO $dw$ BEGIN
IF NOT EXISTS (SELECT 1 FROM vaccine_protocols WHERE kind = 'deworming') THEN
INSERT INTO vaccine_protocols (
  id, kind, name, disease, species, applicable_gender, min_age_weeks, max_age_weeks,
  vaccine_category, is_zoonotic, initial_dose_age_weeks, booster_interval_days,
  series_dose_count, series_interval_days, route, regulatory_standard, seasonal_window, country, notes
) VALUES
('a9000000-0000-0000-0000-0000000d0001', 'deworming', 'Puppy deworming', 'Roundworms and hookworms',
 ARRAY['dog'], 'all', NULL, 26, 'core', true, 2, 30, 4, 14, 'oral', 'CAPC, ESCCAP GL1', NULL, 'ALL',
 'At 2, 4, 6 and 8 weeks, then every month until 6 months. Deworm the mother at the same time: worms pass through her milk. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0002', 'deworming', 'Adult dog deworming', 'Roundworms, hookworms, whipworms and tapeworms',
 ARRAY['dog'], 'all', 26, NULL, 'core', true, 26, 90, 1, 0, 'oral', 'ESCCAP GL1', NULL, 'ALL',
 'At least four times a year; monthly where the risk is high. Never give a dog a livestock ivermectin or cattle bolus: collie-type breeds can die of it. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0003', 'deworming', 'Kitten deworming', 'Roundworms and hookworms',
 ARRAY['cat'], 'all', NULL, 26, 'core', true, 3, 30, 4, 14, 'oral', 'ESCCAP GL1', NULL, 'ALL',
 'From 3 weeks every 2 weeks, then every month until 6 months. Deworm the nursing mother too. Cat products only. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0004', 'deworming', 'Adult cat deworming', 'Roundworms and tapeworms',
 ARRAY['cat'], 'all', 26, NULL, 'core', true, 26, 90, 1, 0, 'oral', 'ESCCAP GL1', NULL, 'ALL',
 'Cat products only. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0005', 'deworming', 'Calf deworming', 'Roundworms (Toxocara in buffalo calves) and stomach worms',
 ARRAY['cattle','buffalo'], 'all', NULL, 26, 'core', false, 2, 30, 1, 0, 'oral', 'TNAU, NDDB calf rearing', NULL, 'IN',
 'The first dose at 10-14 days is the one that saves buffalo calves. Then every month until 6 months. Diarrhoea, a bad smell or a pot belly: call the vet. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0006', 'deworming', 'Young cattle and buffalo deworming', 'Stomach worms, liver fluke and amphistomes',
 ARRAY['cattle','buffalo'], 'all', 26, 104, 'core', false, 26, 90, 1, 0, 'oral', 'TNAU, NDDB', NULL, 'IN',
 'Every 3 months from 6 months to 2 years: growing heifers carry the heaviest worm load. Weigh or tape-measure before dosing. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0007', 'deworming', 'Adult cattle and buffalo deworming', 'Stomach worms, liver fluke and amphistomes',
 ARRAY['cattle','buffalo'], 'all', 104, NULL, 'core', false, 104, 180, 1, 0, 'oral', 'TNAU, NDDB', 'Before and after the monsoon', 'IN',
 'Twice a year; ask your vet to set the dates before and after the monsoon. Milk and meat must be held back for the days on the drug label. Many ivermectin injections are not for animals in milk. No albendazole in the first 45 days of pregnancy. Liver fluke needs a flukicide chosen after a dung test. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0008', 'deworming', 'Kid and lamb deworming', 'Stomach worms (Haemonchus) and tapeworms',
 ARRAY['goat','sheep'], 'all', NULL, 26, 'core', false, 8, 60, 1, 0, 'oral', 'ICAR-CSWRI', NULL, 'IN',
 'From 2 months, every 2 months until 6 months. Scours at 3-8 weeks is usually coccidiosis, which a dewormer does not treat: see the vet. Dose by body weight, given or advised by your vet.'),
('a9000000-0000-0000-0000-0000000d0009', 'deworming', 'Adult sheep and goat deworming', 'Stomach worms (Haemonchus), liver fluke and tapeworms',
 ARRAY['goat','sheep'], 'all', 26, NULL, 'core', false, 26, 120, 1, 0, 'oral', 'ICAR-CSWRI strategic deworming', 'Before and after the monsoon; also mid-monsoon in heavy rain', 'IN',
 'Dose for the heaviest animal, never under-dose, and change the drug group each year: worms here resist many drugs. Check for pale eyelids (FAMACHA). Goat milk is held back for the days on the drug label. No albendazole in early pregnancy. Dose by body weight, given or advised by your vet.')
ON CONFLICT (id) DO NOTHING;
END IF;
END $dw$;
