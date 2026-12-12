# EduYield OS 2027 — Baseline Audit (Verified Repository State)

**Checked:** 2026-12-12  
**Branch:** `pre-work`  
**Stack Verified from Repo:** React `19.0.1` + Vite `8.3.0` + Tailwind CSS `4.3.3`, Express `4.21.2` + TypeScript `7.0.2`, `pg` `8.23.1`, `@electric-sql/pglite` `0.6.3`, Firebase Auth `13.5.0`, Lucide, Recharts, Motion.  
**Design Policy:** Keep the existing Motion Edition visual design language and color system (`#f6f7f1` ivory, `#ffffff` surfaces, `#1e2220` ink, `#c8fb73` lime, `#dcd6ff` lavender, `#ffb8a8`/`#ff9c88` pinkish-peach) unchanged.

## 1. Baseline Module Status Before OS 2027 Vertical Slices

| Module / Capability | Route / Entrypoint | Backend & Persistence | Permission / Security | Baseline Status | Gap to EduYield OS 2027 |
| --- | --- | --- | --- | --- | --- |
| Public Marketing & Demo Intake | `/`, `/welcome`, `/pricing`, `/privacy`, `/terms`, `/security` | `POST /api/public/demo-request`, rate limited + Turnstile flag | Public + rate-limit fail-closed (`PostgresRateLimitStore`) | **Working** | Keep visual design & colors untouched; ensure copy reflects real state |
| Workspace Home (`Today`) | `/workspace` (`OverviewView` / `OperationsHome`) | Hydrated via `/api/tenants/:instituteId/workspace` | Role-scoped visibility + branch filter | **Working** | Add Teacher / Student / Academic inbox triggers once ERP slices land |
| Admissions Desk | `/workspace` (`AdmissionsDeskView`) | `/api/tenants/:id/leads*`, dedupe `409`, stage approval `003` | `leads:view`, `leads:write`, `leads:approve` | **Working** | Missing atomic 1-transaction lead -> canonical student + class enrollment |
| Fee Ledger & Collections | `/workspace` (`FeeDeskView`) | `/api/tenants/:id/fee-accounts*`, paise math, PDF receipt | `fees:*`, `hold:*`, Razorpay HMAC webhook behind flags | **Working** | Keep paise ledger intact; link canonical `studentId` |
| Task Queue & Shift Handover | `/workspace` (`TaskQueueView`) | `/api/tenants/:id/tasks*`, `/handovers` | `tasks:work`, staff note isolation | **Working** | Surface Attendance/Substitution/Leave follow-up items cleanly |
| Automation & AI | `/workspace` (`PlaybooksAiView`) | `/workflows/*`, `/ai/*`, `durableJobQueue.ts` | Flag-gated (`ENABLE_AI=false`), fail-closed templates | **Working (Flag-gated)** | Add academic workflow triggers where appropriate |
| CSV/XLSX Import & Audit | `/workspace` (`AuditImportView`) | `/imports/*`, `/imports/parse-xlsx`, rollback | `tenant:manage`, formula injection protection | **Working** | Keep intact; add optional student roster export/import linkage |
| Family Portal | `/workspace` (`ParentPortalView`) | `/api/tenants/:id/parent/*` | `Parent` restricted strictly to `linkedStudentIds` | **Partial (Fees only)** | Add Child Switcher + Attendance + Timetable + Homework + Published Report Cards |
| Governance & Settings | `/workspace` (`GovernanceView`) | `/members`, `/invites`, `/branches`, `/sessions`, `/onboarding`, `/billing/*` | 13 RBAC roles, MFA gates for admin | **Working** | Add `Teacher` role, School/Coaching mode toggle & Academic Session switcher |
| Canonical Student SIS | Schema only (`students`, `enrollments` in `001`) | `syncSnapshotToRelationalTables` did not sync `students` | Missing `students:*` permissions & routes | **Not Present (Backend/UI)** | **P0 Slice**: Add `ErpStudentRecord`, `ClassBatch`, CRUD, promote/transfer, timeline |
| Daily Attendance | Not present | Not present | Not present | **Not Present** | **P0 Slice**: Roster marking (`draft`/`submitted`), correction reason audit, parent view |
| Timetable & Substitutions | Not present | Not present | Not present | **Not Present** | **P0 Slice**: Weekly class/batch periods, teacher conflict `409`, substitutions |
| Homework & Class Notices | Not present | Not present | Not present | **Not Present** | **P0 Slice**: Teacher homework assign + due dates + guardian read-only feed |
| Exams & Report Cards | Not present | Not present | Not present | **Not Present** | **P0 Slice**: Exam terms, range-validated marks, Draft->Publish gate, Report Card PDF |
| HR/Leave, Library, Transport | Not present | Not present | Not present | **Not Present** | **P1 Focused Slice**: Teacher leave + substitution awareness, Library loans, Transport capacity |
| Postgres RLS + Transaction Context | `001`–`003` SQL files | JSONB snapshot CAS + partial `001` relational sync | Missing PostgreSQL RLS policies on tables | **Partial** | Add `004_erp_os_modules.sql` with `ENABLE/FORCE ROW LEVEL SECURITY` + `SET LOCAL` helper |

## 2. External Blockers Remaining Unchanged
- `LB-01` DPDP Legal/Counsel Sign-Off (no compliance claim asserted)
- `LB-02` Security & CERT-In Operational Runbook Sign-Off
- `LB-03` Live Payment Gateway Merchant KYC (Razorpay / Cashfree)
- `LB-04` Chartered Accountant GST / TDS Validation
- `LB-05` Meta BSP + TRAI DLT Registration
- `LB-06` Live Customer Discovery / Benchmark Interviews
- `LB-07` Paid 30-Day Institutional Pilot Onboarding
