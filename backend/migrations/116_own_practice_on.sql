-- 116: every vet outside a hospital network gets their own practice (VPR-020, VPR-038; owner decisions IV-D2 of 2026-12-16 and "every
-- switched-off feature on" of 2026-12-08). The record is made when a vet is approved or first opens My Hospital; nothing existing changes.
-- An admin can switch it off again in System Settings.
UPDATE system_settings SET value = 'true', updated_at = NOW()
 WHERE key = 'practice.enabled' AND value = 'false' AND updated_by IS NULL; -- an admin's own choice is never overwritten
