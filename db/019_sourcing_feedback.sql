-- 019: Right / Wrong marks on outside-search results, per tenant. Safe to run again.
CREATE TABLE IF NOT EXISTS sourcing_feedback (
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  job        TEXT NOT NULL DEFAULT '',
  mark       TEXT NOT NULL CHECK (mark IN ('right', 'wrong')),
  ai_verdict TEXT,
  via        TEXT[] NOT NULL DEFAULT '{}',
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, url, job)
);
