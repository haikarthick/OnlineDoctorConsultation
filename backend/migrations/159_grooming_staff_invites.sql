-- 159: grooming team members are invited, never added (launch audit S9, 2026-12-29).
-- Before, a groomer typed any email and that person joined the team at once, got the groomer role, and the groomer
-- saw their full name - or learned that no account used that email. Now the groomer sends an invitation: the row
-- waits as 'pending' (no access, no role) until the person accepts it themselves. An email no account uses gets the
-- same 'waiting' row (user_id NULL), so the screen never tells the groomer whether someone has an account.
-- Existing members stay 'accepted'. Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE grooming_provider_staff ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE grooming_provider_staff ADD COLUMN IF NOT EXISTS invite_status VARCHAR(10) NOT NULL DEFAULT 'accepted';
ALTER TABLE grooming_provider_staff ADD COLUMN IF NOT EXISTS invited_email VARCHAR(255);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grooming_staff_invite_status_check') THEN
    ALTER TABLE grooming_provider_staff ADD CONSTRAINT grooming_staff_invite_status_check
      CHECK (invite_status IN ('pending', 'accepted', 'declined'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_grooming_staff_invite_email
  ON grooming_provider_staff(provider_id, lower(invited_email)) WHERE user_id IS NULL;
