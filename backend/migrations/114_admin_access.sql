-- 114: admin "view as" and "act as" (EN-16, VPR-222, VPR-224, VPR-225).
-- One session row per time an admin opens a person's account, an append-only event log chained by hash, and one table that says
-- which rows were entered by an admin on behalf of a person (filled by a trigger, so every writer is covered).
CREATE TABLE IF NOT EXISTS admin_access_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  person_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  mode VARCHAR(10) NOT NULL CHECK (mode IN ('view', 'act')),
  reason_category VARCHAR(40) NOT NULL,
  reason TEXT NOT NULL,
  informed_by_phone BOOLEAN NOT NULL DEFAULT false,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  ended_reason VARCHAR(40),
  ip_address TEXT,
  user_agent TEXT,
  person_notified_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_admin_access_sessions_person ON admin_access_sessions(person_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_access_sessions_admin ON admin_access_sessions(admin_id, started_at DESC);
-- one live session per person
CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_access_live_person ON admin_access_sessions(person_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS admin_access_events (
  id BIGSERIAL PRIMARY KEY,
  session_id UUID REFERENCES admin_access_sessions(id) ON DELETE RESTRICT,
  admin_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind VARCHAR(20) NOT NULL,
  method VARCHAR(10),
  path TEXT,
  status INTEGER,
  ip_address TEXT,
  prev_hash TEXT,
  row_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_access_events_session ON admin_access_events(session_id, id);

CREATE OR REPLACE FUNCTION admin_access_events_chain() RETURNS trigger AS $$
DECLARE prev TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(114001);
  SELECT row_hash INTO prev FROM admin_access_events ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(prev, '');
  NEW.row_hash := encode(sha256(convert_to(COALESCE(prev, '') || '|' || COALESCE(NEW.session_id::text, '') || '|' || COALESCE(NEW.admin_id::text, '') || '|' ||
    NEW.kind || '|' || COALESCE(NEW.method, '') || '|' || COALESCE(NEW.path, '') || '|' || COALESCE(NEW.status::text, '') || '|' || NEW.at::text, 'UTF8')), 'hex');
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_admin_access_events_chain ON admin_access_events;
CREATE TRIGGER trg_admin_access_events_chain BEFORE INSERT ON admin_access_events FOR EACH ROW EXECUTE FUNCTION admin_access_events_chain();

CREATE OR REPLACE FUNCTION admin_access_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'The admin access record cannot be changed or deleted'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_admin_access_events_immutable ON admin_access_events;
CREATE TRIGGER trg_admin_access_events_immutable BEFORE UPDATE OR DELETE ON admin_access_events FOR EACH ROW EXECUTE FUNCTION admin_access_immutable();
DROP TRIGGER IF EXISTS trg_admin_access_events_truncate ON admin_access_events;
CREATE TRIGGER trg_admin_access_events_truncate BEFORE TRUNCATE ON admin_access_events FOR EACH STATEMENT EXECUTE FUNCTION admin_access_immutable();

-- a session row may only be ended or marked as notified; who, whom, why and when it began can never change, and it is never deleted
CREATE OR REPLACE FUNCTION admin_access_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'The admin access record cannot be changed or deleted'; END IF;
  IF NEW.admin_id <> OLD.admin_id OR NEW.person_id <> OLD.person_id OR NEW.mode <> OLD.mode OR NEW.reason <> OLD.reason
     OR NEW.reason_category <> OLD.reason_category OR NEW.started_at <> OLD.started_at OR NEW.expires_at < OLD.started_at
     OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION 'The admin access record cannot be changed or deleted';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_admin_access_sessions_guard ON admin_access_sessions;
CREATE TRIGGER trg_admin_access_sessions_guard BEFORE UPDATE OR DELETE ON admin_access_sessions FOR EACH ROW EXECUTE FUNCTION admin_access_sessions_guard();

-- which rows an admin entered on behalf of a person (VPR-225)
CREATE TABLE IF NOT EXISTS act_as_writes (
  table_name TEXT NOT NULL,
  row_id UUID NOT NULL,
  session_id UUID NOT NULL REFERENCES admin_access_sessions(id) ON DELETE RESTRICT,
  admin_id UUID NOT NULL,
  person_id UUID NOT NULL,
  op CHAR(1) NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (table_name, row_id, session_id)
);
CREATE INDEX IF NOT EXISTS idx_act_as_writes_row ON act_as_writes(table_name, row_id);

CREATE OR REPLACE FUNCTION record_act_as() RETURNS trigger AS $$
DECLARE sid TEXT; s RECORD;
BEGIN
  sid := current_setting('app.act_as_session', true);
  IF sid IS NULL OR sid = '' THEN RETURN NEW; END IF;
  SELECT admin_id, person_id INTO s FROM admin_access_sessions WHERE id = sid::uuid;
  IF FOUND THEN
    INSERT INTO act_as_writes (table_name, row_id, session_id, admin_id, person_id, op)
    VALUES (TG_TABLE_NAME, NEW.id, sid::uuid, s.admin_id, s.person_id, CASE TG_OP WHEN 'INSERT' THEN 'I' ELSE 'U' END)
    ON CONFLICT (table_name, row_id, session_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['medical_records','prescriptions','vaccination_records','weight_history','allergy_records','bookings','consultations',
                           'farm_daily_records','self_treatments','animals','marketplace_listings','grooming_orders']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = t AND column_name = 'id' AND data_type = 'uuid') THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_record_act_as ON %I', t);
      EXECUTE format('CREATE TRIGGER trg_record_act_as AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION record_act_as()', t);
    END IF;
  END LOOP;
END $$;
