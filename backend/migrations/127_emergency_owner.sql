-- 127: an emergency at a clinic outside a network, owner not reachable (VPR-055). The desk registers the animal with the
-- least it knows; the owner the clinic creates for it is marked "not known yet" until the desk adds who they are.
ALTER TABLE users ADD COLUMN IF NOT EXISTS desk_owner_unknown BOOLEAN NOT NULL DEFAULT false;
