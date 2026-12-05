-- 086: a vet can decline a feeding plan with a reason the owner reads (NUT-120). A declined plan is 'archived'.
ALTER TABLE nutrition_plans ADD COLUMN IF NOT EXISTS declined_at TIMESTAMPTZ;
ALTER TABLE nutrition_plans ADD COLUMN IF NOT EXISTS declined_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE nutrition_plans ADD COLUMN IF NOT EXISTS decline_reason TEXT;
