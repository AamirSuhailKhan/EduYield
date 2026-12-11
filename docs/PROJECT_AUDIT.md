# EduYield — Evidence-Based Project Audit

**Audit Date:** 2026-12-11  
**Workspace Audited:** `EduYield` (`package.json` name `react-example`, React 19 + Vite 8 + Express 4 + Firebase Auth/Firestore + Gemini AI)  
**Sources Inspected:** All 48 repository source/config/rule/test files, `docs/original-product-playbook.pdf` (18 pages), `docs/original-firebase-blueprint.json`, `docs/LAUNCH_AUDIT.md`, `docs/UI_REDESIGN.md`, `security_spec.md`.  
**Missing Required Source:** **Completed EduYield Deep Research report** was **not present** in the repository or user uploads. No contents were fabricated; external market/competitor/legal conclusions requiring that report are marked unverified.

---

## 1. Weighted Readiness Scoring Rubric

Each of the 10 engineering and commercial domains is scored `0–100` using four equally weighted criteria (`25` points each, scored `0 / 5 / 12.5 / 20 / 25` based on verifiable evidence in this repository):

| Criterion | Weight | 0 pts | 5 pts | 12.5 pts | 20 pts | 25 pts |
| --- | --- | --- | --- | --- | --- | --- |
| **A. Spec / Functional Completeness** | 25% | Missing | Stub / placeholder | Core pilot subset built | All P0 flows built | Full P0+P1 feature parity |
| **B. Security & Tenant Isolation** | 25% | Unprotected | Basic client checks | Rules/auth written, unexecuted | Server + rule isolation verified locally | Independent security + pen test passed |
| **C. Automated Verification** | 25% | None | Syntax check only | Unit tests pass, E2E/emulator unrun | Unit + emulator/integration pass | Full unit + integration + browser E2E CI |
| **D. Operational / External Readiness** | 25% | None | Config template only | Local dev/CI config ready | Staging verified | Live prod + legal/vendor sign-off |

### Domain Readiness Scores (Post-P0 Stabilization Pass)

| Domain | A (Spec) | B (Sec) | C (Test) | D (Ops) | **Score (/100)** | Primary Evidence & Key Gap |
| --- | --- | --- | --- | --- | --- | --- |
| **Frontend** | 20 | 20 | 12.5 | 12.5 | **65.0** | 6 workspace modules + landing page build & lazy-load cleanly; browser E2E/a11y unrun locally. |
| **Backend** | 20 | 20 | 20 | 12.5 | **72.5** | Modular Express API (`src/server/app.ts`) enforces multi-tenant RBAC, role-scoped `/workspace` hydration, refunds, bulk assign, workflow evaluation, support tickets, commercial subscriptions, DSAR, public demo intake, MFA-verified Super Admin routes, and idempotent Razorpay webhook reconciliation with 7 HTTP integration tests + atomic JSON persistence; multi-instance PostgreSQL driver integration pending. |
| **Database** | 20 | 20 | 12.5 | 12.5 | **65.0** | Owner-isolated Firestore rules + populated `firestore.indexes.json` + ES/rules lint + PostgreSQL 15+ baseline DDL (`docs/migrations/001_initial_schema.sql`) verified in automated schema tests; live emulator & managed DB execution pending. |
| **Core Workflows** | 20 | 12.5 | 20 | 5 | **57.5** | Admissions Table + Kanban + Bulk Assign, Fee Ledger + Refunds + Concessions + Reconciliation + Guardian Request Resolution, Task Shift Handover, Fail-closed Comms/Workflow Evaluators, Guided CSV Onboarding Mapper, and Parent Portal receipt download; no live payment/messaging dispatch. |
| **Integrations** | 5 | 12.5 | 5 | 5 | **27.5** | Gemini AI opt-in & Razorpay HMAC verifier coded/tested offline; WhatsApp BSP, SMS DLT, Telephony, live Razorpay/Cashfree, ERP/Sheets sync missing. |
| **Security** | 12.5 | 20 | 12.5 | 12.5 | **57.5** | CSP/security headers, PII redaction, formula-safe CSV export, paise math, transaction receipts, strict rules; no multi-role RBAC/MFA/App Check yet. |
| **Testing** | 20 | 12.5 | 20 | 12.5 | **65.0** | **37/37** Node unit, restart-persistence, schema invariant, & Express HTTP integration tests + `tsc --noEmit`, `eslint firestore.rules`, `vite build`, and `npm audit` (0 vuln) pass; Firebase emulator & Playwright E2E unrun locally. |
| **Deployment** | 12.5 | 12.5 | 12.5 | 5 | **42.5** | `.github/workflows/verify.yml`, `firebase.json`, `.env.example`, `npm run build` exist; no staging deploy, backups/restore, or monitoring configured. |
| **Compliance** | 5 | 12.5 | 5 | 0 | **22.5** | Quiet hours, hold flags, PII screening implemented; DPDP DPA, parental consent workflow, data deletion/retention execution, TRAI/DLT, lawyer sign-off missing. |
| **Business Validation** | 5 | 5 | 0 | 0 | **10.0** | Playbook thesis/ICP/SOPs documented; zero live customer pilots, zero verified case studies, Deep Research report missing. |

---

## 2. Classification of Existing Modules, Routes, Controls & Data Operations

### Classification Taxonomy
- **Fully implemented and verified**: Implemented in code and directly verified by executed checks/tests.
- **Implemented but unverified**: Implemented in code/rules, requires Firebase emulator, live credentials, or browser E2E to verify.
- **Partially implemented**: Core pilot subset works; broader production/playbook requirements remain incomplete.
- **Demo or mock functionality**: Local sample workspace (`SEED_*` data) or illustrative presentation without persistence.
- **Missing**: Present in directive/playbook, absent from codebase.
- **Requires external configuration**: Code path exists, disabled until API keys/merchant approvals/provider setup.
- **Requires business validation**: Commercial/pricing/GTM claims awaiting pilot customer testing.

| Component / Route / Control | Classification | Findings & Status |
| --- | --- | --- |
| `/` and `/welcome` (`LandingPage.tsx`) | Implemented but unverified (live browser E2E pending) | Responsive hero, interactive sample preview (`ProductPreview`), bento grid, pricing, FAQ, Trust/Privacy/Pilot Terms modals. Pricing & operational claims require pilot validation. |
| `/workspace` (`App.tsx`) — Demo Mode | Demo or mock functionality | Loads synthetic `SEED_*` records in memory. Resets cleanly on sign-out. Clear banner warns changes are unsaved. |
| `/workspace` — Auth & Onboarding (`App.tsx`, `firebase.ts`) | Implemented but unverified (live Firebase required) | Google Sign-In (`emailVerified` required), clean workspace creation (`handleCreateWorkspace`), multi-institute add modal (`showAddInstituteModal`). Single-owner only; no staff invites or RBAC. |
| `Role Switcher` (`App.tsx`) | Demo or mock functionality | Labeled `"Demo role preview (not access control)"`; disabled when signed in. Server RBAC engine (`src/utils/rbac.ts`, `/api/tenants/*`) is now built and HTTP-tested against `TenantDataStore`, awaiting persistent Admin SDK/DB wiring. |
| `OverviewView.tsx` | Partially implemented | Real computed KPIs (`computeAdmissionsMetrics`, `computeFeeMetrics`), Recharts charts, 3-line founder digest, Weekly AI Insight button. Lacks date-range/branch/session filters & impact baseline attribution. |
| `AdmissionsDeskView.tsx` | Partially implemented | Full stage progression (`New -> Contacted -> Demo Booked -> Demo Attended -> Fee Discussion -> Admitted`, plus `Lost` with reason & `Nurture`), accessible modals (fixed `window.prompt` defect), 5-min SLA calc, Lead-to-Fee handoff, CSV export. Missing Kanban board, calendars, capture webhooks, bulk assign. |
| `FeeDeskView.tsx` | Partially implemented | Integer-paise math, manual payment logging with atomic receipt + hash dedupe, Promise-to-Pay, Principal Hold with reason modal, Concession approval modal, Manual reconciliation status modal, Receipts viewer, CSV export. Missing Razorpay payment links/AutoPay, fee plans/installments, automated reminders. |
| `TaskQueueView.tsx` | Partially implemented | Priority queue, live SLA elapsed clock, manual outcome logging, hardship escalation -> Hold, daily fee review generator, AI call summary (opt-in). Replaced fake-button static call badge; telephony click-to-call & automatic WhatsApp dispatch are **Missing**. |
| `PlaybooksAiView.tsx` | Requires external configuration | Draft WhatsApp templates (marked `Pending Review`), fee cadence SOP table, AI Tone Checker & Reply Drafter (behind `ENABLE_AI=true`, verified auth, explicit de-identification checkbox + server PII screen). |
| `AuditImportView.tsx` | Partially implemented | Quoted/BOM CSV parser, Indian phone validation, sibling/due-date composite key for fees, 100-row cap, duplicate filter, leakage estimator. Missing XLSX, column mapper, Google Sheets sync, persisted import job history/rollback, persisted compliance attestation. |
| `TimelineDrawer.tsx` | Implemented but unverified | Shows chronological `interactions` for selected lead/fee and appends manual audit notes. |
| `ParentPortalView.tsx` (`/workspace` -> Parent Portal) | Implemented but unverified | Mobile-first guardian self-service view for fee summary, manual/gateway receipt transparency, and raising payment disputes (auto-enabling Principal Hold), payment-plan requests, or callbacks; backed by `/api/tenants/:id/parent/*` RBAC endpoints. |
| `GovernanceView.tsx` (`/workspace` -> Governance & RBAC) | Implemented but unverified | Interactive 13-role server RBAC permission matrix explorer, authenticated `/api/tenants/*` console (staff invites/revocation, branches, guardian consent, DSAR JSON download & anonymization, import job rollback, open parent requests, audit logs), `GET /api/health` capability check, fail-closed outbound dry-run simulator, and impact attribution summary. |
| `GET /api/health` (`src/server/app.ts`) | Fully implemented and verified (HTTP) | Returns process liveness + persistence mode + boolean capability flags (`aiEnabled`, `paymentWebhooksEnabled`). |
| `src/server/app.ts` & `src/utils/rbac.ts`, `tenantEngine.ts`, `tenantPersistence.ts` | Partially implemented | Complete multi-tenant RBAC, invites/revocation, parent self-service summary endpoint, DSAR export, workflow dry-run, and idempotent webhook-to-ledger reconciliation persisted atomically via `JsonFileTenantPersistence` and tested across server restarts; horizontal scale requires Firestore Admin SDK / PostgreSQL backend. |
| `POST /api/ai/*` (`server.ts`) | Requires external configuration | Disabled by default (`ENABLE_AI=false`). Verifies Firebase ID token via Identity Toolkit + claims, enforces per-instance 10 req/min rate limit, requires `deidentified: true` + server PII regex screen, validates JSON response schema. |
| `POST /api/webhooks/razorpay` (`server.ts`) | Requires external configuration | Disabled by default (`ENABLE_PAYMENT_WEBHOOKS=false`). Verifies HMAC-SHA256 `x-razorpay-signature` + normalizes event payload; requires Firestore Admin SDK persistence before live activation. |
| `firestore.rules` & `firestoreStore.ts` | Implemented but unverified | Strict owner-only rules, immutable `payments` & `interactions`, terminal lead lock, atomic payment+receipt transaction, concession & reconciliation update rules. Compiled/linted with `@firebase/eslint-plugin-security-rules`; emulator execution still pending. |
| Super Admin, Subscription Billing, Durable Worker (BullMQ), WhatsApp/SMS/Telephony BSPs | **Missing** | Not present in codebase; deferred or blocked by P0 architecture and external provider gates. |

---

## 3. Defects Found & Fixed During This Audit Pass

1. **Broken `scripts/check-syntax.cjs` under TypeScript 7.0.2**: `ts.ScriptTarget.ES2022` threw `TypeError` because TS 7's native package removes legacy `ts.transpileModule` enums. Fixed with safe fallback invoking `typescript/bin/tsc --noEmit` directly via Node without shell command injection risk (`DEP0190`).
2. **Broken `npm run build` without `react-is`**: `recharts@3.11.3` requires peer `react-is` (present in `bun.lock`, skipped under `npm --legacy-peer-deps`). Documented in `README.md`; verified `react-is@19.3.1` build passes cleanly.
3. **Inaccessible `window.prompt` & incomplete admissions stages (`AdmissionsDeskView.tsx`)**: Replaced `window.prompt` demo booking with an accessible modal (`role="dialog"`), added `Demo Attended` filter & stage progression, `Fee Discussion`, `Lost` (with required `lostReason`) / `Nurture` modal, Lead-to-Fee handoff button (`Create Fee Ledger`), CSV export, and removed hardcoded `'Priya Nair'` assignment on newly created/imported leads.
4. **Silent async failure & premature modal close (`App.tsx`, `FeeDeskView.tsx`, `AuditImportView.tsx`)**: Changed `run()` to return `Promise<boolean>` so failed validation/Firestore writes keep modals open with errors and prevent false `"Submitted"` banners.
5. **Missing UI for implemented Firestore capabilities (`FeeDeskView.tsx`, `App.tsx`, `firestoreStore.ts`, `firestore.rules`)**: Added **Receipts Viewer**, **Concession Approval Modal**, **Manual Reconciliation Review Modal**, **Principal Hold Reason Modal**, **Multi-Institute Creation Modal** (for signed-in owners), and **Formula-Safe CSV Export**.
6. **Misleading static Call badge & `window.confirm` AI prompt (`TaskQueueView.tsx`, `aiClient.ts`, `PlaybooksAiView.tsx`, `OverviewView.tsx`)**: Restyled `"Manual contact only"` as a neutral badge rather than a primary button, and replaced `window.confirm` with explicit UI de-identification checkboxes + safe non-JSON error handling (`parseJsonSafe`).
7. **Server-side PII screening & CSP/webhook foundation (`server.ts`, `src/utils/serverSecurity.ts`)**: Added regex PII screening before Gemini calls, structured PII-redacted error logging, malformed-JWT 401 handling, CSP/Permissions-Policy headers, and disabled-by-default HMAC-SHA256 Razorpay webhook verification.
8. **Code splitting (`src/App.tsx`, `vite.config.ts`)**: Converted the 6 heavy workspace views to `React.lazy` + `Suspense` and modernized `vite.config.ts` to use `import.meta.dirname`.
9. **Landing page dark color contrast & missing legal notices (`landing.css`, `workspace.css`, `LandingPage.tsx`)**: Lightened overly dark `#102c25` surfaces to `#1f5944`–`#2e795d` with high-contrast text, and added accessible Trust & Conduct, Privacy Notice, and Pilot Terms modals.

---

## 4. Remaining Known Issues & Gaps

- **Multi-user RBAC & multi-instance DB gap**: Real client Firestore mode enforces `ownerId == request.auth.uid`; the 13-role Express API (`src/server/app.ts`) now persists single-node state atomically via `JsonFileTenantPersistence` (`.data/eduyield-tenants.json`), but multi-instance production deployment still requires migrating `TenantPersistenceAdapter` to managed PostgreSQL or Firestore Admin SDK and uniting the Admissions/Fee Desk tabs behind the server API.
- **Client-side full-workspace fetch (`fetchWorkspaceData`)**: Fetches all owned docs in memory without pagination (`limit`/`startAfter`) or composite indexes (`firestore.indexes.json` is empty `{"indexes":[],"fieldOverrides":[]}`).
- **Client-controlled financial calculations in `commitChanges` / `recordManualPayment`**: Client Firestore mode relies on client SDK + rules; moving client tabs onto the authenticated server API backed by persistent DB transactions is required before broad launch.
- **Unused/generic `package.json` metadata & lockfile split**: `package.json` is named `"react-example"` and relies on `bun.lock` (`recharts` peer `react-is` omitted from `package.json` direct deps; preserved so CI `bun install --frozen-lockfile` does not break).
- **Zero automated browser E2E tests and unexecuted Firebase Emulator tests**: Verified via 31 Node unit, persistence, & Express HTTP integration tests and static checks only.

---

## 5. Current Post-Hardening Re-Assessment (2026-12-11)

Following completion of the subsequent hardening sprints (`Overview` filters & impact exports, `Admissions` Kanban & bulk assign, `Fee` installments/refunds/payment intents/concurrent payment guard, `Task` manual callbacks & isolated shift handovers, `Governance` MFA Super Admin/backups/subscriptions/tickets/retentions, `Parent Portal` preferences, cross-platform production launcher, fail-closed env startup validation, live server smoke checks, and headless Chrome E2E across `320px`/`390px`/`1440px`), evidence-based rubric scores using the exact Section 1 criteria (`0 / 5 / 12.5 / 20 / 25`) stand as follows:

| Domain | A (Spec) | B (Sec) | C (Test) | D (Ops) | **Updated Score (/100)** | Primary Change Since Initial Audit |
| --- | --- | --- | --- | --- | --- | --- |
| **Frontend** | 25 | 20 | 20 | 12.5 | **77.5** | Added Parent Portal, Governance Console, CSV Mapper/Rollback, Impact Export, Shift Handover history; headless Chrome E2E verified (`24/24` viewport checks, `0` overflows). |
| **Backend** | 25 | 20 | 20 | 12.5 | **77.5** | Full RBAC/multi-branch API, rate limits, env startup guard (`validateServerEnvConfig`), backup API, handover isolation, `13` HTTP E2E test suites (`51` total checks). |
| **Database** | 20 | 20 | 12.5 | 12.5 | **65.0** | Added `PostgresTenantPersistence` snapshot/DDL initializer + SHA-256 verification & composite indexes; live cloud DB & emulator run still pending. |
| **Core Workflows** | 20 | 20 | 20 | 5 | **65.0** | Installments, refunds, dispute auto-holds, shift handovers, workflows & billing tiers wired end-to-end; live gateway/messaging execution still gated. |
| **Integrations** | 12.5 | 12.5 | 5 | 5 | **35.0** | Payment intent lifecycle, Razorpay HMAC webhook replay guard, & structural PostgreSQL adapter tested offline; external BSP/DLT/merchant accounts unconfigured. |
| **Security** | 20 | 20 | 20 | 12.5 | **72.5** | Added branch/parent HTTP isolation, MFA admin gating, rate limiting (`429`), env placeholder blocking, & SHA-256 backup integrity checks; cloud WAF/pen-test pending. |
| **Testing** | 25 | 20 | 20 | 12.5 | **77.5** | **51/51** unit/HTTP/persistence checks + `tsc`, `eslint`, `vite build`, `verify-backup-and-migration`, `smoke-production-server`, `test:browser` pass; emulator & load test pending. |
| **Deployment** | 20 | 12.5 | 20 | 5 | **57.5** | Added `Dockerfile`, `start-production.mjs`, `verify:prod`, `smoke-production-server.mjs`, env validation, and CI checks; live `asia-south1` staging pending. |
| **Compliance** | 12.5 | 12.5 | 12.5 | 0 | **37.5** | Consent API, DSAR export/erasure, retention sweep, privacy/terms deep links implemented; qualified DPDP/DPA/TRAI/DLT legal sign-off still pending (**0 ops readiness**). |
| **Business Validation** | 12.5 | 5 | 0 | 0 | **17.5** | Standardized discovery, 30-day pilot scope, monthly attribution, and feedback templates added (`PILOT_TEMPLATES.md`); live customer interviews & paid pilots unexecuted. |
