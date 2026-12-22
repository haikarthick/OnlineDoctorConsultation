-- 128: putting two records of one animal together (VPR-049).
-- (a) The clinic's signed papers follow the animal. A drug-register line or a signed consent is never changed, except
--     its link to an animal: emptied when the animal is gone, or moved to the animal its record was merged into.
CREATE OR REPLACE FUNCTION clinic_paper_is_final() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'animal_id') = (to_jsonb(OLD) - 'animal_id')
     AND (NEW.animal_id IS NULL OR NEW.animal_id = (SELECT a.merged_into FROM animals a WHERE a.id = OLD.animal_id)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'This clinic record cannot be changed or deleted';
END $$ LANGUAGE plpgsql;

-- (b) A clinic that sees two records of one animal proposes the merge; only the owner decides.
CREATE TABLE IF NOT EXISTS animal_merge_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES vet_hospitals(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_id UUID NOT NULL REFERENCES animals(id) ON DELETE CASCADE,
  second_id UUID NOT NULL REFERENCES animals(id) ON DELETE CASCADE,
  reason VARCHAR(300),
  proposed_by UUID NOT NULL REFERENCES users(id),
  status VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'merged', 'declined', 'withdrawn')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  answered_at TIMESTAMP,
  CHECK (first_id < second_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_animal_merge_proposal_open ON animal_merge_proposals (first_id, second_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_animal_merge_proposals_owner ON animal_merge_proposals (owner_id) WHERE status = 'open';
