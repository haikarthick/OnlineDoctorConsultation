-- 144: rabies after a bite (VPR-135). It starts on the day of the bite, not at an age, so it is its own action on the
-- animal ("It was bitten"), never a plan picked from the age list. dose_days are the days after the first dose on which
-- each dose falls. Values follow the WHO / WOAH post-exposure pattern used in India (a vaccinated animal: the bite day and
-- day 3; an unvaccinated one: days 0, 3, 7, 14 and 28); a vet confirms them in Admin, Vaccine protocols.
-- An admin's edits are never undone: each plan is added once.
ALTER TABLE vaccine_protocols ADD COLUMN IF NOT EXISTS after_bite BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE vaccine_protocols ADD COLUMN IF NOT EXISTS dose_days INTEGER[];

INSERT INTO vaccine_protocols (
  id, kind, name, disease, species, applicable_gender, vaccine_category, is_zoonotic, initial_dose_age_weeks,
  booster_interval_days, series_dose_count, series_interval_days, route, regulatory_standard, country, notes, after_bite, dose_days
) VALUES
('a9000000-0000-0000-0000-0000000e0013', 'vaccine', 'Rabies after a bite - animal with a valid rabies vaccination', 'Rabies',
 ARRAY['dog','cat','cattle','buffalo','goat','sheep','horse','pig'], 'all', 'core', true, NULL, 0, 2, 3, 'intramuscular',
 'WHO / WOAH post-exposure guidance', 'IN',
 'Started from the day of the bite. Two doses: the bite day and day 3. Wash the wound with soap and running water for 15 minutes. Keep the animal watched for 10 days and tell the vet at once if it changes. If a person was bitten too, they see a doctor the same day.',
 true, ARRAY[0, 3]),
('a9000000-0000-0000-0000-0000000e0014', 'vaccine', 'Rabies after a bite - animal never vaccinated or not up to date', 'Rabies',
 ARRAY['dog','cat','cattle','buffalo','goat','sheep','horse','pig'], 'all', 'core', true, NULL, 0, 5, 7, 'intramuscular',
 'WHO / WOAH post-exposure guidance', 'IN',
 'Started from the day of the bite. Five doses: the bite day and days 3, 7, 14 and 28. Wash the wound with soap and running water for 15 minutes. Keep the animal apart and watched; the vet decides on isolation. If a person was bitten too, they see a doctor the same day.',
 true, ARRAY[0, 3, 7, 14, 28])
ON CONFLICT (id) DO NOTHING;
