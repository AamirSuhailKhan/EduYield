-- EduYield Remediation Tables (Migration 002)
-- Target Engine: PostgreSQL 15+
-- Non-destructive incremental migration for:
--   1. Idempotent migration version tracking (B2)
--   2. Optimistic versioned JSONB snapshot persistence with CAS lock support (B2)
--   3. Cross-instance atomic rate-limit counters (B6, Owner Decision A2)

BEGIN;

CREATE TABLE IF NOT EXISTS eduyield_schema_migrations (
  version VARCHAR(80) PRIMARY KEY,
  checksum CHAR(64) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eduyield_state_snapshots (
  id VARCHAR(64) PRIMARY KEY,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  sha256 VARCHAR(64) NOT NULL,
  snapshot_json JSONB NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE eduyield_state_snapshots
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket_key VARCHAR(220) PRIMARY KEY,
  window_start_ms BIGINT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_expires_at
  ON rate_limit_counters (expires_at);

COMMIT;
