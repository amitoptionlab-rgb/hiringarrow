-- 020: keep the headline of a marked profile, so Right marks can build new searches. Safe to run again.
ALTER TABLE sourcing_feedback ADD COLUMN IF NOT EXISTS headline TEXT NOT NULL DEFAULT '';
