-- 021: the recruiter's shortlist: who was picked for which job, where it stands, when to follow up. Safe to run again.
CREATE TABLE IF NOT EXISTS shortlist (
  id           BIGSERIAL PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job          TEXT NOT NULL DEFAULT '',
  person       TEXT NOT NULL,
  name         TEXT NOT NULL,
  url          TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'shortlisted',
  note         TEXT NOT NULL DEFAULT '',
  follow_up    DATE,
  check_result JSONB,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job, person)
);
