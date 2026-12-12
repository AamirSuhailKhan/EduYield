# EduYield OS — Education Operating System & Revenue Desk (Milestone 2 Release Candidate)

**Positioning:** *EduYield OS — Run your institution, from first enquiry to classroom and fee resolution.*  
Combines **Admissions Recovery** and **Fee Collections** with a canonical **Student Information System (SIS)** + **Bulk Session Promotion**, **Daily Academics** (Attendance + Holiday Guard, Conflict-Checked Timetable & Substitutions, Homework, Exams & Provisional Report Cards, Academic Calendar), **Family Portal**, and **Campus, Accounting & HR Payroll Operations** (Staff Leave, Library, Transport, Double-Entry Cash/Expense Trial Balance + Period Locks, Confidential Staff Payroll) — built for both **Schools** and **Coaching Institutes**.

> **Release Status:** **NOT READY FOR PUBLIC PRODUCTION.** Milestone M2 is verified for controlled staging and synthetic demos. Live payment gateways (`ENABLE_PAYMENT_WEBHOOKS=false`), WhatsApp/SMS BSPs (`ENABLE_MESSAGING_ADAPTER=false`), and AI (`ENABLE_AI=false`) stay disabled until `LB-01`–`LB-07` external legal, KYC, CA, and TRAI DLT approvals are signed (see [`docs/LAUNCH_READINESS.md`](docs/LAUNCH_READINESS.md) and [`docs/MODULE_STATUS.md`](docs/MODULE_STATUS.md)).

---

## Local Setup & Verification

Requirements: **Node.js 22/24+** and **npm 10/11+** (`package-lock.json`). See [`docs/NEON_DEPLOYMENT.md`](docs/NEON_DEPLOYMENT.md) for Neon Free PostgreSQL (`ap-south-1`, pooled `-pooler` + `DIRECT_DATABASE_URL`, transaction-local RLS).
```sh
npm ci --legacy-peer-deps
npm run lint
npm test
npm run build
npm run db:migrate
npm run verify:prod
node scripts/pre-demo-check.mjs
$env:EDUYIELD_REQUIRE_BROWSER='true'; npm run test:browser
npm run dev
```

### Synthetic Demo Workspace & Roles
- Open `http://localhost:3000/` for the marketing website, `http://localhost:3000/workspace` for the multi-institute ERP & Revenue workspace, and `http://localhost:3000/enquire/inst-apex-pune` for the public admission enquiry form (`?invite=<token>` supported on `/workspace` for team/guardian onboarding).
- In Demo Mode (`Privacy-safe synthetic fixtures only`), use the **Preview as (demo only)** dropdown in the sidebar to inspect `Owner`, `Principal`, `Counsellor`, `Caller`, `Accountant`, and `Teacher` views.
- API health & readiness endpoints: `http://localhost:3000/api/health` (zero-DB-wake) and `http://localhost:3000/api/ready` (`SELECT 1` database connectivity probe).

---

## Documentation Index
- **OS 2027 Architecture & Audit:** [`docs/BASELINE_AUDIT.md`](docs/BASELINE_AUDIT.md) · [`docs/ROUTE_INVENTORY.md`](docs/ROUTE_INVENTORY.md) · [`docs/COMPETITOR_MATRIX.md`](docs/COMPETITOR_MATRIX.md) · [`docs/LEGACY_MIGRATION_MAP.md`](docs/LEGACY_MIGRATION_MAP.md) · [`docs/NEON_DEPLOYMENT.md`](docs/NEON_DEPLOYMENT.md) · [`docs/MODULE_STATUS.md`](docs/MODULE_STATUS.md) · [`docs/TEST_EVIDENCE.md`](docs/TEST_EVIDENCE.md) · [`docs/EXECUTION_STATE.md`](docs/EXECUTION_STATE.md)
- **Audit & Readiness:** [`docs/COMPLETE_BUGS_GAPS_AND_FIX_GUIDE.md`](docs/COMPLETE_BUGS_GAPS_AND_FIX_GUIDE.md) · [`docs/PROJECT_AUDIT.md`](docs/PROJECT_AUDIT.md) · [`docs/LAUNCH_READINESS.md`](docs/LAUNCH_READINESS.md) · [`docs/RESEARCH_IMPLEMENTATION_MATRIX.md`](docs/RESEARCH_IMPLEMENTATION_MATRIX.md)
- **Migrations (`001`–`004`):** [`docs/migrations/001_initial_schema.sql`](docs/migrations/001_initial_schema.sql) · [`002`](docs/migrations/002_remediation_tables.sql) · [`003`](docs/migrations/003_durable_ops_and_epics.sql) · [`004_erp_os_modules.sql`](docs/migrations/004_erp_os_modules.sql)


## Focus UI redesign

See [Focus redesign and verification](docs/FOCUS_REDESIGN_2026-12-11.md) for the new navigation, module-specific usability improvements, design system and current testing limitations.

## Studio redesign
See [Studio implementation and verification](docs/STUDIO_REDESIGN_2026-12-11.md) for the latest UI iteration and its verification limitations.
