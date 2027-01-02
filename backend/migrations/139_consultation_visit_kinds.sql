-- 139: a consultation keeps the kind of visit that was booked (VPR-131).
-- Bookings could already be a farm visit or a herd consultation, but every consultation was saved as 'video'
-- because the insert never set the column. The kind list now matches the booking kinds, and the consultations
-- already opened from a booking take that booking's kind.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
     WHERE rel.relname = 'consultations' AND rel.relnamespace = current_schema()::regnamespace
       AND con.contype = 'c' AND pg_get_constraintdef(con.oid) ILIKE '%consultation_type%'
  LOOP
    EXECUTE format('ALTER TABLE consultations DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE consultations ADD CONSTRAINT consultations_consultation_type_check
    CHECK (consultation_type IN ('video', 'chat', 'phone', 'in_person', 'farm_visit', 'herd_consultation'));
END $$;

UPDATE consultations c
   SET consultation_type = CASE b.booking_type WHEN 'video_call' THEN 'video' ELSE b.booking_type END
  FROM bookings b
 WHERE c.booking_id = b.id
   AND b.booking_type IN ('video_call', 'in_person', 'phone', 'chat', 'farm_visit', 'herd_consultation')
   AND c.consultation_type IS DISTINCT FROM CASE b.booking_type WHEN 'video_call' THEN 'video' ELSE b.booking_type END;
