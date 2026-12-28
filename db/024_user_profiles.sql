-- 024: a personal profile for each login, shown on hotlist posts. Safe to run again.
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name  TEXT NOT NULL,
  headline   TEXT NOT NULL DEFAULT '',
  location   TEXT NOT NULL DEFAULT '',
  about      TEXT NOT NULL DEFAULT '',
  photo      TEXT NOT NULL DEFAULT '',   -- small JPEG as a data: URL
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
