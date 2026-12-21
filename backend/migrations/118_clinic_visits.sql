-- 118: a clinic's own visit receipts, payments and dues (VPR-060..069). A record of the clinic, never a platform payment: no commission, settlement or invoice.
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS receipt_counter INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS clinic_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  animal_id UUID REFERENCES animals(id) ON DELETE SET NULL,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  queue_entry_id UUID REFERENCES appointment_queue(id) ON DELETE SET NULL,
  receipt_no INTEGER NOT NULL,
  visit_date DATE NOT NULL,
  subtotal NUMERIC(12,2) NOT NULL,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  gstin VARCHAR(20),
  next_visit_date DATE,
  notes TEXT,
  brought_by_name VARCHAR(120),
  brought_by_phone VARCHAR(20),
  brought_by_relation VARCHAR(60),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  cancelled_at TIMESTAMP,
  cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  cancel_reason TEXT,
  UNIQUE (hospital_id, receipt_no)
);
CREATE INDEX IF NOT EXISTS idx_clinic_visits_day ON clinic_visits (hospital_id, visit_date);
CREATE INDEX IF NOT EXISTS idx_clinic_visits_owner ON clinic_visits (owner_id, visit_date);
CREATE TABLE IF NOT EXISTS clinic_visit_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id UUID NOT NULL REFERENCES clinic_visits(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('service', 'medicine', 'other')),
  description VARCHAR(200) NOT NULL,
  quantity NUMERIC(10,2) NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_clinic_visit_lines_visit ON clinic_visit_lines (visit_id);
-- append-only: a mistake is put right by a second row (kind 'correction') that says who and why
CREATE TABLE IF NOT EXISTS clinic_visit_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id UUID NOT NULL REFERENCES clinic_visits(id) ON DELETE CASCADE,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('payment', 'correction')),
  amount NUMERIC(12,2) NOT NULL,
  mode VARCHAR(20) NOT NULL CHECK (mode IN ('cash', 'upi', 'card', 'other')),
  reason TEXT,
  recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_clinic_visit_payments_visit ON clinic_visit_payments (visit_id);
