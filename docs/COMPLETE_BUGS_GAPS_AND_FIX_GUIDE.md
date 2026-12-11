# EduYield — Complete Engineering Status, Confirmed Bugs, Gaps & Fix Guide

**Snapshot Baseline:** Git commit `f8a9d40` (`main` pushed to `github.com/AamirSuhailKhan/EduYield.git`) + verified repository files on **2026-12-11**.  
**Overall Verdict:** **Controlled Local/CI Technical Candidate Complete — NOT READY FOR PUBLIC PRODUCTION OR LIVE STUDENT PII.**  
Every defect, missing integration, verification blocker, doc discrepancy, and compliance gate below was verified directly from files, configs, and test executions in this repository.

---

## 1. Quick Verdict & Documentation Map

### What Already Works & Is Verified Today
- **Frontend (`React 19` + `Vite 8` + `Tailwind 4`):** Public landing page (`/`, `/welcome`, `/pricing`, `/demo`, `/privacy`, `/terms`, `/security`, `/trust`) plus lazy-loaded 8-module workspace (`Overview`, `Admissions Desk`, `Fee Desk`, `Task Queue`, `Playbooks & AI`, `Import & Audit`, `Parent Portal`, `Governance & RBAC`). Headless Chrome CDP (`scripts/e2e-browser-check.mjs`) verified landing rendering, interactive preview switching, `#pricing` pilot demo API submission, and zero console/overflow errors across `1440px`, `390px`, and `320px` widths (`24` workspace tab checks).
- **Backend RBAC & Domain Logic (`src/server/app.ts`, `src/utils/*`):** Modular Express server enforcing 13 roles (`src/utils/rbac.ts`), branch-scoped tenant isolation, parent linked-student boundaries, integer-paise arithmetic, installment splits, manual/webhook receipt immutability, concurrent payment guards, refunds, course/session catalogs, CSV import/remapping/rollback, fail-closed comms/workflow evaluators, DSAR export/anonymization, retention sweeps, SHA-256 JSON backups, isolated shift handovers, rate limiting, and startup env validation (`51/51` unit, HTTP, persistence, and DDL invariant tests passing).

### Complete Repository Documentation Index
- **Audit, Status & Readiness:** [`docs/PROJECT_AUDIT.md`](./PROJECT_AUDIT.md) · [`docs/LAUNCH_READINESS.md`](./LAUNCH_READINESS.md) · [`docs/RESEARCH_IMPLEMENTATION_MATRIX.md`](./RESEARCH_IMPLEMENTATION_MATRIX.md) · [`docs/PROGRESS.md`](./PROGRESS.md) · [`CHANGELOG.md`](../CHANGELOG.md)
- **Product, Schema & API:** [`docs/PRODUCT_REQUIREMENTS.md`](./PRODUCT_REQUIREMENTS.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) · [`docs/migrations/001_initial_schema.sql`](./migrations/001_initial_schema.sql) · [`docs/API_DOCUMENTATION.md`](./API_DOCUMENTATION.md) · [`docs/PERMISSION_MATRIX.md`](./PERMISSION_MATRIX.md)
- **Security, Finance & Privacy:** [`docs/SECURITY.md`](./SECURITY.md) · [`docs/PRIVACY_AND_COMPLIANCE.md`](./PRIVACY_AND_COMPLIANCE.md) · [`docs/PAYMENT_RECONCILIATION.md`](./PAYMENT_RECONCILIATION.md) · [`docs/INTEGRATIONS.md`](./INTEGRATIONS.md)
- **Operations & DevOps:** [`docs/TESTING.md`](./TESTING.md) · [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md) · [`docs/BACKUP_AND_RESTORE.md`](./BACKUP_AND_RESTORE.md) · [`docs/INCIDENT_RESPONSE.md`](./INCIDENT_RESPONSE.md) · [`docs/OPERATIONS_SOP.md`](./OPERATIONS_SOP.md) · [`docs/CUSTOMER_ONBOARDING.md`](./CUSTOMER_ONBOARDING.md)
- **Commercial & Pilot Templates:** [`docs/GO_TO_MARKET.md`](./GO_TO_MARKET.md) · [`docs/PILOT_TEMPLATES.md`](./PILOT_TEMPLATES.md) · [`docs/BUSINESS_MODEL.md`](./BUSINESS_MODEL.md) · [`docs/IMPLEMENTATION_ROADMAP.md`](./IMPLEMENTATION_ROADMAP.md)

---

## 2. Confirmed Bugs & Code-Level Technical Debt (Needs Fixing)

| # | Severity | Area & Exact Location | Confirmed Issue / Behavior | Required Fix |
| --- | --- | --- | --- | --- |
| **B1** | **P0 Bug** | Production CSP vs. Firebase Auth (`src/server/app.ts#L186-L189`, `src/lib/firebase.ts#L15-L18`) | Under `NODE_ENV=production`, Express sets `Content-Security-Policy` with `script-src 'self'` and **no `frame-src`** (so `frame-src` falls back to `default-src 'self'`). `signInWithPopup(auth, new GoogleAuthProvider())` loads a Firebase Auth handler iframe on `https://<project>.firebaseapp.com/__/auth/iframe` (and Google OAuth popup helpers), which strict CSP can block in live production. | Allow `frame-src https://*.firebaseapp.com https://accounts.google.com` (and any required Firebase/OAuth auth origins) or switch auth flow / host `/__/auth/*` on the same domain, and test real Google Sign-In under `NODE_ENV=production`. |
| **B2** | **P0 Scale / Arch** | Single-Node File Persistence vs. Live PostgreSQL (`server.ts#L17-L20`, `src/utils/tenantPersistence.ts#L197-L263`) | `server.ts` instantiates `JsonFileTenantPersistence` rewriting `.data/eduyield-tenants.json` cleanly for 1 node. `PostgresTenantPersistence` exists and is unit-tested, **but** is never wired into `server.ts` via `DATABASE_URL` / `pg.Pool`, and stores full JSONB state snapshots rather than row-level SQL writes inside `001_initial_schema.sql`. Multi-instance scaling would overwrite concurrent snapshots. | Wire `pg.Pool` into `server.ts` when `DATABASE_URL` is configured and migrate `TenantDataStore` mutations to row-level ACID SQL queries/locks on the normalized tables in `001_initial_schema.sql` before multi-pod deployment. |
| **B3** | **P0 Arch** | Legacy Dual Client-Firestore Fallback (`src/App.tsx#L365-L390`, `src/lib/firestoreStore.ts#L65-L83`) | When a signed-in user has zero server RBAC tenants yet, `App.tsx` falls back to direct browser Firestore queries (`fetchWorkspaceData`), fetching unpaginated collections (`leads`, `feeAccounts`, `tasks`, `interactions`) into React memory under owner-only client SDK rules. Multi-user staff & parent isolation cannot run on this legacy path. | Unify all authenticated writes and reads solely onto `/api/tenants/*` once managed backend persistence is connected, deprecating browser `firestoreStore` writes. |
| **B4** | **P1 Perf** | Frontend Bundle Warning (`vite.config.ts#L38-L62`) | `vite build` warns that `vendor-firestore` (`500.26 kB`, `151.11 kB` gzip) exceeds the 500 kB chunk threshold because `src/App.tsx` imports `firestoreStore.ts` statically even for Landing and Server-RBAC users. | Lazy-import `./lib/firestoreStore` via dynamic `import()` only if the legacy Firebase fallback is actually invoked, or remove client Firestore once unified on the server API. |
| **B5** | **P1 UX / Data** | Manual Lead Creation Duplicate Check (`src/utils/tenantEngine.ts#L791-L825`, `src/components/AdmissionsDeskView.tsx`) | CSV batch import deduplicates Indian 10-digit phones (`parseAndDedupeCsv`), whereas manual `POST /api/tenants/:instituteId/leads` (`TenantDataStore.addLead`) creates duplicate leads silently if two counsellors enter the same guardian phone. | Normalize 10-digit phone numbers in `addLead`, surface duplicate warnings or conflict responses (`409` or explicit merge/duplicate flag), and expose merge tooling in Admissions Desk. |
| **B6** | **P1 Scale** | Process-Local Rate Limiting (`src/server/app.ts` `createRateLimiter`) | Rate-limit counters for `/api/public/demo-request`, `/api/invites/accept`, `/api/tenants/*`, and `/api/ai/*` reside in a single Node process `Map`, resetting on reboot and untracked across horizontal replicas. | Move rate-limit buckets to Redis or PostgreSQL for multi-instance staging/production. |
| **B7** | **P1 Auth UX** | Single Google Sign-In Provider & Missing In-App MFA (`src/lib/firebase.ts#L15-L18`, `src/server/app.ts#L156-L160`) | Client login only exposes `signInWithGoogle`. Indian K-12 parents, accountants, and clerks often lack Google Accounts (expecting Mobile OTP or Email/Password), and server MFA gates (`sign_in_second_factor`) lack an in-app 2FA/TOTP enrollment flow. | Add Phone OTP / Email Auth providers for Parents/Staff plus an MFA enrollment UI in `App.tsx` / `GovernanceView.tsx` before enforcing mandatory admin MFA in production. |
| **B8** | **P2 Packaging** | Package Metadata & Lockfile Split (`package.json#L2-L3`, `bun.lock`) | `package.json` still uses `"name": "react-example"` (`"version": "0.0.0"`), and omits peer `react-is` required by `recharts` when installing via pure `npm` without `--legacy-peer-deps` (preserved only so CI `bun install --frozen-lockfile` stays green). | Rename package to `eduyield` during commercial cleanup and regenerate `bun.lock` (`bun add react-is`) alongside clean dependencies when running in a Bun environment. |
| **B9** | **P2 UX** | Import Editor & Local Checklist State (`src/components/AuditImportView.tsx#L250-L253, L548-L645`) | The onboarding checklist (`COMPLIANCE_ITEMS`) is session-local React state (not persisted on the tenant), failed CSV rows require editing raw CSV text manually, and `.xlsx` / `.xls` workbooks are rejected (only `.csv` supported). | Persist onboarding checklist completion per tenant on the server, add an inline failed-row cell fix table, and add validated `.xlsx` import parsing (`exceljs` / safe parser). |

---

## 3. Product & Integration Feature Gaps (Directive Comparison)

### P0 — Required Before First Controlled Paid Pilot (Real Customer Data)
1. **Live Firebase Auth + Firestore Security Rules Emulator Run (`EY-004`):** `scripts/emulator-smoke.mjs` is updated, but `firebase-tools` was absent locally so `firestore.rules` + Auth JWT claims have never executed live end-to-end.
2. **Real Staging Cloud Provisioning (`EY-006`):** No Mumbai (`asia-south1`) staging server, HTTPS custom domain, secrets manager, or tested off-box daily backup restore drill yet.
3. **Anti-Spam Captcha on Public Forms (`§25`, `§26`):** `POST /api/public/demo-request` uses honeypot + `10 req / 15 min` IP limit; production exposure needs Cloudflare Turnstile, reCAPTCHA, or Firebase App Check.

### P1 — Required for Scaled Commercial Launch (`§10`–`§22`, `§28`)
1. **Direct-to-School Payment Gateway Links & Settlement Reconciliation (`§12`, `EY-009`):**
   - `PaymentIntentRecord` state machine and HMAC-SHA256 `/api/webhooks/razorpay` handler work offline (`ENABLE_PAYMENT_WEBHOOKS=false`), **but** there is no live Razorpay/Cashfree API client creating hosted UPI/card payment links, no automated gateway refund API call, and no automated payout/UTR bank-statement settlement importer (`settlement.processed`).
2. **Official WhatsApp BSP & TRAI DLT SMS Transport + Inbound Replies (`§14`, `EY-010`):**
   - `src/utils/commsEngine.ts` enforces fail-closed quiet hours (`21:00–07:59 IST`), daily caps, opt-outs, minor verification, and Principal Holds, **but** no Meta Business BSP client (Interakt/AiSensy/Gupshup), no DLT SMS sender, no inbound parent reply webhook handler, and no live template sync exist yet.
3. **Cloud Telephony & Lead Capture Webhooks (`§10`, `§14`):**
   - Zero integration with Exotel/Knowlarity/MyOperator (click-to-call, virtual numbers, missed-call auto-leads, consent-announced recordings) or Meta Lead Ads / Google Ads webhook ingestion endpoints.
4. **Durable Background Workflow Queue (`§15`):**
   - `workflowEngine.ts` and `POST /workflows/evaluate` run deterministically in dry-run mode on button click. No cron/worker runtime (`BullMQ`, `pg-boss`, or Google Cloud Tasks) executes scheduled Minute-0 alerts, `T-7..T+30` fee reminders, retries, or dead-letter queues automatically.
5. **Admissions Lifecycle Completeness (`§10`, `§13`):**
   - Expand/map custom stages (`Visit Scheduled`, `Application Started`, `Deferred` -> `Nurture`), add cross-entity guardian/student normalized profile view in UI (currently surfaced inside `TimelineDrawer`), and enforce manager approval on sensitive stage reversals/deletes cleanly in UI.
6. **Parent Self-Service UX Completion (`§19`, `EY-011`):**
   - `ParentPortalView.tsx` supports balances, installment views, downloadable text receipts, channel opt-in/opt-out toggles, and dispute/plan requests with API isolation. Still missing: PDF receipt generation, real hosted Pay Now links (`EY-009`), and Mobile OTP parent login.
7. **EduYield B2B SaaS Billing & GST Invoicing (`§22`):**
   - `TenantSubscriptionRecord` stores plan tier, billing cycle, and INR retainer separated from student fees. Missing: automated GST invoice PDF generation, usage metering (active leads/messages), prorated upgrades, and B2B payment collection.
8. **Customer Success Health Indicators & Super Admin Access Logs (`§21`, `§31`):**
   - Super Admin dashboard supports MFA overview, institute suspension/reactivation, backups, and demo requests, **but** lacks explicit time-limited support impersonation grant tokens with customer approval logs, institution CSM health scores, and CS onboarding runbook triggers.

### P2 — Future Expansion (`§20`, `§28`, `§35`)
1. Live Google Gemini AI flows (`ENABLE_AI=true`) gated on processor DPA, PII screen, usage quota tracking, and human-review confirmation (never auto-mutating balances or sending messages).
2. Excel `.xlsx` / Google Sheets / Tally accounting sync connectors and printable PDF fee invoices/monthly reports.
3. Regional Indian languages beyond English/Hindi (`Marathi`, `Tamil`, `Telugu`, `Gujarati`, `Bengali`, `Kannada`).

---

## 4. Verification, Testing & DevOps Gaps

| Gate / Check | Verified Locally / In CI | Missing Verification |
| --- | --- | --- |
| **TypeScript, Rules Lint & Syntax** | `npm run lint` (`tsc --noEmit && eslint firestore.rules`) & `check-syntax.cjs` (**43 files**) pass (`0` errors). | None locally. |
| **Unit, RBAC, Persistence & HTTP API** | `npm test`: **51/51** tests pass (paise math, SLA, CSV, PII/HMAC, env validation, SHA-256 backups, PostgreSQL snapshot adapter, 13 multi-step HTTP E2E tests). | HTTP tests use mock `verifyToken` & `JsonFileTenantPersistence` rather than live Google JWTs + PostgreSQL DB commits. |
| **Production Server & Browser E2E** | `npm run verify:prod` + `npm run test:browser` (`chrome.exe`, landing demo API submit + 24 desktop/mobile workspace viewport checks, `0` console errors, `0` overflow). | Live authenticated Google Sign-In flow, real Firebase data round-trip, modal keyboard/screen-reader manual audit. |
| **Firebase Emulator Smoke** | Script ready at `scripts/emulator-smoke.mjs`. | **Not executed locally** (`firebase-tools` CLI absent); must run in CI/Docker with Java + Firebase CLI. |
| **Load & Failure Benchmarks (§28, §30)** | Concurrent double-payment race guard HTTP test & SHA-256 restore corruption test pass. | **Not executed:** `1,000+` concurrent users / `10,000+` ledger row load benchmark, gateway/message provider timeout drills, full PostgreSQL cloud restore timing. |
| **Observability & Error Monitoring (§29)** | `/api/health`, graceful `SIGINT`/`SIGTERM` shutdown, PII-redacted JSON logging (`redactLogText`). | **Not wired:** Sentry error tracking (PII-scrubbed), OpenTelemetry/Cloud Trace spans, uptime/latency/error alerting webhooks. |

---

## 5. Legal, Privacy, Financial & Commercial Blockers (`LAUNCH_READINESS.md`)

Software controls **do not confer compliance** until external stakeholders and counsel complete the following:

1. **DPDP Act & Children's Data Readiness (`§27`):**
   - Obtain qualified Indian privacy counsel sign-off on Data Processing Agreement (`DPA`), Data Fiduciary (`Institution`) vs. Data Processor (`EduYield`) obligations, verifiable parental/guardian consent flows for students `<18`, data retention schedules (8-year Indian statutory financial records vs. unconverted lead purge), and breach/CERT-In notification SLAs.
2. **Financial & RBI Payment Guardrails (`§12`, `§22`):**
   - Execute Razorpay/Cashfree merchant KYC settling directly into the institution's bank account (verifying zero pooled-funds / payment-aggregator exposure), and validate GST invoicing + TDS treatment with a Chartered Accountant.
3. **Telecom & Messaging Registrations (`§14`):**
   - Complete Meta Business Verification + official BSP onboarding; register TRAI DLT Principal Entity, promotional/transactional headers, and approved templates.
4. **Commercial Validation & Missing Research Source (`§3`, `§32`, `§33`):**
   - **Completed EduYield Deep Research report is missing** from the repository — competitor pricing matrices and market size remain unverified.
   - Execute 10–15 institutional founder discovery interviews, 20 mystery-shop audits, and 2–3 paid 30-day controlled coaching pilots using [`docs/PILOT_TEMPLATES.md`](./PILOT_TEMPLATES.md) to validate willingness-to-pay (`₹30k/mo` / `₹20k/mo`) and unit economics.

---

## 6. Documentation Drift Notes (Earlier vs. Current Implementation)

Several earlier Day-1 docs predate later backend sprints and should be treated as historical notes wherever they conflict with [`CHANGELOG.md`](../CHANGELOG.md), [`PROGRESS.md`](./PROGRESS.md), [`PROJECT_AUDIT.md`](./PROJECT_AUDIT.md#L95-L112) (§5), or [`TESTING.md`](./TESTING.md):
- [`docs/SECURITY.md`](./SECURITY.md) (§2 lines 20–24): Still states *"No Multi-User Staff RBAC / MFA / Session Revocation"* and *"No Authoritative Backend API"*, whereas 13-role server RBAC, MFA checks, rate limiters, and HTTP routes now exist in `src/server/app.ts` & `src/utils/rbac.ts` (remaining security need is live PostgreSQL/Admin SDK backing & App Check).
- [`docs/PRIVACY_AND_COMPLIANCE.md`](./PRIVACY_AND_COMPLIANCE.md) (line 13): Still labels DSAR *"Missing Workflow"*, whereas `/dsar/export`, `/dsar/anonymize`, `/privacy/retention-sweep`, `/consent`, and `/parent/preferences` now exist and pass HTTP tests (legal sign-off remains blocked).
- [`docs/RESEARCH_IMPLEMENTATION_MATRIX.md`](./RESEARCH_IMPLEMENTATION_MATRIX.md) (`RM-01`, `RM-09`, `RM-10`, `RM-12`): Predates browser E2E (`npm run test:browser`), multi-tenant RBAC server routes, interactive CSV mapper/rollback, and DSAR implementation.

---

## 7. Prioritized Fix Action Plan

1. **Immediate Engineering Cleanups (Before Cloud Staging — ~2–4 days):**
   - Update production CSP in `src/server/app.ts` for Firebase Auth `frame-src` popups (`B1`) and verify Google Sign-In + Phone OTP / parent login against Firebase Emulators (`EY-004`).
   - Add duplicate normalized 10-digit phone detection/warning on manual `addLead` (`B5`).
   - Lazy-load or retire browser `firestoreStore` fallback (`B3`, `B4`) once unified onto backend persistence, eliminating the 500 kB Firestore client chunk warning.
2. **Staging Infrastructure & Database Migration (Week 1–2):**
   - Wire live `pg.Pool` into `server.ts` + row-level normalized ACID persistence on `001_initial_schema.sql` (`B2`) and shared rate limiters (`B6`).
   - Provision HTTPS staging in `asia-south1`, configure Sentry/uptime alerts + Cloudflare Turnstile CAPTCHA, and run timed cloud DB backup/restore + `1,000+` load benchmarks.
3. **External Approvals & Controlled Pilot Launch (Weeks 2–6 — Parallel Legal/GTM):**
   - Complete MSA/DPA legal review, TRAI DLT + Meta BSP registration, Razorpay sandbox/KYC setup (`EY-009`/`EY-010`), and close the first 2–3 discounted 30-day manual-desk pilots using [`docs/PILOT_TEMPLATES.md`](./PILOT_TEMPLATES.md).
