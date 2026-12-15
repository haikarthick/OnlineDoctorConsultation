-- 091: a device still outside its safe range is told again after a set time (NUT-229, owner-editable rule), and the
-- "gone quiet" note is once per quiet spell. Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE iot_sensors ADD COLUMN IF NOT EXISTS range_noted_at TIMESTAMPTZ;

INSERT INTO system_settings (key, value, category, description) VALUES
  ('farm.device.alert_repeat_hours', '24', 'farm',
   'A device that is still outside the safe range the farm set: the farm is told again after this many hours (it is told at once when the reading first goes outside).')
ON CONFLICT (key) DO NOTHING;

UPDATE system_settings SET description = 'A device that has sent nothing for this many days: the farm owner and managers get one note, and another only if it sends again and goes quiet again.'
 WHERE key = 'farm.device.quiet_days';
