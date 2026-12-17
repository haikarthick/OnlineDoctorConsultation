-- 104: every notification is also emailed unless the person switches it off; the email is written in their language.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notifications BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(5);
