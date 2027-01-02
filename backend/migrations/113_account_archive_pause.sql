-- 113: when an account is archived its standalone clinic and its farms are paused (is_active = false) so the team's access stops with it.
-- paused_by_archive says WHICH ones the archive paused, so a restore reopens exactly those and never one the owner closed themselves.
ALTER TABLE vet_hospitals ADD COLUMN IF NOT EXISTS paused_by_archive BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE enterprises ADD COLUMN IF NOT EXISTS paused_by_archive BOOLEAN NOT NULL DEFAULT false;
