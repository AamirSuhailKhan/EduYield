-- EduYield OS 2027 Production Schema (Migration 004)
-- Target Engine: PostgreSQL 15+ (Neon Free/Launch & PGlite compatible)
-- Non-destructive normalized tables for Canonical SIS, School/Coaching Classes & Batches,
-- Daily Attendance, Timetable & Substitutions, Homework, Exams & Report Cards,
-- Focused Campus Operations (Staff Leave, Library, Transport),
-- plus PostgreSQL Row-Level Security (RLS) scoped by transaction-local `app.current_institute_id`.
-- Note: Sensitive national IDs (e.g., Aadhaar) and biometrics remain excluded.

BEGIN;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS enabled_modules_json JSONB NOT NULL DEFAULT '{"admissions":true,"fees":true,"students":true,"academics":true,"operations":true,"parent":true}'::jsonb;

-- 1. Classes & Batches (School Mode Class/Section or Coaching Mode Course/Batch)
CREATE TABLE IF NOT EXISTS erp_classes_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  mode VARCHAR(20) NOT NULL CHECK (mode IN ('School', 'Coaching')),
  name VARCHAR(120) NOT NULL,
  code VARCHAR(40) NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 40 CHECK (capacity > 0),
  annual_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (annual_fee_paise >= 0),
  homeroom_teacher VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, session_label, name)
);

-- 2. Canonical Student Information System (SIS)
CREATE TABLE IF NOT EXISTS erp_students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  class_batch_id UUID REFERENCES erp_classes_batches(id) ON DELETE SET NULL,
  origin_lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  admission_no VARCHAR(48) NOT NULL,
  student_name VARCHAR(120) NOT NULL,
  guardian_name VARCHAR(120) NOT NULL,
  guardian_phone VARCHAR(24) NOT NULL,
  guardian_email VARCHAR(200),
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  class_batch_name VARCHAR(120) NOT NULL,
  roll_no VARCHAR(32),
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'promoted', 'transferred', 'withdrawn', 'graduated')),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, admission_no),
  UNIQUE (institute_id, origin_lead_id)
);

-- 3. Daily Attendance Sessions & Entries
CREATE TABLE IF NOT EXISTS erp_attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  class_batch_id UUID NOT NULL REFERENCES erp_classes_batches(id) ON DELETE CASCADE,
  school_date DATE NOT NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  marked_by VARCHAR(120) NOT NULL,
  last_correction_reason VARCHAR(240),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, class_batch_id, school_date)
);

CREATE TABLE IF NOT EXISTS erp_attendance_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  attendance_session_id UUID NOT NULL REFERENCES erp_attendance_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES erp_students(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  note VARCHAR(200) NOT NULL DEFAULT '',
  UNIQUE (attendance_session_id, student_id)
);

-- 4. Timetable Slots & Substitutions
CREATE TABLE IF NOT EXISTS erp_timetable_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  class_batch_id UUID NOT NULL REFERENCES erp_classes_batches(id) ON DELETE CASCADE,
  day_of_week VARCHAR(12) NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat')),
  period_no SMALLINT NOT NULL CHECK (period_no BETWEEN 1 AND 12),
  start_time VARCHAR(16) NOT NULL,
  end_time VARCHAR(16) NOT NULL,
  subject_name VARCHAR(80) NOT NULL,
  teacher_name VARCHAR(120) NOT NULL,
  room VARCHAR(48) NOT NULL DEFAULT '',
  UNIQUE (institute_id, session_label, class_batch_id, day_of_week, period_no)
);

CREATE TABLE IF NOT EXISTS erp_substitutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  slot_id UUID NOT NULL REFERENCES erp_timetable_slots(id) ON DELETE CASCADE,
  substitute_date DATE NOT NULL,
  original_teacher VARCHAR(120) NOT NULL,
  substitute_teacher VARCHAR(120) NOT NULL,
  reason VARCHAR(200) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institute_id, slot_id, substitute_date)
);

-- 5. Homework & Class Notices
CREATE TABLE IF NOT EXISTS erp_homework_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  class_batch_id UUID NOT NULL REFERENCES erp_classes_batches(id) ON DELETE CASCADE,
  subject_name VARCHAR(80) NOT NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  due_date DATE NOT NULL,
  assigned_by VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Exams, Marks Entry & Published Report Cards
CREATE TABLE IF NOT EXISTS erp_exam_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  session_label VARCHAR(40) NOT NULL DEFAULT '2026-27',
  class_batch_id UUID NOT NULL REFERENCES erp_classes_batches(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  subject_name VARCHAR(80) NOT NULL,
  exam_date DATE NOT NULL,
  max_marks INTEGER NOT NULL CHECK (max_marks > 0 AND max_marks <= 1000),
  pass_marks INTEGER NOT NULL CHECK (pass_marks >= 0 AND pass_marks <= max_marks),
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'moderated', 'published')),
  published_by VARCHAR(120),
  published_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS erp_exam_marks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  exam_term_id UUID NOT NULL REFERENCES erp_exam_terms(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES erp_students(id) ON DELETE CASCADE,
  marks_obtained NUMERIC(6,2),
  is_absent BOOLEAN NOT NULL DEFAULT FALSE,
  grade VARCHAR(8) NOT NULL DEFAULT '',
  remarks VARCHAR(240) NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_term_id, student_id)
);

-- 7. P1 Focused Campus Operations (Staff Leave, Library, Transport)
CREATE TABLE IF NOT EXISTS erp_staff_leaves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  staff_name VARCHAR(120) NOT NULL,
  staff_email VARCHAR(200) NOT NULL,
  leave_type VARCHAR(32) NOT NULL CHECK (leave_type IN ('Casual', 'Medical', 'Academic Duty', 'Earned')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason VARCHAR(240) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by VARCHAR(120),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS erp_library_books (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  isbn VARCHAR(40) NOT NULL,
  title VARCHAR(180) NOT NULL,
  author VARCHAR(120) NOT NULL,
  category VARCHAR(60) NOT NULL,
  total_copies INTEGER NOT NULL CHECK (total_copies > 0),
  available_copies INTEGER NOT NULL CHECK (available_copies >= 0 AND available_copies <= total_copies)
);

CREATE TABLE IF NOT EXISTS erp_library_loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  book_id UUID NOT NULL REFERENCES erp_library_books(id) ON DELETE RESTRICT,
  borrower_student_id UUID NOT NULL REFERENCES erp_students(id) ON DELETE RESTRICT,
  borrower_name VARCHAR(120) NOT NULL,
  issued_date DATE NOT NULL,
  due_date DATE NOT NULL,
  returned_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'returned', 'overdue'))
);

CREATE TABLE IF NOT EXISTS erp_transport_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  route_code VARCHAR(40) NOT NULL,
  route_name VARCHAR(140) NOT NULL,
  vehicle_no VARCHAR(40) NOT NULL,
  driver_name VARCHAR(120) NOT NULL,
  driver_phone VARCHAR(24) NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  monthly_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (monthly_fee_paise >= 0),
  UNIQUE (institute_id, route_code)
);

CREATE TABLE IF NOT EXISTS erp_transport_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  route_id UUID NOT NULL REFERENCES erp_transport_routes(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES erp_students(id) ON DELETE CASCADE,
  stop_name VARCHAR(120) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Composite Tenant Query Indexes
CREATE INDEX IF NOT EXISTS idx_erp_students_tenant_class ON erp_students (institute_id, class_batch_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_attendance_tenant_date ON erp_attendance_sessions (institute_id, school_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_timetable_tenant_day ON erp_timetable_slots (institute_id, day_of_week, period_no);
CREATE INDEX IF NOT EXISTS idx_erp_exam_terms_tenant_status ON erp_exam_terms (institute_id, status, exam_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_homework_tenant_due ON erp_homework_assignments (institute_id, due_date DESC);

-- 9. PostgreSQL Row-Level Security (Transaction-local `app.current_institute_id`, Neon PgBouncer safe)
DO $$
DECLARE
  tbl TEXT;
  pol_name TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'erp_classes_batches',
      'erp_students',
      'erp_attendance_sessions',
      'erp_attendance_entries',
      'erp_timetable_slots',
      'erp_substitutions',
      'erp_homework_assignments',
      'erp_exam_terms',
      'erp_exam_marks',
      'erp_staff_leaves',
      'erp_library_books',
      'erp_library_loans',
      'erp_transport_routes',
      'erp_transport_allocations'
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
