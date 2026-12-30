-- 164: testimonials for the public home page (owner 2026-12-29, home-page-ledger HP-011).
-- The admin types a real person's words and ticks that the person agreed; only a published AND agreed row reaches the home page,
-- and the database refuses a published row without that tick. Nothing is seeded: the section stays hidden until the admin adds one.
-- Idempotent, never names a schema. Mirrored at the end of docker/init.sql.
CREATE TABLE IF NOT EXISTS home_testimonials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote TEXT NOT NULL,
  person_name VARCHAR(120) NOT NULL,
  person_role VARCHAR(120),
  place VARCHAR(120),
  language VARCHAR(5) NOT NULL DEFAULT 'en',
  consent_confirmed BOOLEAN NOT NULL DEFAULT false,
  consent_note TEXT,
  published BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'home_testimonials_published_needs_consent' AND conrelid = 'home_testimonials'::regclass) THEN
    ALTER TABLE home_testimonials ADD CONSTRAINT home_testimonials_published_needs_consent CHECK (published = false OR consent_confirmed = true);
  END IF;
END $$;
