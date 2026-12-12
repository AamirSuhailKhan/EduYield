-- EduYield OS 2027 Production Schema (Migration 005)
-- Target Engine: PostgreSQL 15+ (Neon Free/Launch & PGlite compatible)
-- Non-destructive normalized tables for Academic Calendar & Holidays,
-- Institutional Expense Book & Period Locks (Double-Entry Subledger Draft),
-- Staff Payroll Profiles, Monthly Payroll Runs & Payslip Items (strictly salary-isolated by RBAC + RLS).
-- Note: Tax calculations / statutory filings remain CA-draft until external LB-04 sign-off.

BEGIN;

-- 1. Academic Calendar Events & Holiday Guard
CREATE TABLE IF NOT EXISTS erp_academic_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  title VARCHAR(160) NOT NULL,
  event_type VARCHAR(24) NOT NULL CHECK (event_type IN ('Holiday', 'Exam', 'PTM', 'Workshop', 'Event')),
  event_date DATE NOT NULL,
  end_date DATE NOT NULL,
  affects_attendance BOOLEAN NOT NULL DEFAULT FALSE,
  description VARCHAR(300) NOT NULL DEFAULT '',
  created_by VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= event_date)
);

-- 2. Institutional Cash & Expense Vouchers (Integer Paise)
CREATE TABLE IF NOT EXISTS erp_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  voucher_no VARCHAR(48) NOT NULL,
  expense_date DATE NOT NULL,
  category VARCHAR(64) NOT NULL CHECK (
    category IN (
      'Salaries & Stipends',
      'Utilities & Rent',
      'Transport Fuel & Maintenance',
      'Academic & Library',
      'Marketing & Admissions',
      'General Admin'
    )
  ),
  vendor_name VARCHAR(120) NOT NULL,
  description VARCHAR(240) NOT NULL DEFAULT '',
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  payment_mode VARCHAR(32) NOT NULL CHECK (payment_mode IN ('Bank Transfer', 'UPI', 'Cash', 'Cheque')),
  account_code VARCHAR(16) NOT NULL DEFAULT '5020',
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'posted', 'rejected')),
  recorded_by VARCHAR(120) NOT NULL,
  approved_by VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  UNIQUE (institute_id, voucher_no)
);

-- 3. Accounting Period Locks (Prevents retroactive mutations in closed months)
CREATE TABLE IF NOT EXISTS erp_accounting_period_locks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  period_key VARCHAR(7) NOT NULL CHECK (period_key ~ '^[0-9]{4}-[0-9]{2}$'),
  locked_by VARCHAR(120) NOT NULL,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note VARCHAR(240) NOT NULL DEFAULT '',
  UNIQUE (institute_id, period_key)
);

-- 4. Staff Payroll Profiles (Isolated by RBAC: Teacher / Counsellor / Parent receive 403)
CREATE TABLE IF NOT EXISTS erp_payroll_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  staff_name VARCHAR(120) NOT NULL,
  staff_email VARCHAR(200) NOT NULL,
  designation VARCHAR(80) NOT NULL,
  department VARCHAR(64) NOT NULL DEFAULT 'Academics',
  bank_account_masked VARCHAR(32) NOT NULL DEFAULT '',
  pan_masked VARCHAR(16) NOT NULL DEFAULT '',
  basic_paise BIGINT NOT NULL CHECK (basic_paise >= 0),
  hra_paise BIGINT NOT NULL DEFAULT 0 CHECK (hra_paise >= 0),
  allowances_paise BIGINT NOT NULL DEFAULT 0 CHECK (allowances_paise >= 0),
  pf_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (pf_deduction_paise >= 0),
  pt_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (pt_deduction_paise >= 0),
  tds_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (tds_deduction_paise >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, staff_email)
);

-- 5. Monthly Payroll Runs & Immutable Run Items
CREATE TABLE IF NOT EXISTS erp_payroll_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  month_key VARCHAR(7) NOT NULL CHECK (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  status VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'locked', 'paid_recorded')),
  staff_count INTEGER NOT NULL CHECK (staff_count >= 0),
  total_gross_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_gross_paise >= 0),
  total_deductions_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_deductions_paise >= 0),
  total_net_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_net_paise >= 0),
  generated_by VARCHAR(120) NOT NULL,
  locked_by VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  note VARCHAR(240) NOT NULL DEFAULT '',
  UNIQUE (institute_id, month_key),
  CHECK (total_gross_paise = total_deductions_paise + total_net_paise)
);

CREATE TABLE IF NOT EXISTS erp_payroll_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  run_id UUID NOT NULL REFERENCES erp_payroll_runs(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES erp_payroll_profiles(id) ON DELETE RESTRICT,
  staff_name VARCHAR(120) NOT NULL,
  designation VARCHAR(80) NOT NULL,
  basic_paise BIGINT NOT NULL CHECK (basic_paise >= 0),
  hra_paise BIGINT NOT NULL DEFAULT 0 CHECK (hra_paise >= 0),
  allowances_paise BIGINT NOT NULL DEFAULT 0 CHECK (allowances_paise >= 0),
  gross_paise BIGINT NOT NULL CHECK (gross_paise >= 0),
  pf_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (pf_deduction_paise >= 0),
  pt_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (pt_deduction_paise >= 0),
  tds_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (tds_deduction_paise >= 0),
  leave_deduction_paise BIGINT NOT NULL DEFAULT 0 CHECK (leave_deduction_paise >= 0),
  net_pay_paise BIGINT NOT NULL CHECK (net_pay_paise >= 0),
  payout_status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending', 'paid_recorded')),
  UNIQUE (run_id, profile_id)
);

-- 6. Composite Tenant Indexes
CREATE INDEX IF NOT EXISTS idx_erp_events_tenant_date ON erp_academic_events (institute_id, session_label, event_date);
CREATE INDEX IF NOT EXISTS idx_erp_expenses_tenant_date ON erp_expenses (institute_id, status, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_payroll_runs_tenant_month ON erp_payroll_runs (institute_id, month_key DESC);

-- 7. PostgreSQL Row-Level Security (Transaction-local `app.current_institute_id`, Neon PgBouncer safe)
DO $$
DECLARE
  tbl TEXT;
  pol_name TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'erp_academic_events',
      'erp_expenses',
      'erp_accounting_period_locks',
      'erp_payroll_profiles',
      'erp_payroll_runs',
      'erp_payroll_items'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    pol_name := tbl || '_tenant_isolation';
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = tbl AND policyname = pol_name
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING (institute_id = NULLIF(current_setting(''app.current_institute_id'', true), '''')::uuid) WITH CHECK (institute_id = NULLIF(current_setting(''app.current_institute_id'', true), '''')::uuid)',
        pol_name,
        tbl
      );
    END IF;
  END LOOP;
END $$;

COMMIT;
