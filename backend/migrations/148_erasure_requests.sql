-- 148: legal erasure is not archive (VPR-238). A person asks (or an admin records a written request); it waits a set number of days and
-- can be withdrawn; an admin records the legal check and erases. Erasing replaces the person's details and never deletes a row (the
-- cascade rules would take other people's records with it). Defaults: docs/modules/practice-defaults-2026-12-23.md. No schema prefix here.
CREATE TABLE IF NOT EXISTS erasure_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source VARCHAR(10) NOT NULL DEFAULT 'self' CHECK (source IN ('self', 'admin')),
  status VARCHAR(12) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'withdrawn', 'erased', 'refused')),
  reason TEXT,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at TIMESTAMPTZ NOT NULL,
  checked_by_name VARCHAR(150),
  check_reference VARCHAR(200),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decided_note TEXT
);
-- one waiting request per person
CREATE UNIQUE INDEX IF NOT EXISTS uq_erasure_requests_waiting ON erasure_requests (user_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_erasure_requests_status ON erasure_requests (status, due_at);

ALTER TABLE users ADD COLUMN IF NOT EXISTS erased_at TIMESTAMPTZ;

INSERT INTO system_settings (key, value, description, category) VALUES
  ('privacy.erasure.selfRequest', 'true', 'A person can ask for erasure from their account page', 'privacy'),
  ('privacy.erasure.waitDays', '30', 'Days an erasure request waits before an admin can erase', 'privacy')
ON CONFLICT (key) DO NOTHING;
