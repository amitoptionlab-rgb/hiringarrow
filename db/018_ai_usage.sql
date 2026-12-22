-- One row per AI model call (tokens and estimated cost), plus a cache of JD readings. Safe to run again.
CREATE TABLE IF NOT EXISTS ai_usage (
  id            BIGSERIAL PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  feature       TEXT NOT NULL,
  model         TEXT NOT NULL,
  input_tokens  INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  cost_usd      NUMERIC(12,6) NOT NULL DEFAULT 0,
  ok            BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage (at);
CREATE INDEX IF NOT EXISTS ai_usage_tenant_at ON ai_usage (tenant_id, at);
CREATE TABLE IF NOT EXISTS ai_jd_cache (
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hash       TEXT NOT NULL,
  reply      JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, hash)
);
