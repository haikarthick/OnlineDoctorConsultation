-- 170: a vet's prescription line marked "not for milking or laying animals" holds milk and eggs back with no end date (HP-045),
-- cleared once per prescription on the vet's word by the farm owner, a manager, the farm vet or the prescribing vet (HP-049,
-- HP-050), with the same evidence as a farmer's own entry (migration 169). The weekly reminder for an open hold (HP-046) waits
-- this many days, editable on Admin > Farm advice & rules. Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS milk_hold_cleared_on DATE;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS milk_hold_cleared_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS milk_hold_vet_name VARCHAR(120);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS milk_hold_clear_note VARCHAR(500);

INSERT INTO system_settings (key, value, category, description) VALUES
  ('farm.withdrawal.open_hold_reminder_days', '7', 'farm',
   'Milk and eggs held with no end date ("not for milking or laying animals"): the farm owner, managers and farm vet are reminded this many days after the last dose, and again every this many days until the hold is cleared.'),
  ('farm.withdrawal.open_hold_min_milk_days', '7', 'farm',
   'Milk held with no end date: never cleared sooner than this many days after the last dose (EU cascade minimum; no Indian figure is published).'),
  ('farm.withdrawal.open_hold_min_egg_days', '10', 'farm',
   'Eggs held with no end date: never cleared sooner than this many days after the last dose (EU cascade minimum; no Indian figure is published).')
ON CONFLICT (key) DO NOTHING;
