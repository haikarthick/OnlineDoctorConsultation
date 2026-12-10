-- ORPH-213 (owner confirmed 2026-12-03): the platform has no holidays (owner rule 2026-11-26). A holiday is one doctor's own
-- day off (vet_date_overrides). Migration 079 already moved every doctor's own future holiday there; nothing reads or writes
-- this table any more, so it is removed. Rows left in it were platform-wide or past or part-day entries that blocked nobody.
DROP TABLE IF EXISTS hospital_holidays;
