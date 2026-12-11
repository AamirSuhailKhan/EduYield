# EduYield — Engineering Progress & Continuation Log

**Last Updated:** 2026-12-11  
**Current Milestone:** Cross-Platform Production Launcher, Commercial Pilot Templates & Full Launch Verification

---

## Completed This Session
1. **Audit & Stabilization (`EY-001`..`EY-003`):** Audited full repo & playbook, fixed TS7 `check-syntax.cjs`, added `React.lazy` code splitting, hardened Express security headers/PII screening, expanded Admissions/Fee Desk P0 workflows, and created full documentation suite (`docs/*`).
2. **Multi-Tenant RBAC & Durable Server Persistence (`EY-005` Phase 1–2):** Implemented 13-role permission matrix (`src/utils/rbac.ts`), `TenantDataStore` (`src/utils/tenantEngine.ts`), and atomic persistence (`JsonFileTenantPersistence`, `.data/eduyield-tenants.json`).
3. **Full Lifecycle Backend, Unified Client Hydration, Comms Policy & PostgreSQL DDL (`EY-005`..`EY-012` Foundations):** Added role-scoped `/workspace` hydration, lead Kanban/bulk-assign, refunds, workflow automation engine (`src/utils/workflowEngine.ts`), fail-closed outbound comms gate (`src/utils/commsEngine.ts`), Parent Portal requests/receipts, support tickets, commercial plan tracking, public anti-spam demo intake, MFA-verified Super Admin routes, populated `firestore.indexes.json`, and `docs/migrations/001_initial_schema.sql`.
4. **Installment Engine, Impact Attribution, Unified Student Lifecycle & Automated CI Restore Drill:**
   - Added integer-paise installment schedule & chronological allocation (`src/utils/installmentEngine.ts`) surfaced inside `FeeDeskView.tsx`.
   - Added baseline-aware Monthly Impact & Attribution Engine (`src/utils/impactEngine.ts`) surfaced in `OverviewView.tsx` (gateway vs. manual collections, SLA recovery breakdown, explicit attribution limits).
   - Added unified phone-linked cross-desk lifecycle resolution (`src/utils/lifecycleEngine.ts`) surfaced inside `TimelineDrawer.tsx`, plus live MFA-gated Super Admin & commercial plan tier controls in `GovernanceView.tsx`.
   - Added `scripts/verify-backup-and-migration.mjs` (persistence round-trip restore, SQL migration integrity, secret scan) and integrated it into `.github/workflows/verify.yml`.
   - Verified **41/41 tests** passing (`npm test`), `tsc --noEmit && eslint firestore.rules`, `vite build`, `node scripts/check-syntax.cjs` across 42 TS/TSX files, and `verify-backup-and-migration.mjs`.
5. **Guardian DPDP Preferences, Persisted Installments, Full Archive Portability & Public SEO:**
   - Added `GET/PUT /api/tenants/:instituteId/parent/preferences` (enforcing linked student boundaries) and `communication preferences` controls in `ParentPortalView.tsx`.
   - Added persisted installment schedule endpoints (`GET/POST /api/tenants/:instituteId/fee-accounts/:accountId/installments`) wired to `FeeDeskView.tsx` & `ParentPortalView.tsx`.
   - Added Owner-only portable archive export (`GET /api/tenants/:instituteId/export-archive` gated on `tenant:export`), `public/robots.txt`, `public/sitemap.xml`, JSON-LD metadata in `index.html`, an illustrative ROI estimator in `LandingPage.tsx`, and graceful `SIGINT`/`SIGTERM` shutdown in `server.ts`.
6. **Payment Intent State Machine, Course Catalog, Retention Sweep & Container Packaging:**
   - Added `PaymentIntentRecord` (`initiated` -> `pending`/`failed`/`refunded`/`reconciled`) tied into `POST /api/webhooks/razorpay` (`notes.intentId`), tenant `CourseCatalogEntry` endpoints (`GET/POST /courses`), and DPDP non-enrolled retention sweep (`POST /privacy/retention-sweep`), surfaced cleanly in `FeeDeskView.tsx` & `GovernanceView.tsx` (with audit-log search filtering).
   - Added multi-stage non-root `Dockerfile` and `.dockerignore` with `/api/health` container health check; verified **42/42 tests** passing (`npm test`), `vite build`, `check-syntax.cjs`, and `verify-backup-and-migration.mjs`.
7. **PostgreSQL Persistence Adapter, Verified SHA-256 Backups, Interactive CSV Import/Rollback & Filtered Revenue Analytics:**
   - Added `PostgresTenantPersistence` (structural `SqlQueryExecutor` supporting `001_initial_schema.sql` initialization + SHA-256-verified JSONB snapshots without adding heavy driver deps to `bun.lock`) and `JsonFileTenantPersistence.createBackupSnapshot()` / `listBackupSnapshots()` / `restoreFromBackupFile()` in `src/utils/tenantPersistence.ts`.
   - Exposed MFA-gated `GET/POST /api/admin/backups` endpoints in `src/server/app.ts` and surfaced verified backup controls inside `GovernanceView.tsx`.
   - Added `remapCsvColumns` (`src/utils/revenueLogic.ts`) and upgraded `AuditImportView.tsx` + `App.tsx` with local `.csv` file upload, interactive ERP column mapping, real server `importCsvBatch` job creation, import history & safe batch rollback, and `/api/health` status.
   - Added Lead Window / Source / Course filters, Counsellor & Operator Performance table, Branch/Session context tags, and exact metric denominator definitions in `OverviewView.tsx`; verified **45/45 tests** passing (`npm test`), `vite build`, `check-syntax.cjs`, and `verify-backup-and-migration.mjs`.
8. **Workflow Pause/Resume History, Shared Receipt Vouchers/CSV Export & Admissions Filters:**
   - Added `GET /api/tenants/:instituteId/workflows/executions` (`listWorkflowExecutions`) and inline Pause/Resume rule toggles + execution history loading inside `PlaybooksAiView.tsx`.
   - Extracted shared `formatReceiptText` & formula-safe `buildReceiptsCsv` in `src/utils/revenueLogic.ts`, wiring per-receipt `Voucher` downloads + `Export Receipts CSV` into `FeeDeskView.tsx` and reusing `formatReceiptText` in `ParentPortalView.tsx`.
   - Added interactive `>5m SLA Breached` filter and clickable source filter pills in `AdmissionsDeskView.tsx`, expanded CI SHA-256 backup/restore drills in `scripts/verify-backup-and-migration.mjs`, and verified **46/46 tests** passing (`npm test`), `vite build`, `check-syntax.cjs`, `verify-backup-and-migration.mjs`, and `npm audit --omit=dev`.
9. **Academic Sessions, Paginated API Lists & Portability-Preserving Institute Suspension:**
   - Added `addAcademicSession`, `getInstituteStatus`, and `setInstituteStatus` (`active` | `suspended` | `offboarding` persisted in `TenantStoreSnapshot`), plus bounded `paginateQuery` on `/leads`, `/fee-accounts`, and `/audit-logs`.
   - Exposed `GET/POST /api/tenants/:instituteId/sessions` and MFA-gated `PATCH /api/admin/institutes/:instituteId/status`, blocking operational mutations on suspended institutes while keeping data/archive reads accessible (`§35`); wired UI controls into `GovernanceView.tsx` and verified **47/47 tests** passing (`npm test`), `vite build`, `check-syntax.cjs`, `verify-backup-and-migration.mjs`, and `npm audit --omit=dev`.
10. **Manual Callback Scheduling, Suspension Notice & Code-Split Vendor Bundle Optimization:**
    - Added `createManualTask` (`src/utils/tenantEngine.ts`), `POST /api/tenants/:instituteId/tasks` (`src/server/app.ts`), and inline **Schedule Callback / Follow-Up Task** controls in `TaskQueueView.tsx` + `App.tsx`.
    - Surfaced non-active tenant lifecycle warnings (`suspended` / `offboarding`) in `App.tsx`, extracted lightweight `Brand.tsx`, lazy-loaded `LandingPage` & `TimelineDrawer`, and added Rolldown `codeSplitting` groups (`vendor-firebase`, `vendor-charts`, `vendor-react`) in `vite.config.ts` to shrink the main entry chunk from `928.51 kB` to `97.47 kB`.
11. **Shared HTTP Rate Limiters, Member Role Updates & Auditor CSV Export:**
    - Extracted shared `createRateLimiter` in `src/server/app.ts` covering `/api/public/demo-request`, `/api/invites/accept` (`10 req / 15 min` returning `429` + `Retry-After`), `/api/tenants/*` writes, and `/api/ai/*`.
    - Added `updateMembership` (`PATCH /api/tenants/:instituteId/members/:userId`) with privilege-escalation checks plus in-place role selectors & formula-safe `Export Audit CSV` in `GovernanceView.tsx`; verified **48/48 tests** passing (`npm test`).
12. **Multi-Branch Data Scoping, Branch Filters, Public Deep Links & Concurrency Guards:**
    - Added optional `branchId` fields on `LeadRecord` and `FeeAccountRecord`, enforced membership branch isolation across `/workspace`, `GET/POST /leads`, and `GET/POST /fee-accounts`, and wired a **Branch** filter into `OverviewView.tsx`.
    - Added public URL deep-linking (`/privacy`, `/terms`, `/trust`, `/security`, `/demo`) in `LandingPage.tsx` + `public/sitemap.xml`, plus HTTP tests verifying multi-branch boundaries and concurrent duplicate-reference payment protection (`49/49` passing tests).
13. **End-to-End Branch Assignment & Filtering in Admissions/Fee Desks:**
    - Wired `workspaceBranches` into `AdmissionsDeskView.tsx` and `FeeDeskView.tsx` (with Add Lead / Add Fee Account branch dropdowns, branch filter selectors, and automatic `branchId` preservation across `handleConvertLeadToFee`).
14. **Real Production Server Process Smoke Verification (`scripts/smoke-production-server.mjs`):**
    - Added automated subprocess verification launching `server.ts` under `NODE_ENV=production` against `dist/` on an isolated ephemeral port and `EDUYIELD_DATA_FILE`, validating `/api/health`, strict CSP/security headers, `/workspace`/`/privacy`/`/terms`/`/security` SPA fallback routes, `sitemap.xml`/`robots.txt`, JSON `401`/`404` envelopes, and persisted demo intake cleanup; integrated into `.github/workflows/verify.yml` and documentation.
15. **Cross-Platform Production Start & Commercial Pilot Templates (`scripts/start-production.mjs`, `docs/PILOT_TEMPLATES.md`):**
    - Replaced POSIX-only `NODE_ENV=production tsx server.ts` in `package.json` with zero-dependency `scripts/start-production.mjs` (`shell: false`, `dist/index.html` preflight, signal forwarding) and added unified `npm run verify:prod` without changing `bun.lock` dependencies.
    - Authored evidence-bound Directive §31/§33 pilot templates (`Discovery Call Questionnaire`, `30-Day Pilot Proposal`, `Monthly Performance & Attribution Report`, `Feedback Interview`, and post-pilot `Case Study Template`) in `docs/PILOT_TEMPLATES.md`.
16. **Monthly Impact Markdown Export, Pricing Pilot Booking & Ticket Triage UX (`src/utils/impactEngine.ts`, `src/components/OverviewView.tsx`, `src/components/LandingPage.tsx`, `src/components/GovernanceView.tsx`):**
    - Added `formatMonthlyImpactReportMarkdown` in `impactEngine.ts` (unit-tested in `engines.test.ts`), an `.md` Monthly Impact Report download button + enriched active-filter CSV export in `OverviewView.tsx`, direct pilot proposal modal booking from Pricing cards (`/pricing` deep link + `sitemap.xml`), and inline `In Review` / custom resolution note support triage in `GovernanceView.tsx`.
17. **Real Headless Chrome End-to-End Verification (`scripts/e2e-browser-check.mjs`, `package.json`, `.github/workflows/verify.yml`):**
    - Added zero-dependency Chrome CDP browser E2E runner (`npm run test:browser`) verifying live `dist/` rendering, `ProductPreview` tab switches, `#pricing` Pilot Demo form persistence to `/api/public/demo-request`, and all 8 workspace modules across `1440px`, `390px`, and `320px` viewports (`0` console errors, `0` page exceptions, `0` horizontal overflow), wired into GitHub CI.
18. **Isolated Server-Persisted Shift Handover Workflow (`src/utils/tenantEngine.ts`, `src/server/app.ts`, `src/lib/tenantApiClient.ts`, `src/App.tsx`, `src/components/TaskQueueView.tsx`):**
    - Replaced ad-hoc student-entity shift handover attachment with dedicated `logShiftHandover` (`entityId: 'shift-handover'`), `POST /api/tenants/:instituteId/handovers` (`tasks:work`), strict parent/role workspace isolation, persisted **Recent Shift Handovers** log inside `TaskQueueView.tsx`, and HTTP integration tests (**50/50** tests).
19. **Fail-Closed Server Env Startup Guard & Audit Re-Assessment (`src/utils/serverSecurity.ts`, `server.ts`, `docs/PROJECT_AUDIT.md`):**
    - Added `validateServerEnvConfig` blocking invalid `PORT` or placeholder/missing secrets when `ENABLE_AI=true` or `ENABLE_PAYMENT_WEBHOOKS=true` (emitting clean capability-only structured startup JSON in `server.ts`), unit-tested (**51/51** passing tests), and appended evidence-based Post-Hardening rubric scores to `docs/PROJECT_AUDIT.md`.

## Exact Continuation Point for Next Sprint
1. **Wire Live PostgreSQL Pool / Firestore Admin SDK:** Pass a production `pg.Pool` (or `@google-cloud/firestore` / Cloud SQL Connector) instance into `PostgresTenantPersistence` in staging/production (`asia-south1`).
2. **Run `EY-004`:** Execute `firebase emulators:exec --only auth,firestore --project demo-eduyield "node scripts/emulator-smoke.mjs"` in CI or on a machine with `firebase-tools` installed, plus Playwright headless browser E2E tests.
3. **Execute `EY-006` & `EY-007`:** Provision staging environment (`asia-south1`), configure automated backups + restore drill, connect approved WhatsApp BSP / DLT SMS / Razorpay sandbox credentials behind feature flags, and obtain qualified legal review of MSA/DPA/DPDP before onboarding real student data.
