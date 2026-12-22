-- VPR-050 / VPR-157: two owner accounts of one family become one. The folded-in account is archived (never deleted) and
-- points at the account it was joined to, so support can always see where it went and an old link explains itself.
ALTER TABLE users ADD COLUMN IF NOT EXISTS merged_into_user UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ;
