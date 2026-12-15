-- 089: owner decision 2026-12-08 - every feature is on unless an admin switches it off; methane estimate (NUT-022),
-- pet food recalls entered by an admin (NUT-089), and a buyer-reported video checked by an admin (TEC-10).
UPDATE system_settings SET value = 'true', updated_at = NOW()
 WHERE key IN ('payment.enabled', 'sms.enabled', 'grooming.enabled', 'farm.records.enabled', 'nutrition.enabled',
               'nutrition.ai_assist.enabled', 'nutrition.photo_bcs.enabled', 'nutrition.vet_summary.enabled', 'farm.feed_draft.enabled');
INSERT INTO system_settings (key, value, category, description)
VALUES ('sustainability.methane.enabled', 'true', 'sustainability',
        'Methane estimate on the Sustainability screen: IPCC 2006 Guidelines Vol 4 Ch 10, Equation 10.21 with Ym 6.5% (Table 10.12) and 18.45 MJ per kg dry matter, from the feed and milk recorded in the last 28 days. Always labelled Estimate.')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS nutrition_recalls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product VARCHAR(200) NOT NULL,
  match_terms TEXT[] NOT NULL DEFAULT '{}',
  batches VARCHAR(500),
  reason TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  withdrawn_at TIMESTAMPTZ,
  withdrawn_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_nutrition_recalls_active ON nutrition_recalls(created_at DESC) WHERE withdrawn_at IS NULL;

ALTER TABLE marketplace_listings ADD COLUMN IF NOT EXISTS video_checking BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE marketplace_reports DROP CONSTRAINT IF EXISTS marketplace_reports_reason_check;
ALTER TABLE marketplace_reports ADD CONSTRAINT marketplace_reports_reason_check
  CHECK (reason IN ('scam', 'welfare_concern', 'prohibited', 'miscategorized', 'offensive', 'wrong_info', 'other', 'video'));
