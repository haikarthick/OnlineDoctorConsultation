-- VPR-035: at a clinic outside a hospital network, front-desk staff (receptionist and other non-vet positions) see who is
-- waiting but not what the vet or nurse wrote. The clinic's owner-vet can allow the whole team to READ those notes; writing
-- clinical notes stays with the clinic's vets (and the nurse for triage) whatever this says. Off by default.
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS staff_read_clinical BOOLEAN NOT NULL DEFAULT false;
