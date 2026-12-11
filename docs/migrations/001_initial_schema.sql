-- EduYield Production Relational Schema (Migration 001)
-- Target Engine: PostgreSQL 15+
-- Non-destructive baseline schema covering multi-tenant RBAC, Admissions,
-- Fee Ledger (exact integer paise), Unified Lifecycle, Consent/DPDP,
-- Workflows, Managed Ops, Billing Subscriptions, and Audit Logs.
-- Note: Sensitive national IDs (e.g., Aadhaar) and biometrics are intentionally excluded.

BEGIN;

-- Uses PostgreSQL 13+ built-in core gen_random_uuid() without requiring superuser CREATE EXTENSION privileges.

-- 1. Tenants, Branches & Academic Sessions
CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(140) NOT NULL,
  city VARCHAR(80) NOT NULL,
  segment VARCHAR(40) NOT NULL CHECK (segment IN ('Coaching', 'School', 'Preschool', 'Skill Institute')),
  desk_mode VARCHAR(20) NOT NULL DEFAULT 'both' CHECK (desk_mode IN ('admissions', 'fees', 'both')),
  monthly_ad_spend_paise BIGINT NOT NULL DEFAULT 0 CHECK (monthly_ad_spend_paise >= 0),
  avg_admission_value_paise BIGINT NOT NULL DEFAULT 0 CHECK (avg_admission_value_paise >= 0),
  active_students INTEGER NOT NULL DEFAULT 0 CHECK (active_students >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('onboarding', 'active', 'suspended', 'offboarding')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name VARCHAR(100) NOT NULL,
  city VARCHAR(80) NOT NULL,
  working_hours_start_ist SMALLINT NOT NULL DEFAULT 8 CHECK (working_hours_start_ist BETWEEN 0 AND 23),
  working_hours_end_ist SMALLINT NOT NULL DEFAULT 21 CHECK (working_hours_end_ist BETWEEN 1 AND 24),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS academic_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  label VARCHAR(40) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (institute_id, label)
);

CREATE TABLE IF NOT EXISTS courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  name VARCHAR(120) NOT NULL,
  base_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (base_fee_paise >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users, Roles, Permissions & Memberships
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_auth_uid VARCHAR(128) UNIQUE NOT NULL,
  email VARCHAR(200) UNIQUE NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_enrolled BOOLEAN NOT NULL DEFAULT FALSE,
  suspended BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roles (
  role_key VARCHAR(48) PRIMARY KEY,
  scope VARCHAR(20) NOT NULL CHECK (scope IN ('platform', 'tenant', 'guardian')),
  requires_mfa BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_key VARCHAR(48) NOT NULL REFERENCES roles(role_key) ON DELETE CASCADE,
  permission_key VARCHAR(64) NOT NULL,
  PRIMARY KEY (role_key, permission_key)
);

CREATE TABLE IF NOT EXISTS memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role_key VARCHAR(48) NOT NULL REFERENCES roles(role_key),
  branch_ids UUID[] NOT NULL DEFAULT '{}',
  linked_student_ids UUID[] NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, user_id)
);

CREATE TABLE IF NOT EXISTS staff_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  email VARCHAR(200) NOT NULL,
  role_key VARCHAR(48) NOT NULL REFERENCES roles(role_key),
  branch_ids UUID[] NOT NULL DEFAULT '{}',
  linked_student_ids UUID[] NOT NULL DEFAULT '{}',
  token_hash CHAR(64) UNIQUE NOT NULL,
  invited_by UUID NOT NULL REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Unified Guardians, Students, Admissions Leads & Enrollments
CREATE TABLE IF NOT EXISTS guardians (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  full_name VARCHAR(120) NOT NULL,
  phone_e164_or_local VARCHAR(24) NOT NULL,
  email VARCHAR(200),
  preferred_language VARCHAR(20) NOT NULL DEFAULT 'Hindi' CHECK (preferred_language IN ('English', 'Hindi', 'Hinglish')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, phone_e164_or_local)
);

CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_id UUID REFERENCES academic_sessions(id) ON DELETE SET NULL,
  guardian_id UUID REFERENCES guardians(id) ON DELETE SET NULL,
  student_name VARCHAR(120) NOT NULL,
  guardian_name VARCHAR(120) NOT NULL,
  phone VARCHAR(24) NOT NULL,
  course_interest VARCHAR(100) NOT NULL,
  source VARCHAR(40) NOT NULL,
  campaign VARCHAR(120) NOT NULL DEFAULT 'Direct',
  stage VARCHAR(32) NOT NULL DEFAULT 'New',
  temperature VARCHAR(16) NOT NULL DEFAULT 'Hot',
  decision_maker VARCHAR(20) NOT NULL DEFAULT 'Parent',
  assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  first_contacted_at TIMESTAMPTZ,
  response_minutes INTEGER,
  demo_slot VARCHAR(80),
  fee_value_paise BIGINT NOT NULL DEFAULT 0 CHECK (fee_value_paise >= 0),
  lost_reason VARCHAR(120),
  preferred_language VARCHAR(20) NOT NULL DEFAULT 'Hindi',
  last_note VARCHAR(600) NOT NULL DEFAULT '',
  anonymized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  activity_type VARCHAR(48) NOT NULL,
  from_stage VARCHAR(32),
  to_stage VARCHAR(32),
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  guardian_id UUID NOT NULL REFERENCES guardians(id) ON DELETE RESTRICT,
  origin_lead_id UUID UNIQUE REFERENCES leads(id) ON DELETE SET NULL,
  student_name VARCHAR(120) NOT NULL,
  enrollment_status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (enrollment_status IN ('active', 'completed', 'withdrawn')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_id UUID REFERENCES academic_sessions(id) ON DELETE SET NULL,
  course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
  class_batch VARCHAR(80) NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, student_id, session_id)
);

-- 4. Fee Plans, Accounts, Ledger Entries, Payments, Refunds, Settlements & Disputes
CREATE TABLE IF NOT EXISTS fee_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  session_id UUID REFERENCES academic_sessions(id) ON DELETE SET NULL,
  course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
  name VARCHAR(120) NOT NULL,
  total_amount_paise BIGINT NOT NULL CHECK (total_amount_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fee_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  student_id UUID REFERENCES students(id) ON DELETE RESTRICT,
  guardian_id UUID REFERENCES guardians(id) ON DELETE RESTRICT,
  fee_plan_id UUID REFERENCES fee_plans(id) ON DELETE SET NULL,
  student_name VARCHAR(120) NOT NULL,
  guardian_name VARCHAR(120) NOT NULL,
  phone VARCHAR(24) NOT NULL,
  class_batch VARCHAR(80) NOT NULL,
  term_label VARCHAR(60) NOT NULL,
  total_fee_paise BIGINT NOT NULL CHECK (total_fee_paise > 0),
  concession_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (concession_amount_paise >= 0),
  concession_reason VARCHAR(160),
  concession_approver VARCHAR(80),
  paid_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (paid_amount_paise >= 0),
  due_date DATE NOT NULL,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'UPI',
  reconciliation_status VARCHAR(20) NOT NULL DEFAULT 'Pending' CHECK (reconciliation_status IN ('Matched', 'Pending', 'Mismatch')),
  autopay_enrolled BOOLEAN NOT NULL DEFAULT FALSE,
  hold_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  hold_reason VARCHAR(240),
  preferred_language VARCHAR(20) NOT NULL DEFAULT 'Hindi',
  cadence_stage VARCHAR(40) NOT NULL DEFAULT 'Manual review',
  last_outbound_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fee_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fee_account_id UUID NOT NULL REFERENCES fee_accounts(id) ON DELETE RESTRICT,
  installment_number SMALLINT NOT NULL CHECK (installment_number > 0),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  paid_paise BIGINT NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
  due_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'partial', 'paid', 'waived')),
  UNIQUE (fee_account_id, installment_number)
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fee_account_id UUID NOT NULL REFERENCES fee_accounts(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  mode VARCHAR(32) NOT NULL,
  reference VARCHAR(100) NOT NULL,
  source VARCHAR(24) NOT NULL CHECK (source IN ('manual', 'gateway_webhook')),
  status VARCHAR(24) NOT NULL CHECK (status IN ('initiated', 'pending', 'verified', 'failed', 'refunded', 'reconciled')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  provider VARCHAR(32),
  provider_payment_id VARCHAR(128),
  idempotency_key VARCHAR(160),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_ref_per_tenant
  ON payment_transactions (institute_id, UPPER(reference));

CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fee_account_id UUID NOT NULL REFERENCES fee_accounts(id) ON DELETE RESTRICT,
  entry_type VARCHAR(24) NOT NULL CHECK (entry_type IN ('charge', 'payment', 'concession', 'refund', 'adjustment')),
  signed_amount_paise BIGINT NOT NULL,
  payment_transaction_id UUID REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  note VARCHAR(240) NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_transaction_id UUID NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  fee_installment_id UUID NOT NULL REFERENCES fee_installments(id) ON DELETE RESTRICT,
  allocated_paise BIGINT NOT NULL CHECK (allocated_paise > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  payment_transaction_id UUID NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  reason VARCHAR(240) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('requested', 'approved', 'processed', 'failed')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fee_account_id UUID NOT NULL REFERENCES fee_accounts(id) ON DELETE RESTRICT,
  adjustment_type VARCHAR(24) NOT NULL CHECK (adjustment_type IN ('discount', 'scholarship', 'write_off', 'correction')),
  amount_paise BIGINT NOT NULL,
  reason VARCHAR(240) NOT NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider VARCHAR(32) NOT NULL,
  provider_settlement_id VARCHAR(128) NOT NULL,
  gross_paise BIGINT NOT NULL,
  fee_paise BIGINT NOT NULL DEFAULT 0,
  tax_paise BIGINT NOT NULL DEFAULT 0,
  net_paise BIGINT NOT NULL,
  settled_at TIMESTAMPTZ NOT NULL,
  UNIQUE (institute_id, provider, provider_settlement_id)
);

CREATE TABLE IF NOT EXISTS payment_commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fee_account_id UUID NOT NULL REFERENCES fee_accounts(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  promise_date DATE NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('Active', 'Kept', 'Missed', 'Cancelled')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fee_account_id UUID NOT NULL REFERENCES fee_accounts(id) ON DELETE RESTRICT,
  request_type VARCHAR(24) NOT NULL CHECK (request_type IN ('callback', 'payment_plan', 'dispute', 'assistance')),
  message VARCHAR(600) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved')),
  resolution_note VARCHAR(400),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. DPDP Consent, Templates, Communications, Tasks & Workflows
CREATE TABLE IF NOT EXISTS consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  guardian_phone VARCHAR(24) NOT NULL,
  guardian_name VARCHAR(120) NOT NULL,
  whatsapp_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  sms_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  voice_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_verified_for_minor BOOLEAN NOT NULL DEFAULT FALSE,
  opt_out_channels VARCHAR(16)[] NOT NULL DEFAULT '{}',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, guardian_phone)
);

CREATE TABLE IF NOT EXISTS communication_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  desk VARCHAR(16) NOT NULL CHECK (desk IN ('admissions', 'fees')),
  name VARCHAR(120) NOT NULL,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('WhatsApp', 'SMS', 'Call Script')),
  language VARCHAR(20) NOT NULL CHECK (language IN ('English', 'Hindi')),
  approval_status VARCHAR(24) NOT NULL CHECK (approval_status IN ('Approved', 'Pending Review', 'Rejected')),
  dlt_template_id VARCHAR(64),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  entity_type VARCHAR(16) NOT NULL CHECK (entity_type IN ('lead', 'fee')),
  entity_id UUID NOT NULL,
  channel VARCHAR(24) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  template_id UUID REFERENCES communication_templates(id) ON DELETE SET NULL,
  direction VARCHAR(16) NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  channel VARCHAR(24) NOT NULL,
  body TEXT NOT NULL,
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'dry_run',
  provider_message_id VARCHAR(128),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  desk VARCHAR(16) NOT NULL CHECK (desk IN ('admissions', 'fees')),
  entity_id UUID NOT NULL,
  channel VARCHAR(24) NOT NULL,
  title VARCHAR(180) NOT NULL,
  assignee_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  due_at TIMESTAMPTZ NOT NULL,
  sla_minutes INTEGER NOT NULL DEFAULT 15,
  status VARCHAR(20) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Escalated')),
  priority VARCHAR(16) NOT NULL DEFAULT 'High' CHECK (priority IN ('Urgent', 'High', 'Normal')),
  outcome VARCHAR(120),
  notes VARCHAR(600) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workflow_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  trigger_event VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  dry_run_only BOOLEAN NOT NULL DEFAULT TRUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workflow_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  workflow_id UUID NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('queued', 'dry_run', 'blocked', 'completed', 'failed', 'dead_letter')),
  result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, idempotency_key)
);

-- 6. Integrations, Webhooks, Imports, Support, Billing, Impact & Audit Logs
CREATE TABLE IF NOT EXISTS integration_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider VARCHAR(40) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  sandbox_mode BOOLEAN NOT NULL DEFAULT TRUE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, provider)
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID REFERENCES tenants(id) ON DELETE RESTRICT,
  provider VARCHAR(32) NOT NULL,
  idempotency_key VARCHAR(160) NOT NULL,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  processing_status VARCHAR(24) NOT NULL DEFAULT 'received',
  payload_hash CHAR(64) NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, idempotency_key)
);

CREATE TABLE IF NOT EXISTS import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  mode VARCHAR(16) NOT NULL CHECK (mode IN ('leads', 'fees')),
  imported_ids UUID[] NOT NULL DEFAULT '{}',
  imported_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'rolled_back')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rolled_back_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  category VARCHAR(40) NOT NULL,
  priority VARCHAR(16) NOT NULL DEFAULT 'Normal',
  status VARCHAR(24) NOT NULL DEFAULT 'open',
  subject VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  plan_code VARCHAR(40) NOT NULL,
  billing_cycle VARCHAR(20) NOT NULL CHECK (billing_cycle IN ('monthly', 'quarterly', 'annual')),
  retainer_paise BIGINT NOT NULL DEFAULT 0 CHECK (retainer_paise >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'pilot' CHECK (status IN ('pilot', 'active', 'past_due', 'cancelled')),
  current_period_start DATE NOT NULL,
  current_period_end DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(48) NOT NULL,
  action VARCHAR(80) NOT NULL,
  target_type VARCHAR(48) NOT NULL,
  target_id VARCHAR(128) NOT NULL,
  summary VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS impact_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  baseline_notes TEXT NOT NULL,
  total_collections_paise BIGINT NOT NULL DEFAULT 0,
  verified_gateway_collections_paise BIGINT NOT NULL DEFAULT 0,
  manual_pending_collections_paise BIGINT NOT NULL DEFAULT 0,
  recovered_leads_count INTEGER NOT NULL DEFAULT 0,
  admitted_count INTEGER NOT NULL DEFAULT 0,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, period_start, period_end)
);

-- 7. Composite Query Indexes
CREATE INDEX IF NOT EXISTS idx_leads_tenant_stage_created
  ON leads (institute_id, stage, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fee_accounts_tenant_recon_due
  ON fee_accounts (institute_id, reconciliation_status, due_date ASC);

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status_due
  ON tasks (institute_id, status, due_at ASC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created
  ON audit_logs (institute_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_tenant_account
  ON payment_transactions (institute_id, fee_account_id, created_at DESC);

COMMIT;
