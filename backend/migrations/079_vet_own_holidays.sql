-- The platform has no holidays (owner rule 2026-11-26): a holiday belongs to one doctor and is that doctor's day off.
-- What a doctor had added to the old platform-wide list (today onwards) becomes their own day off. Moved, so that a day
-- the doctor later removes does not come back.
INSERT INTO vet_date_overrides (veterinarian_id, override_date, override_type, reason, created_by)
SELECT h.created_by, h.holiday_date, 'unavailable', h.name, h.created_by
  FROM hospital_holidays h JOIN users u ON u.id = h.created_by AND u.role = 'veterinarian'
 WHERE h.is_full_day = true AND h.holiday_date >= CURRENT_DATE
ON CONFLICT (veterinarian_id, override_date) DO NOTHING;

DELETE FROM hospital_holidays h USING users u
 WHERE u.id = h.created_by AND u.role = 'veterinarian' AND h.is_full_day = true AND h.holiday_date >= CURRENT_DATE;
