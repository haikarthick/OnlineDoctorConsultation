-- 160: a doctor earning is written once (launch audit L12, 2026-12-29).
-- EarningsService already allows one 'consultation' earning per payment and one compensation or penalty per
-- booking, but checked first and inserted after, so the video "ended" and "complete" calls arriving together could
-- both pass the check and pay the doctor twice. These indexes make the database refuse the second row; the
-- inserts use ON CONFLICT DO NOTHING. If a database already holds a duplicate, the index is skipped with a
-- notice instead of failing (init.sql is one transaction - an error here would undo the whole schema).
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM doctor_earnings WHERE type = 'consultation' AND payment_id IS NOT NULL
                 GROUP BY payment_id HAVING COUNT(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_earnings_consult_once
      ON doctor_earnings(payment_id) WHERE type = 'consultation' AND payment_id IS NOT NULL;
  ELSE
    RAISE NOTICE 'doctor_earnings has duplicate consultation earnings; idx_doctor_earnings_consult_once not created';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM doctor_earnings WHERE type IN ('cancel_compensation', 'no_show_compensation', 'penalty') AND booking_id IS NOT NULL
                 GROUP BY booking_id, type HAVING COUNT(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_earnings_booking_once
      ON doctor_earnings(booking_id, type) WHERE type IN ('cancel_compensation', 'no_show_compensation', 'penalty') AND booking_id IS NOT NULL;
  ELSE
    RAISE NOTICE 'doctor_earnings has duplicate booking compensations; idx_doctor_earnings_booking_once not created';
  END IF;
END $$;
