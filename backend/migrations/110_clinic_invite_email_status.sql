-- 110: what happened to the invitation email (VPR-206): when it was last sent, how many times, and whether it went out.
-- The owner's Team list warns when it did not, so the invitation is never silently lost.
ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ;
ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS send_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hospital_invites ADD COLUMN IF NOT EXISTS email_status VARCHAR(20);
