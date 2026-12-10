-- A hospital works only on animals that are its patients. Before this, any member of a self-made hospital could check in,
-- admit or refer ANY animal by id, and search every animal on the platform with the owner's name, phone and email.
-- This table records the one link a hospital cannot get any other way: it registered the animal itself (walk-in).
-- Other links already exist (an appointment with one of its doctors, an accepted network enrolment, the owner's consent,
-- a visit already in its queue) and are read from their own tables. See backend/src/services/hospitalPatients.ts.
CREATE TABLE IF NOT EXISTS hospital_patients (
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
  animal_id   UUID NOT NULL REFERENCES animals(id) ON DELETE CASCADE,
  source      VARCHAR(30) NOT NULL DEFAULT 'walk_in',
  added_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (hospital_id, animal_id)
);
CREATE INDEX IF NOT EXISTS idx_hospital_patients_animal ON hospital_patients (animal_id);

-- Keep the patients a hospital already has: every animal already in its queue, cases or admissions stays its patient.
INSERT INTO hospital_patients (hospital_id, animal_id, source)
SELECT DISTINCT hospital_id, animal_id, 'earlier_visit' FROM (
  SELECT hospital_id, animal_id FROM appointment_queue WHERE animal_id IS NOT NULL AND hospital_id IS NOT NULL
  UNION SELECT hospital_id, animal_id FROM workflow_cases WHERE animal_id IS NOT NULL AND hospital_id IS NOT NULL
  UNION SELECT hospital_id, animal_id FROM inpatient_admissions WHERE animal_id IS NOT NULL AND hospital_id IS NOT NULL
) v
WHERE EXISTS (SELECT 1 FROM vet_hospitals h WHERE h.id = v.hospital_id) AND EXISTS (SELECT 1 FROM animals a WHERE a.id = v.animal_id)
ON CONFLICT DO NOTHING;
