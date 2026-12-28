-- 025: job and update posts for the feed. Safe to run again.
CREATE TABLE IF NOT EXISTS feed_posts (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('job', 'update')),
  title      TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  location   TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 days'
);
CREATE INDEX IF NOT EXISTS feed_posts_live ON feed_posts (created_at DESC);
