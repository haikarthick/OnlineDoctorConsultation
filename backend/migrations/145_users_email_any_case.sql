-- 145: one account per email in any letter case (VPR-226 case 14). Sign-in and sign-up look an email up with LOWER(email), so
-- "Person@x.com" finds the account of "person@x.com" (a closed one stays reserved). Not unique: older databases may already hold
-- two accounts differing only in case; the lookup takes the oldest, and support merges them.
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
