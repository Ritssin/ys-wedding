-- Photo metadata for the Yash & Samara guest album.
-- Image bytes live in the ys-wedding-photos R2 bucket.

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  function_id TEXT NOT NULL,
  uploader TEXT,
  content_type TEXT NOT NULL,
  original_name TEXT,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  has_thumb INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_photos_function_created
  ON photos (function_id, created_at DESC, id DESC);
