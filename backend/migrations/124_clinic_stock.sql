-- 124: stock owned by a clinic outside any network (VPR-080..090, owner decision "option B" 2026-12-16).
-- Same tables as the network pharmacy; a store, medicine or supplier now belongs to exactly ONE of a network or a clinic. Network rows are unchanged.
ALTER TABLE hospital_pharmacies ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE RESTRICT;
ALTER TABLE pharmacy_suppliers ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE RESTRICT;
ALTER TABLE pharmacy_medications ADD COLUMN IF NOT EXISTS practice_id UUID REFERENCES vet_hospitals(id) ON DELETE RESTRICT;
ALTER TABLE hospital_pharmacies ALTER COLUMN network_id DROP NOT NULL;
ALTER TABLE pharmacy_suppliers ALTER COLUMN network_id DROP NOT NULL;
ALTER TABLE pharmacy_medications ALTER COLUMN network_id DROP NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hospital_pharmacies_one_owner_ck') THEN
    ALTER TABLE hospital_pharmacies ADD CONSTRAINT hospital_pharmacies_one_owner_ck CHECK (num_nonnulls(network_id, practice_id) = 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pharmacy_suppliers_one_owner_ck') THEN
    ALTER TABLE pharmacy_suppliers ADD CONSTRAINT pharmacy_suppliers_one_owner_ck CHECK (num_nonnulls(network_id, practice_id) = 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pharmacy_medications_one_owner_ck') THEN
    ALTER TABLE pharmacy_medications ADD CONSTRAINT pharmacy_medications_one_owner_ck CHECK (num_nonnulls(network_id, practice_id) = 1);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_hospital_pharmacies_practice ON hospital_pharmacies (practice_id) WHERE practice_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacy_medications_practice_name ON pharmacy_medications (practice_id, lower(name), lower(COALESCE(strength, ''))) WHERE practice_id IS NOT NULL AND is_active = true;

-- half a millilitre is a real dose: amounts may have decimals (whole numbers stay exactly as they were)
DO $$ DECLARE c RECORD; BEGIN
  FOR c IN SELECT table_name::text AS t, column_name::text AS col FROM information_schema.columns
            WHERE table_schema = current_schema() AND data_type = 'integer'
              AND ((table_name = 'pharmacy_inventory' AND column_name = 'quantity') OR (table_name = 'pharmacy_stock_adjustments' AND column_name = 'adjustment_qty')) LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE NUMERIC(12,3)', c.t, c.col);
  END LOOP;
END $$;

ALTER TABLE pharmacy_medications ADD COLUMN IF NOT EXISTS is_vaccine BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pharmacy_medications ADD COLUMN IF NOT EXISTS pack_name VARCHAR(50);
ALTER TABLE pharmacy_medications ADD COLUMN IF NOT EXISTS units_per_pack NUMERIC(10,3) CHECK (units_per_pack > 0);
ALTER TABLE pharmacy_medications ADD COLUMN IF NOT EXISTS days_after_opening INTEGER CHECK (days_after_opening BETWEEN 1 AND 365);
ALTER TABLE pharmacy_medications ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0;
ALTER TABLE pharmacy_inventory ADD COLUMN IF NOT EXISTS opened_on DATE;
ALTER TABLE pharmacy_inventory ADD COLUMN IF NOT EXISTS discard_on DATE;
ALTER TABLE pharmacy_stock_adjustments ADD COLUMN IF NOT EXISTS visit_id UUID REFERENCES clinic_visits(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_visit ON pharmacy_stock_adjustments (visit_id) WHERE visit_id IS NOT NULL;
ALTER TABLE clinic_visit_lines ADD COLUMN IF NOT EXISTS medication_id UUID REFERENCES pharmacy_medications(id) ON DELETE SET NULL;

-- the vaccination record says when its batch expires (VPR-088, 135)
ALTER TABLE vaccination_records ADD COLUMN IF NOT EXISTS batch_expiry DATE;
