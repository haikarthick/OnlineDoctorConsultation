-- 112: closing an account only archives it (VPR-198, VPR-219). 'archived' is a fifth account_status; nothing is deleted.
-- archived_prev_status lets a restore put a person back where they were (a frozen person returns frozen).
ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS archive_reason TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_prev_status VARCHAR(20);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_status_check;
ALTER TABLE users ADD CONSTRAINT users_account_status_check CHECK (account_status IN ('active','pending_approval','frozen','suspended','archived'));

-- One history of every status change (approve, freeze, suspend, archive, restore), written with the change itself.
CREATE TABLE IF NOT EXISTS account_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  from_status VARCHAR(20),
  to_status VARCHAR(20) NOT NULL,
  reason TEXT,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_account_status_history_user ON account_status_history(user_id, created_at DESC);
