-- 098: "verified vet" means someone checked the registration number on a named council's register (VPR-009). Approval
-- alone no longer gives the badge; accounts verified before keep it.
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS license_council VARCHAR(150);
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS license_checked_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE vet_profiles ADD COLUMN IF NOT EXISTS license_checked_at TIMESTAMPTZ;
