-- 123: plans for clinics outside a hospital network (VPR-109..112, 191) and WhatsApp reminders (VPR-098, 101, 154).
-- One plan table for networks and clinics. Prices are a starting point; the admin changes them in Subscriptions > Plans.
ALTER TABLE network_subscription_plans ADD COLUMN IF NOT EXISTS audience VARCHAR(10) NOT NULL DEFAULT 'network' CHECK (audience IN ('network', 'clinic'));
ALTER TABLE network_subscription_plans ADD COLUMN IF NOT EXISTS plan_key VARCHAR(20);
ALTER TABLE network_subscription_plans ADD COLUMN IF NOT EXISTS whatsapp_monthly INTEGER;
ALTER TABLE network_subscription_plans ADD COLUMN IF NOT EXISTS trial_days INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_plan_key ON network_subscription_plans (plan_key) WHERE plan_key IS NOT NULL;
INSERT INTO network_subscription_plans (plan_key, audience, name, description, max_seats, max_hospitals, price_monthly, price_annually, whatsapp_monthly, trial_days, is_published, sort_order) VALUES
  ('free', 'clinic', 'Free', 'One vet: appointments, patients, notes, prescriptions, certificates and receipts.', 1, 1, 0, 0, 50, 0, true, 10),
  ('clinic', 'clinic', 'Clinic', 'A small team: vets, reception and nurse on one desk.', 5, 1, 999, 9990, 500, 30, true, 11),
  ('hospital', 'clinic', 'Hospital', 'A larger single hospital with more people.', 20, 1, 2999, 29990, 2000, 30, true, 12)
ON CONFLICT (plan_key) WHERE plan_key IS NOT NULL DO NOTHING;

-- A clinic with no row here is on the Free plan.
CREATE TABLE IF NOT EXISTS clinic_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL UNIQUE REFERENCES vet_hospitals(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES network_subscription_plans(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'trial', 'active')),
  billing_cycle VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (billing_cycle IN ('monthly', 'annually', 'none')),
  ends_at TIMESTAMP,
  seat_limit INTEGER CHECK (seat_limit IS NULL OR seat_limit > 0),
  trial_used_at TIMESTAMP,
  requested_plan_id UUID REFERENCES network_subscription_plans(id) ON DELETE SET NULL,
  requested_cycle VARCHAR(20) CHECK (requested_cycle IN ('monthly', 'annually')),
  requested_at TIMESTAMP,
  admin_notes TEXT,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
-- What a clinic paid the platform for its plan, written down by the admin.
CREATE TABLE IF NOT EXISTS clinic_subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id),
  plan_id UUID REFERENCES network_subscription_plans(id) ON DELETE SET NULL,
  billing_cycle VARCHAR(20) NOT NULL CHECK (billing_cycle IN ('monthly', 'annually')),
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  mode VARCHAR(20) NOT NULL CHECK (mode IN ('upi', 'bank', 'card', 'cash', 'other')),
  reference VARCHAR(120),
  period_ends_at TIMESTAMP NOT NULL,
  recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_clinic_subscription_payments ON clinic_subscription_payments (hospital_id, recorded_at DESC);

-- A person says yes to WhatsApp reminders themselves; until then nothing is sent there.
ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_reminders BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_consent_at TIMESTAMP;
CREATE TABLE IF NOT EXISTS whatsapp_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_masked VARCHAR(40),
  template VARCHAR(40) NOT NULL,
  provider VARCHAR(20),
  status VARCHAR(20) NOT NULL CHECK (status IN ('sent', 'logged', 'skipped', 'failed')),
  provider_message_id VARCHAR(255),
  error TEXT,
  hospital_id UUID REFERENCES vet_hospitals(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_month ON whatsapp_log (hospital_id, created_at DESC);
INSERT INTO system_settings (key, value, category, description) VALUES
  ('whatsapp.enabled', 'false', 'whatsapp', 'Master switch for WhatsApp reminders. Turn it on once a provider account and approved templates are entered.'),
  ('whatsapp.provider', 'meta', 'whatsapp', 'Which provider sends WhatsApp: meta, msg91, twilio, or log (writes to the server log only - for testing).'),
  ('whatsapp.languages', 'en', 'whatsapp', 'Languages your templates are approved in, separated by commas: en, hi, kn, ml, ta, te. Others get English.'),
  ('whatsapp.meta.phoneNumberId', '', 'whatsapp', 'Meta Cloud API phone number id.'),
  ('whatsapp.meta.accessToken', '', 'whatsapp', 'Meta Cloud API permanent access token (secret).'),
  ('whatsapp.meta.apiVersion', 'v23.0', 'whatsapp', 'Meta Graph API version.'),
  ('whatsapp.msg91.authKey', '', 'whatsapp', 'MSG91 auth key (secret).'),
  ('whatsapp.msg91.number', '', 'whatsapp', 'MSG91 integrated WhatsApp number, with country code.'),
  ('whatsapp.msg91.namespace', '', 'whatsapp', 'MSG91 template namespace.'),
  ('whatsapp.twilio.accountSid', '', 'whatsapp', 'Twilio account SID.'),
  ('whatsapp.twilio.authToken', '', 'whatsapp', 'Twilio auth token (secret).'),
  ('whatsapp.twilio.from', '', 'whatsapp', 'Twilio WhatsApp sender number, with country code.'),
  ('whatsapp.template.appointment', '', 'whatsapp', 'Approved template name (Twilio: content SID) for tomorrow''s appointment.'),
  ('whatsapp.template.recheck', '', 'whatsapp', 'Approved template name (Twilio: content SID) for a recheck that is due.'),
  ('whatsapp.template.vaccine_due', '', 'whatsapp', 'Approved template name (Twilio: content SID) for a vaccination that is due.'),
  ('whatsapp.template.vaccine_overdue', '', 'whatsapp', 'Approved template name (Twilio: content SID) for a vaccination that is overdue.'),
  ('whatsapp.template.payment_due', '', 'whatsapp', 'Approved template name (Twilio: content SID) for a payment still due at a clinic.')
ON CONFLICT (key) DO NOTHING;
