-- VPR-045: one family number signs in; up to two other numbers of the family are kept as contact numbers. They find the
-- same account at a clinic desk but never sign in. A number is one person's anywhere on the platform: a login number
-- cannot be someone's contact number and the other way round (checked in ContactPhoneService and the trigger below).
CREATE TABLE IF NOT EXISTS user_contact_phones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone_e164 VARCHAR(16) NOT NULL,
  label VARCHAR(40),
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  added_at_hospital UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_contact_phones_phone ON user_contact_phones(phone_e164);
CREATE INDEX IF NOT EXISTS idx_user_contact_phones_user ON user_contact_phones(user_id);

-- VPR-047: the old number is told by SMS when the family number changes (admin-editable, DLT template for MSG91)
INSERT INTO system_settings (key, value, category, description) VALUES
  ('sms.template.number_changed.id',   '', 'sms', 'DLT-approved template / MSG91 flow id for the message sent to the OLD number when a family number is changed.'),
  ('sms.template.number_changed.text', 'Your WayToVet sign-in number was changed to {phone}. If you did not ask for this, contact WayToVet support.', 'sms', 'Message text (Twilio) - must match the DLT-approved template. Variables: {phone}.')
ON CONFLICT (key) DO NOTHING;

-- The login-number safety net also leaves a number empty when it is already someone else's contact number.
CREATE OR REPLACE FUNCTION users_set_phone_e164() RETURNS trigger AS $$
DECLARE
  d TEXT;
  intl BOOLEAN;
  v TEXT;
BEGIN
  IF NEW.phone_e164 IS NOT NULL OR COALESCE(NEW.phone, '') = '' THEN
    RETURN NEW;
  END IF;
  d := regexp_replace(NEW.phone, '\D', '', 'g');
  intl := NEW.phone ~ '^\s*(\+|00)';
  v := CASE
    WHEN intl THEN
      CASE WHEN regexp_replace(d, '^00', '') ~ '^91' AND regexp_replace(d, '^00', '') !~ '^91[6-9][0-9]{9}$' THEN NULL
           WHEN length(regexp_replace(d, '^00', '')) BETWEEN 8 AND 15 THEN '+' || regexp_replace(d, '^00', '')
           ELSE NULL END
    WHEN d ~ '^91[6-9][0-9]{9}$' THEN '+' || d
    WHEN d ~ '^0[6-9][0-9]{9}$'  THEN '+91' || substr(d, 2)
    WHEN d ~ '^[6-9][0-9]{9}$'   THEN '+91' || d
    ELSE NULL
  END;
  IF v IS NOT NULL AND EXISTS (SELECT 1 FROM users o WHERE o.phone_e164 = v AND o.id <> NEW.id) THEN
    v := NULL;
  END IF;
  IF v IS NOT NULL AND EXISTS (SELECT 1 FROM user_contact_phones c WHERE c.phone_e164 = v AND c.user_id <> NEW.id) THEN
    v := NULL;
  END IF;
  NEW.phone_e164 := v;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
