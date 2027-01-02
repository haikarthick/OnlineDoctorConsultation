-- 172: Change password (CPW-013). A person who signed up by phone only has no email, so they are told by SMS that their password
-- changed (sent only when the admin has SMS on). Admin-editable in Admin > SMS settings, like the family-number message.
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
INSERT INTO system_settings (key, value, category, description) VALUES
  ('sms.template.password_changed.id',   '', 'sms', 'DLT-approved template / MSG91 flow id for the message sent when the password of a phone-only account is changed.'),
  ('sms.template.password_changed.text', 'The password of your WayToVet account was changed on {when}. If you did not do this, contact WayToVet support straight away.', 'sms', 'Message text (Twilio) - must match the DLT-approved template. Variables: {when}.')
ON CONFLICT (key) DO NOTHING;