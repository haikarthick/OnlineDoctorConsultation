-- 100: an account a clinic desk made for a walk-in family is theirs to claim (VPR-002, VPR-048).
ALTER TABLE users ADD COLUMN IF NOT EXISTS desk_unclaimed BOOLEAN NOT NULL DEFAULT false;
UPDATE users SET desk_unclaimed = true WHERE email LIKE 'walkin-%@placeholder.local' AND desk_unclaimed = false;
INSERT INTO system_settings (key, value, category, description) VALUES
  ('sms.template.account_claim.id',   '', 'sms', 'DLT-approved template / MSG91 flow id for the message that lets a walk-in family set their password.'),
  ('sms.template.account_claim.text', 'Your animals are registered on WayToVet. Set your password: {link}', 'sms', 'Message text (Twilio) - must match the DLT-approved template. Variable: {link}.')
ON CONFLICT (key) DO NOTHING;
