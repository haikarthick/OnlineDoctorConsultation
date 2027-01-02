-- 146: a clinic pays its plan in the app (VPR-112) and earns it down with the commission of its online consults (VPR-114).
-- Defaults are admin settings (docs/modules/practice-defaults-2026-12-23.md). Never qualify tables with a schema here.

-- a platform invoice for a plan payment
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_type_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_type_check
  CHECK (invoice_type IN ('consultation', 'commission', 'pharmacy', 'grooming', 'grooming_credit_note', 'subscription'));

-- a plan payment can be made online, or covered by credit
ALTER TABLE clinic_subscription_payments DROP CONSTRAINT IF EXISTS clinic_subscription_payments_mode_check;
ALTER TABLE clinic_subscription_payments ADD CONSTRAINT clinic_subscription_payments_mode_check
  CHECK (mode IN ('upi', 'bank', 'card', 'cash', 'other', 'online', 'credit'));
ALTER TABLE clinic_subscription_payments ADD COLUMN IF NOT EXISTS payment_id UUID REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE clinic_subscription_payments ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL;
ALTER TABLE clinic_subscription_payments ADD COLUMN IF NOT EXISTS credit_used NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE clinic_subscription_payments ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_subscription_payments_payment ON clinic_subscription_payments (payment_id) WHERE payment_id IS NOT NULL;

-- what the owner is paying for right now; one waiting checkout per clinic
CREATE TABLE IF NOT EXISTS clinic_plan_checkouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES network_subscription_plans(id) ON DELETE SET NULL,
  billing_cycle VARCHAR(20) NOT NULL CHECK (billing_cycle IN ('monthly', 'annually')),
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  credit_used NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_used >= 0),
  tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  payment_id UUID UNIQUE REFERENCES payments(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_plan_checkouts_waiting ON clinic_plan_checkouts (hospital_id) WHERE status = 'pending';

-- the defaults (owner 2026-12-23), each changeable in Admin > Settings > Clinics and privacy
INSERT INTO system_settings (key, value, description, category) VALUES
  ('clinicPlan.payOnline', 'true', 'Clinic owners can pay for a plan in the app', 'clinics'),
  ('clinicPlan.earnDown', 'true', 'Commission on a clinic''s online consults becomes plan credit', 'clinics'),
  ('clinicPlan.earnDownPercent', '100', 'Share of that commission that becomes credit (0-100)', 'clinics'),
  ('clinicPlan.earnDownSince', to_char(NOW(), 'YYYY-MM-DD'), 'Only consults paid on or after this day earn credit', 'clinics'),
  ('clinicPlan.invoicePrefix', 'SUB', 'Invoice series for plan payments', 'clinics')
ON CONFLICT (key) DO NOTHING;
