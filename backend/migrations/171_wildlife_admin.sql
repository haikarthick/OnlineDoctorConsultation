-- 171: protected wildlife is edited from Admin > Master Data > Protected wildlife (owner 2026-12-31: "i want this to be in
-- admin features to change later"). Two small tables; the rule itself stays in services/WildlifeRule.ts.
--   wildlife_note_text: the note a vet or hospital sees on a rescued wild animal's record, per language. No row (or an
--     empty one) means the built-in sentence of that language (animals.protectedWildlife in the locale files).
--   wildlife_other_names: changes to the built-in list of other names people type for a protected animal ("mor",
--     "Indian Ringneck"): a name the admin added with the law that protects it, or a built-in name switched off.
-- Protecting or lifting a species or breed writes the existing legal_hold columns (migration 167). Idempotent, never names
-- a schema. Mirrored at the end of docker/init.sql.
CREATE TABLE IF NOT EXISTS wildlife_note_text (
  locale VARCHAR(5) PRIMARY KEY CHECK (locale IN ('en', 'hi', 'kn', 'ml', 'ta', 'te')),
  title VARCHAR(120),
  body VARCHAR(1000),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wildlife_other_names (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(80) NOT NULL,
  reason VARCHAR(300),
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wildlife_other_names_name ON wildlife_other_names (name);
