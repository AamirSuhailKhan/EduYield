# EduYield OS 2027 — Legacy Persistence & Schema Migration Map

## 1. Current Persistence Modes (`src/utils/tenantPersistence.ts`)
1. **Development JSON Snapshot (`JsonFileTenantPersistence`)**: Atomic write/rename to `.data/eduyield-tenants.json` with optional AES-256-GCM encrypted backups.
2. **PostgreSQL Dual-Write Mode (`PostgresTenantPersistence`)**:
   - **Snapshot CAS Store (`002_remediation_tables.sql`)**: `eduyield_state_snapshots (id, version, sha256, snapshot_json)` using transactional `SELECT ... FOR UPDATE` + `409 Conflict` version check.
   - **Normalized Relational Sync (`001_initial_schema.sql` via `postgresRelationalSync.ts`)**: Deterministic RFC-4122 UUID mapping (`externalIdToUuid`) keeping `tenants`, `branches`, `leads`, `fee_accounts`, `payment_transactions`, `workflow_definitions`, `workflow_executions`, and `audit_logs` synchronized inside the same SQL transaction without rewriting historical payment transactions.

## 2. EduYield OS 2027 Schema Extension (`004_erp_os_modules.sql`)
Adds idempotent normalized tables + PostgreSQL Row-Level Security (`RLS`) policies without modifying or deleting any rows in `001`–`003`:

| New Table (`004`) | Source Snapshot Collection | Invariants & Constraints |
| --- | --- | --- |
| `erp_classes_batches` | `classesBatches` | `UNIQUE (institute_id, name, session_label)`, `capacity > 0`, `mode IN ('School', 'Coaching')` |
| `erp_students` | `erpStudents` | `UNIQUE (institute_id, admission_no)`, `origin_lead_id` nullable, zero Aadhaar/biometrics |
| `erp_attendance_sessions` | `attendanceSessions` | `UNIQUE (institute_id, class_batch_id, school_date)`, `status IN ('draft', 'submitted')` |
| `erp_attendance_entries` | `attendanceSessions[].entries` | `UNIQUE (session_id, student_id)`, `mark IN ('present', 'absent', 'late', 'excused')` |
| `erp_timetable_slots` | `timetableSlots` | `UNIQUE (institute_id, class_batch_id, day_of_week, period_no)`, teacher conflict checked in domain + DB |
| `erp_substitutions` | `substitutions` | Links original slot, `substitute_date`, `substitute_teacher` |
| `erp_homework_assignments` | `homeworkAssignments` | Scoped to `institute_id` & `class_batch_id`, UTC `due_date` |
| `erp_exam_terms` | `examTerms` | `max_marks > 0`, `pass_marks BETWEEN 0 AND max_marks`, `status IN ('draft', 'moderated', 'published')` |
| `erp_exam_marks` | `examMarks` | `UNIQUE (exam_term_id, student_id)`, range enforced (`0 <= marks_obtained <= max_marks` or `is_absent = true`) |
| `erp_staff_leaves` | `staffLeaves` | `status IN ('pending', 'approved', 'rejected')`, start <= end |
| `erp_library_books` | `libraryBooks` | `available_copies BETWEEN 0 AND total_copies` |
| `erp_library_loans` | `libraryLoans` | `status IN ('issued', 'returned', 'overdue')` |
| `erp_transport_routes` | `transportRoutes` | `monthly_fee_paise >= 0`, `capacity > 0` |
| `erp_transport_allocations` | `transportAllocations` | `UNIQUE (institute_id, student_id, active)` when active |

## 3. Rollback & Safe Upgrade Strategy
- All `004` DDL uses `CREATE TABLE IF NOT EXISTS` and additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements inside a transaction (`BEGIN ... COMMIT`).
- `eduyield_schema_migrations` records SHA-256 checksums per migration filename (`001`..`004`), ensuring each migration runs once cleanly.
- Existing `leads`, `feeAccounts`, `payments`, and `auditLogs` preserve IDs (`externalIdToUuid`) and paise ledger semantics untouched.
