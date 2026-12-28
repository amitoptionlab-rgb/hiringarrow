-- 026: likes, saves, reports and comments on feed and hotlist posts. Safe to run again.
CREATE TABLE IF NOT EXISTS feed_social_marks (
  id         BIGSERIAL PRIMARY KEY,
  feed_id    UUID REFERENCES feed_posts(id) ON DELETE CASCADE,
  hotlist_id BIGINT REFERENCES hotlist_posts(id) ON DELETE CASCADE,
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('like', 'save', 'report')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(feed_id, hotlist_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS feed_social_marks_feed ON feed_social_marks (feed_id, user_id, kind) WHERE feed_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS feed_social_marks_hotlist ON feed_social_marks (hotlist_id, user_id, kind) WHERE hotlist_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS feed_social_comments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feed_id    UUID REFERENCES feed_posts(id) ON DELETE CASCADE,
  hotlist_id BIGINT REFERENCES hotlist_posts(id) ON DELETE CASCADE,
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(feed_id, hotlist_id) = 1)
);
CREATE INDEX IF NOT EXISTS feed_social_comments_feed ON feed_social_comments (feed_id, created_at);
CREATE INDEX IF NOT EXISTS feed_social_comments_hotlist ON feed_social_comments (hotlist_id, created_at);
