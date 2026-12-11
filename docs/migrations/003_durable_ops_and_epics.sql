-- EduYield Durable Job Queue & Phase 3 Operational Epics (Migration 003)
-- Target Engine: PostgreSQL 15+
-- Non-destructive incremental migration for:
--   1. Durable background job queue with retry & dead-letter handling (Epic 04)
--   2. Manager stage-reversal & reopen approval workflow (Epic 05)
--   3. Customer-approved time-limited support impersonation grants (Epic 08)
--   4. Direct bank/gateway settlement batch reconciliation records (Epic 01)

BEGIN;

CREATE TABLE IF NOT EXISTS eduyield_job_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_name VARCHAR(80) NOT NULL,
  institute_id VARCHAR(128),
  singleton_key VARCHAR(200) NOT NULL UNIQUE,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  last_error VARCHAR(500),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eduyield_job_queue_claim
  ON eduyield_job_queue (queue_name, status, available_at ASC);

CREATE TABLE IF NOT EXISTS stage_approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  from_stage VARCHAR(32) NOT NULL,
  to_stage VARCHAR(32) NOT NULL,
  reason VARCHAR(240) NOT NULL,
  requested_by VARCHAR(128) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by VARCHAR(128),
  decided_note VARCHAR(240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS support_impersonation_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_key VARCHAR(128) UNIQUE NOT NULL,
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  support_ticket_id VARCHAR(128) NOT NULL,
  approved_by_user_id VARCHAR(128) NOT NULL,
  granted_to_admin_uid VARCHAR(128) NOT NULL,
  scope VARCHAR(48) NOT NULL DEFAULT 'read_only_diagnostics',
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settlement_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider VARCHAR(32) NOT NULL,
  settlement_utr VARCHAR(120) NOT NULL,
  matched_receipt_count INTEGER NOT NULL DEFAULT 0,
  total_settled_paise BIGINT NOT NULL CHECK (total_settled_paise > 0),
  reconciled_by VARCHAR(128) NOT NULL,
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, settlement_utr)
);

COMMIT;
