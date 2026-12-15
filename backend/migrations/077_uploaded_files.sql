-- Who uploaded each file. Before this the list lived in the server's memory, so after a restart nobody could delete
-- their own upload. Files uploaded earlier have no row (they are still shown as before).
CREATE TABLE IF NOT EXISTS uploaded_files (
  storage_key VARCHAR(500) PRIMARY KEY,
  url         TEXT NOT NULL,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_uploaded_files_url ON uploaded_files (url);
