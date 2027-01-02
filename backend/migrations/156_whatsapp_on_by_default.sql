-- 156: owner decision 2026-12-27 - use every default and switch every feature on. WhatsApp reminders join SMS
-- (on since 089): switched on unless an admin chose otherwise. With no provider account entered each message is
-- skipped and logged as "not set up" - nothing is sent, nothing breaks, and the admin screen says which details are
-- missing. Only an untouched setting (updated_by IS NULL) changes, so an admin's own "off" survives every restart.
-- Idempotent, never names a schema. Mirrored in docker/init.sql.
UPDATE system_settings SET value = 'true', updated_at = NOW()
 WHERE key = 'whatsapp.enabled' AND value = 'false' AND updated_by IS NULL;
UPDATE system_settings
   SET description = 'Master switch for WhatsApp reminders. On by default; nothing is sent until a provider account and approved templates are entered below.'
 WHERE key = 'whatsapp.enabled' AND description LIKE 'Master switch for WhatsApp reminders. Turn it on once%';
