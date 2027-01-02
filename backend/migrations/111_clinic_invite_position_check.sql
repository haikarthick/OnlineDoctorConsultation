-- 111: an invitation's position is one of the positions a team row can hold (VPR-206), enforced by the database too.
ALTER TABLE hospital_invites DROP CONSTRAINT IF EXISTS hospital_invites_staff_position_check;
ALTER TABLE hospital_invites ADD CONSTRAINT hospital_invites_staff_position_check CHECK (staff_position IN
  ('veterinarian','surgeon','nurse','technician','receptionist','intern','radiologist','lab_tech','anesthesiologist','pharmacist','admin_staff'));
