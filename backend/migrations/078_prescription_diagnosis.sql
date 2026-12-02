-- A prescription written without a consultation had nowhere to keep its diagnosis, so the required field was dropped.
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS diagnosis TEXT;
