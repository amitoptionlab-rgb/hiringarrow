-- Extra login emails (e.g. a personal Gmail). Runs on every migrate, so it must be idempotent.
CREATE TABLE IF NOT EXISTS user_emails (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email       CITEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, email)
);
-- Only a confirmed address is reserved, so nobody can block someone else's email by typing it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_emails_verified ON user_emails (email) WHERE verified_at IS NOT NULL;
