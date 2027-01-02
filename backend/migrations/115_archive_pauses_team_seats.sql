-- 115: closing an account also pauses the TEAM SEATS of the farms and standalone clinics that person owns (EN-16, VPR-227 / VPR-228).
-- 113 paused only the farm or clinic row, and the access rules read the seat (is_active), so the team could still get in. Pausing the seat stops every
-- reader at once; paused_by_archive says which seats the archive paused, so a restore brings back exactly those and never a person removed earlier.
ALTER TABLE enterprise_members ADD COLUMN IF NOT EXISTS paused_by_archive BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE staff_positions ADD COLUMN IF NOT EXISTS paused_by_archive BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE hospital_doctors ADD COLUMN IF NOT EXISTS paused_by_archive BOOLEAN NOT NULL DEFAULT false;

-- accounts closed before this migration
UPDATE enterprise_members m SET is_active = false, paused_by_archive = true
  FROM enterprises e WHERE e.id = m.enterprise_id AND e.paused_by_archive = true AND m.is_active = true AND m.user_id <> e.owner_id;
UPDATE staff_positions s SET is_active = false, paused_by_archive = true
  FROM vet_hospitals h WHERE h.id = s.hospital_id AND h.paused_by_archive = true AND s.is_active = true AND s.user_id <> h.owner_id;
UPDATE hospital_doctors d SET is_active = false, paused_by_archive = true
  FROM vet_hospitals h WHERE h.id = d.hospital_id AND h.paused_by_archive = true AND d.is_active = true AND d.doctor_id <> h.owner_id;
