-- 083: ONE business date (TEC-12, owner decision 2026-12-04): India time by default, changeable in
-- Admin -> System Settings (display.businessTimezone). "Today" was the UTC date, so between 00:00 and
-- 05:30 IST an entry or a due item came out one day behind.
INSERT INTO system_settings (key, value, category, description)
VALUES ('display.businessTimezone', 'Asia/Kolkata', 'display',
        'Time zone that decides what "today" is for records, due dates and expiry across the whole app.')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app_timezone() RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE(
    (SELECT s.value FROM system_settings s
      WHERE s.key = 'display.businessTimezone' AND EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = s.value)),
    'Asia/Kolkata')
$fn$;

CREATE OR REPLACE FUNCTION app_date(ts timestamptz) RETURNS date LANGUAGE sql STABLE AS $fn$
  SELECT (ts AT TIME ZONE app_timezone())::date
$fn$;

CREATE OR REPLACE FUNCTION app_today() RETURNS date LANGUAGE sql STABLE AS $fn$
  SELECT app_date(now())
$fn$;

-- Columns that default to "today" use the same business date.
ALTER TABLE staff_positions ALTER COLUMN hired_date SET DEFAULT app_today();
ALTER TABLE vaccine_protocol_changes ALTER COLUMN effective_date SET DEFAULT app_today();
ALTER TABLE financial_records ALTER COLUMN transaction_date SET DEFAULT app_today();
ALTER TABLE group_cycles ALTER COLUMN started_at SET DEFAULT app_today();
ALTER TABLE group_population_events ALTER COLUMN event_date SET DEFAULT app_today();
ALTER TABLE animal_group_memberships ALTER COLUMN joined_at SET DEFAULT app_today();
ALTER TABLE farm_daily_records ALTER COLUMN record_date SET DEFAULT app_today();
ALTER TABLE nutrition_feeding_logs ALTER COLUMN fed_on SET DEFAULT app_today();
ALTER TABLE self_treatments ALTER COLUMN started_on SET DEFAULT app_today();
ALTER TABLE medical_records ALTER COLUMN event_date SET DEFAULT app_today();
