-- 022: hotlist feed. A vendor posts a set of its own consultants; other approved accounts see it for 7 days. Safe to run again.
CREATE TABLE IF NOT EXISTS hotlist_posts (
  id             BIGSERIAL PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  title          TEXT NOT NULL,
  consultant_ids UUID[] NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days'
);
CREATE INDEX IF NOT EXISTS idx_hotlist_posts_live ON hotlist_posts (expires_at DESC, created_at DESC);
