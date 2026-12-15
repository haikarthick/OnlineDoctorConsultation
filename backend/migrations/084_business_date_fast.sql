-- 084: app_timezone() (083) looked the zone up in pg_timezone_names on EVERY call. That view reads the whole zone
-- database, and the function runs once per row, so due lists and medical statistics took more than a minute.
-- The zone is now checked once, when the setting is written; reading it is a single-row lookup.
UPDATE system_settings SET value = 'Asia/Kolkata'
 WHERE key = 'display.businessTimezone' AND NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = system_settings.value);

CREATE OR REPLACE FUNCTION check_business_timezone() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.key = 'display.businessTimezone' AND NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = NEW.value) THEN
    RAISE EXCEPTION 'Not a time zone: %', NEW.value USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_business_timezone ON system_settings;
CREATE TRIGGER trg_business_timezone BEFORE INSERT OR UPDATE ON system_settings
  FOR EACH ROW EXECUTE FUNCTION check_business_timezone();

CREATE OR REPLACE FUNCTION app_timezone() RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE((SELECT s.value FROM system_settings s WHERE s.key = 'display.businessTimezone'), 'Asia/Kolkata')
$fn$;
