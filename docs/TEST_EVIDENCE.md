# EduYield OS 2027 — Verified Test & Browser Evidence Report

**Date Executed:** 2026-12-12  
**Branch:** `pre-work`  
**Environment:** Windows 11, Node.js, headless Google Chrome CDP, embedded PGlite PostgreSQL 16 WASM, Firebase Auth Emulator (`firebase-tools@13.35.1`).

---

## 1. Automated Verification Results (Run After Final Code Edit)

| Check / Gate | Command Executed | Outcome & Exact Scope Observed | Failures / Skipped |
| --- | --- | --- | --- |
| TypeScript & Security Rules Lint | `npm run lint` (`tsc --noEmit && eslint firestore.rules`) | **PASS** (exit 0) | `0` errors |
| Full Node Unit, HTTP, Security & PGlite Suite | `npm test` (`node --experimental-strip-types --test src/utils/*.test.ts`) | **PASS** — **`109 / 109` tests passed** (includes `launchReadyModules.test.ts` + `erpModules.test.ts` covering `/api/public/enquire/:id`, `/api/ready`, `001`–`005` RLS) | `0` failed, `0` skipped |
| Production Bundle & Chunk Budget | `npm run build` (`vite build && node scripts/check-bundle-size.mjs`) | **PASS** — `36` chunks checked; largest `vendor-react` (`218.21 kB`); `legacyFirestoreFallback: false` (`1.74s`) | `0` chunk warnings |
| Production Verification & Migrations | `npm run verify:prod` | **PASS** — `84` TS/TSX files checked, backup/restore SHA-256 verified, migrations `001`–`005` validated across `85` scanned files, prod HTTP smoke passed | `0` failures |
| 10k-Record Backup & 1k-Req HTTP Load Benchmark | `npm run benchmark` | **PASS** — `10,000` seeded records (`8,132,027` bytes snapshot, `133ms` backup, `219ms` restore), **`1,000` HTTP requests at `50` concurrency** (`1942ms`, `p50: 66.16ms`, `p95: 187.74ms`) | `0` failures |
| Pre-Demo Readiness HTTP Probe | `node scripts/pre-demo-check.mjs` | **PASS** — **`17 / 17` checks passed** (health, security headers, `10` public routes, `404`, `robots.txt`, `sitemap.xml`, auth `401`, demo intake `201`) | `0` failures |
| Live Headless Chrome E2E & Responsive Grid | `$env:EDUYIELD_REQUIRE_BROWSER='true'; npm run test:browser` | **PASS** — `13` landing viewports, **`48` workspace tab/viewport checks** (`12` tabs × `320, 390, 768, 1440`px), interactive product tour steps, and `8/8` workflow groups (including `/enquire/:id` public admission form, session switcher, bulk promote modal, calendar holiday notice, Trial Balance `Dr=Cr`, Payroll lock, Teacher isolation) | `0` overflows, `0` console errors, `0` page exceptions |
| Firebase Auth Emulator + PGlite Fullstack Chrome | `npx --yes firebase-tools@13.35.1 emulators:exec --only auth --project demo-eduyield "npx tsx scripts/e2e-fullstack-postgres-chrome.ts"` | **PASS** (exit 0) — verified real Auth Emulator token, `/api/ready` (`200`), `/enquire/:id` -> Postgres lead persistence (`leads: 2`), Fee Concession + Refund modals, Academics Exam Draft -> Marks Entry -> Publish -> Family Portal Report Card view, Two-User `?invite=` Teacher Onboarding + RBAC isolation (hidden Admissions/Fees/Finance/Payroll UI + HTTP `403` on `/payroll`), hard browser reload survival, and SQL row counts across `001`–`005` (`snapshots` v24, `tenants`, `branches`, `leads`, `fee_accounts`, `payment_transactions`, `audit_logs: 24`, `eduyield_job_queue`, `rate_limit_counters: 3`, `erp_classes_batches`, `erp_students`, `erp_attendance_sessions`, `erp_academic_events`, `erp_expenses`, `erp_payroll_profiles`, `erp_payroll_runs`, `erp_payroll_items`) | `0` console/page/HTTP errors |
| Live Visual Screenshot & Deep Flow Audit | `deep_chrome_audit.mjs` + `verify_tour_and_perms.mjs` + `e2e-fullstack-postgres-chrome.ts` (`07_fullstack_teacher_rbac.png`) | **PASS** — visually inspected PNGs for Landing Hero & Product Tour completed state, `/enquire/inst-apex-pune` desktop form, `Permissions` RBAC role matrix (`Teacher` vs `Finance Manager`), and Teacher `?invite=` workspace Operations view (`0` console/runtime/HTTP errors; verified desktop `overflow1440: -15` / mobile `overflow390: 0`) | `0` broken layouts |

---

## 2. Database & PostgreSQL Row-Level Security Verification
- Verified inside `src/utils/erpModules.test.ts` and `src/utils/launchReadyModules.test.ts` against real **PGlite (PostgreSQL 16 WASM)**:
  - Applied `001_initial_schema.sql` through `005_accounting_hr_calendar.sql` idempotently.
  - Executed `SET LOCAL ROLE eduyield_app_rls` (`NOSUPERUSER NOBYPASSRLS`) + `SELECT set_config('app.current_institute_id', ..., true)` via `withTenantTransaction`.
  - Proved **Tenant A sees only Tenant A rows**, empty session context returns **0 rows**, cross-tenant `INSERT` fails cleanly with PostgreSQL `row-level security policy` rejection, and `Teacher` / `Parent` accounts receive **HTTP 403** on `/payroll*` & `/accounting*` endpoints while receiving empty stripped arrays in `/workspace`.

---

## 3. Honest Verification Limits & Unrun External Dependencies
- **Live Cloud Neon Deployment:** Tested against PGlite PostgreSQL 16 WASM locally, NOT a remote Neon TCP host (no cloud `DATABASE_URL` secret exists locally). Run `npm run db:migrate` against `DIRECT_DATABASE_URL` on your Neon staging branch before pilot onboarding.
- **External Integrations (`LB-01`–`LB-07`):** Live Razorpay/Cashfree merchant webhooks, Meta WhatsApp BSP / TRAI DLT SMS dispatch, Gemini AI (`ENABLE_AI`), and B2B official tax invoice issuance remain disabled (`false`) pending external legal, KYC, CA, and DLT sign-off.
- **Live Firebase Staging MFA/Google Sign-In:** Verified locally with Firebase Auth Emulator; live project Google Sign-In popup & carrier SMS OTP require cloud domain configuration.
