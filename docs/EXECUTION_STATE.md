# EduYield OS 2027 — Execution State Ledger

**Last Updated:** 2026-12-12  
**Design Constraint:** Motion Edition palette (`#f6f7f1`, `#ffffff`, `#1e2220`, `#c8fb73`, `#dcd6ff`, `#ffb8a8`) & typography strictly preserved (`no change in design launguage and colour`).

| Slice ID | Scope | Priority | Status | Evidence / Verification |
| --- | --- | --- | --- | --- |
| `OS-00` | Baseline Discovery, Route Inventory, Competitor Matrix, Neon Architecture Docs | P0 | **Completed** | `BASELINE_AUDIT.md`, `ROUTE_INVENTORY.md`, `COMPETITOR_MATRIX.md`, `NEON_DEPLOYMENT.md`, `LEGACY_MIGRATION_MAP.md` |
| `OS-01` | Migration `004_erp_os_modules.sql` + Postgres `FORCE ROW LEVEL SECURITY` + `withTenantTransaction` | P0 | **Completed** | Verified idempotent `001`–`005` apply + non-superuser RLS isolation on PGlite WASM (`erpModules.test.ts`) |
| `OS-02` | RBAC `Teacher` role (`14` roles total) + granular permissions + School/Coaching entitlement helper | P0 | **Completed** | Verified `rbac.ts`, `GovernanceView.tsx`, and server `403` module & publish enforcement |
| `OS-03` | Canonical SIS (`StudentsView`, `ClassBatch`, atomic `POST /leads/:id/enroll`, Promote/Transfer/Withdraw + mobile cards) | P0 | **Completed** | Verified idempotent conversion, seat capacity lock, mobile cards & Student 360 (`test:browser`, `erpModules.test.ts`) |
| `OS-04` | Academics OS (`Attendance`, `Timetable + 409 Conflict + Substitutions`, `Homework`, `Exams + Publish + Report Card PDF`) | P0 | **Completed** | Verified post-submit correction reason audit, `409 TEACHER_SCHEDULE_CONFLICT`, Draft->Publish PDF isolation |
| `OS-05` | Operations P1 (`Staff Leave`, `Library Loans`, `Transport Routes`) | P1 | **Completed** | Verified `409 NO_COPIES_AVAILABLE`, `409 ROUTE_FULL`, leave approval workflow |
| `OS-06` | Family Portal Upgrade (`Academics & reports` tab: Attendance summary, Timetable, Homework, Published Report Cards, Calendar) | P0 | **Completed** | Verified draft hiding (`403`), published `%PDF-1.4` download, linked child check |
| `OS-07` | M1 Checkpoint Visual Audit & Documentation | P0 | **Completed** | Superseded by M2 Release Candidate gates below |
| `OS-08` | Active Academic Session Switcher (`PATCH /sessions/:id/activate` + UI dropdown) & Bulk Session Promotion (`POST /students/bulk-promote`) | P0 | **Completed** | Verified `409 CAPACITY_EXCEEDED`, fee preservation, Chrome UI switcher & modal |
| `OS-09` | Role-Aware `Today` Dashboard (`OperationsHome` Teacher + Principal academic snapshots + Setup readiness indicator) | P0 | **Completed** | Visually inspected `02_home_teacher.png` + Chrome Teacher perspective E2E check |
| `OS-10` | Migration `005_accounting_hr_calendar.sql` Double-Entry Cash/Expense Book (`Dr = Cr`), Period Locks (`409`), Confidential HR Payroll (`403` from Teacher/Parent) & formula-safe CSV | P1 | **Completed** | `launchReadyModules.test.ts` (unit, HTTP `403`/`409`, PGlite `005` `FORCE ROW LEVEL SECURITY`) + Chrome Finance & Payroll E2E |
| `OS-11` | Academic Calendar & Holiday Guard (`erp_academic_events`, Attendance holiday notice banner, Family Portal calendar visibility) | P1 | **Completed** | Verified `/academics/calendar` API, Attendance warning banner, Parent summary sync |
| `OS-12` | Neon Readiness Probe (`GET /api/ready` vs zero-wake `/api/health`), Fullstack Auth Emulator + Postgres `001–005` Chrome E2E, `1,000`-req Benchmark, Stale Docs Sync & `EduYield-OS-2027-Release-Candidate.zip` | P0 | **Completed** | `lint`, `109/109` tests, `build`, `verify:prod`, `benchmark`, `pre-demo-check`, `test:browser`, `e2e-fullstack-postgres-chrome` |
