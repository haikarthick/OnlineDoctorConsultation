-- 155: FRM-024 measuring tool - how many people start and finish registration, and which field stops them most.
-- No personal data: no name, email, phone, password, value or IP address is stored. visit_key is a random id the
-- browser makes for one visit to the Register page (sessionStorage), so a start and a finish of the same visit can be
-- matched without knowing who it was. fields holds field NAMES only (from a fixed list in the service). Rows older than
-- 180 days are removed when the admin opens the numbers. Idempotent, never names a schema. Mirrored in docker/init.sql.
CREATE TABLE IF NOT EXISTS registration_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_key VARCHAR(40) NOT NULL,
  event VARCHAR(16) NOT NULL CHECK (event IN ('start', 'refused', 'finished')),
  role VARCHAR(32),
  fields TEXT[] NOT NULL DEFAULT '{}',
  source VARCHAR(8) NOT NULL DEFAULT 'form' CHECK (source IN ('form', 'server')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_registration_events_created ON registration_events (created_at);
