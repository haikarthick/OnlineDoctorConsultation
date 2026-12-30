-- 168: a medicine campaign holds back milk, eggs and meat like any other treatment (HP-034, WP-15).
-- Deworming, treatment and dipping campaigns now carry the label's withdrawal days. Completing one on a food-producing
-- group writes ONE self_treatments row for the group (campaign_id links it, so completing twice never writes two), and
-- the milk, egg and sale entries that already read self_treatments warn and ask for confirmation, as they do for a
-- prescription. Deleting the campaign keeps the hold (the medicine was still given). Idempotent, never names a schema.
-- Mirrored at the end of docker/init.sql.
ALTER TABLE treatment_campaigns ADD COLUMN IF NOT EXISTS treatment_days INT;
ALTER TABLE treatment_campaigns ADD COLUMN IF NOT EXISTS withdrawal_milk_days INT;
ALTER TABLE treatment_campaigns ADD COLUMN IF NOT EXISTS withdrawal_meat_days INT;
-- The day the last dose was given (today or earlier), set by the farmer when finishing; the hold counts from it.
ALTER TABLE treatment_campaigns ADD COLUMN IF NOT EXISTS last_dose_on DATE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'treatment_campaigns_withdrawal_days_ck' AND conrelid = 'treatment_campaigns'::regclass) THEN
    ALTER TABLE treatment_campaigns ADD CONSTRAINT treatment_campaigns_withdrawal_days_ck CHECK (
      (treatment_days IS NULL OR treatment_days BETWEEN 1 AND 365)
      AND (withdrawal_milk_days IS NULL OR withdrawal_milk_days BETWEEN 0 AND 365)
      AND (withdrawal_meat_days IS NULL OR withdrawal_meat_days BETWEEN 0 AND 365));
  END IF;
END $$;
ALTER TABLE self_treatments ADD COLUMN IF NOT EXISTS campaign_id UUID REFERENCES treatment_campaigns(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_self_treatments_campaign ON self_treatments(campaign_id) WHERE campaign_id IS NOT NULL;
