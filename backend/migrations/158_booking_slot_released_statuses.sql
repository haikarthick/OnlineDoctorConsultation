-- 158: a slot is free again once its booking is cancelled, missed, rescheduled, its payment hold expired, or it was referred
-- (launch sweep L2, 2026-12-29). The old index freed only cancelled and missed, while the booking check (vetClientRule
-- DEAD_BOOKING_STATUSES) already treated all five as released: the next person passed the check and was refused by the index,
-- so the slot was lost for good. The new index covers fewer rows than the old one, so existing data always fits.
-- Idempotent, never names a schema. Mirrored in docker/init.sql (and the boot safety net in phase1GeneralSafetyNets.ts).
DROP INDEX IF EXISTS idx_bookings_vet_slot_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_vet_slot_open
  ON bookings(veterinarian_id, scheduled_date, time_slot_start)
  WHERE status NOT IN ('cancelled', 'missed', 'rescheduled', 'payment_expired', 'referred');
