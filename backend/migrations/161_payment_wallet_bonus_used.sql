-- 161: remember how much of a wallet payment came from bonus credits (launch audit L8, 2026-12-29).
-- A consult paid from the wallet takes the cash balance first and bonus credits after. A refund put the whole
-- wallet part back as cash balance - which can be withdrawn to a bank - so a goodwill bonus became real money.
-- The refund now returns the bonus part to bonus credits. Older payments (0) refund as before.
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS wallet_bonus_used DECIMAL(10,2) NOT NULL DEFAULT 0;
