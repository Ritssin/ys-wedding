-- Likes are one row per phone per photo. vibrancy is 0–1; existing photos
-- stay at the neutral 0.5 default until a new upload sends a real score.

ALTER TABLE photos ADD COLUMN vibrancy REAL NOT NULL DEFAULT 0.5;
ALTER TABLE photos ADD COLUMN like_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS likes (
  photo_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (photo_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_likes_photo ON likes (photo_id);
