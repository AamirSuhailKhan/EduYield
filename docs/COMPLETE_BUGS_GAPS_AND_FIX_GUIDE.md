# EduYield — Complete Engineering Status, Fixed Bugs & Remaining External Gaps

**Snapshot Date:** 2026-12-11 (`fix/audit-remediation` post-remediation state)  
**Overall Verdict:** **Technical Release Candidate Complete for Staging & Controlled Manual Demos — NOT READY FOR PUBLIC PRODUCTION OR LIVE STUDENT PII UNTIL CLOUD STAGING + EXTERNAL `LB-01`–`LB-07` BLOCKERS CLEAR.**  
*(Historical pre-remediation notes at baseline `f8a9d40` / `51/51` tests have been superseded below; full evidence logs live in [`FIX_LOG.md`](../FIX_LOG.md) and [`docs/audit/`](./audit/FINAL_READINESS_REPORT.md).)*

---

## 1. Quick Verdict & Verified Engineering Status

- **Frontend (`React 19` + `Vite 8` + `Tailwind 4`):** Public website (`/`, `/welcome`, `/pricing`, `/demo`, `/privacy`, `/terms`, `/trust`, `/security`, `/schools`, `/coaching`), explicit HTTP `404` handler & dynamic `<meta name="robots">` (`noindex, nofollow` in workspace/404), dynamic `/robots.txt` & `/sitemap.xml`, and lazy-loaded 8-module workspace (`Overview`, `Admissions Desk`, `Fee Desk`, `Task Queue`, `Playbooks & AI`, `Import & Audit`, `Parent Portal`, `Governance & RBAC`). Headless Chrome CDP (`scripts/e2e-browser-check.mjs`) verified **all 13 viewports (`320px`–`2560px`)** on Landing and **32 workspace tab checks** (`1440px`, `768px`, `390px`, `320px`) plus 7 interactive workflows with `0` overflows, `0` exceptions, and `0` console errors.
- **Backend RBAC, PostgreSQL & Domain Logic (`server.ts`, `src/server/app.ts`, `src/utils/*`):** Modular Express server enforcing 13 roles (`src/utils/rbac.ts`), branch-scoped tenant isolation across both queries and single-record mutations (`BUG-AUD-02`), parent linked-student isolation, integer-paise money arithmetic, installment splits, manual/webhook receipt immutability, concurrent payment guards, duplicate lead & duplicate fee-account (`409 DUPLICATE_FEE_ACCOUNT`) protection, native OpenXML `.xlsx` import, W3C trace telemetry (`SENTRY_DSN` PII-redacted), `pg.Pool` + Neon `ap-south-1` cold-wake tuning, PostgreSQL `001`–`003` migrations, and flag-gated Phase 3 Epics `01`–`08` (`94/94` automated tests passing).

---

## 2. Resolved Technical Items (`B1`–`B9` & Audit Regressions `BUG-AUD-01`..`04`)

| ID | Summary | Current Status & Evidence |
| --- | --- | --- |
| **B1** | Production CSP & COOP vs Firebase Sign-In | **Fixed (HTTP-Tested):** `buildProductionCsp` adds configured `VITE_FIREBASE_AUTH_DOMAIN`, `accounts.google.com`, `apis.google.com`, `firestore.googleapis.com`, and `COOP: same-origin-allow-popups`. Live cloud Google OAuth popup check awaits cloud project keys. |
| **B2** | Live PostgreSQL Persistence & CAS Concurrency | **Fixed & Verified (PGlite WASM):** `pg@^8.23.1`, `001`–`003` migrations, `version` CAS + `SELECT ... FOR UPDATE` + `409`, optional `ENABLE_RELATIONAL_SYNC` Option B tables, Neon `DIRECT_DATABASE_URL` + transient disconnect retry, refusing production boot without `DATABASE_URL` (unless explicit override). |
| **B3 / B4** | Legacy Browser Firestore Fallback & 500 kB Bundle Bloat | **Fixed & Verified:** Gated behind `LEGACY_FIRESTORE_FALLBACK=false` (`VITE_LEGACY_FIRESTORE_FALLBACK=false`); zero static Firestore tenant reads in default `dist/` (`30` chunks `< 490 kB`, top chunk `427.68 kB`, `0` warnings). |
| **B5** | Duplicate Manual Lead Creation | **Fixed & Verified:** Shared `normalizeIndianMobile`, `409 DUPLICATE_LEAD`, audited override, `"Open existing"` / `"Create anyway"` UI. |
| **B6** | Process-Local Rate Limiting & Proxy Trust | **Fixed & Verified (PGlite):** `PostgresRateLimitStore`, configurable `TRUST_PROXY` (rejecting `"true"`), fail-closed public/invite routes. |
| **B7** | Staff Email/Password, MFA Enrollment & Parent OTP Flag | **Fixed in Code:** Email/Password + reset, TOTP/SMS MFA UI in `GovernanceView.tsx`, App Check, `ENABLE_PHONE_AUTH=false` default. Live staging popup/SMS delivery check awaits staging project provisioning. |
| **B8** | Package Metadata, Peer Deps & Container Build | **Fixed & Verified:** Named `eduyield` (`0.1.0`), `react-is` added, `tsx` + `pg` in `dependencies`, `Dockerfile` copies `src/integrations` & `docs/migrations`, `npm audit --omit=dev` reports `0` vulnerabilities. |
| **B9** | Persistent Onboarding Checklist, Inline Row Fixes & `.xlsx` | **Fixed & Verified:** `GET/PUT /onboarding` CAS, `inspectCsvImportTable` calendar & formula-injection safety, zero-vuln native `zlib` `.xlsx` parser (`POST /api/imports/parse-xlsx`). |
| **Phase 3 Epics `01`–`08`** | Payment links & UTR batching, BSP/DLT + inbound opt-out webhook, Exotel/Meta webhooks, `PostgresDurableJobQueue`, Manager Stage Approvals, `<4 KB` PDF receipts, B2B GST quote, Ticket-linked Support Grants, Turnstile API, Auth Emulator routing | **Implemented & Tested Behind Default-Off Flags (`94/94` pass, Emulator Auth+Firestore pass):** All external provider features remain `false` by default in `.env.example` & `render.yaml`. |
| **BUG-AUD-01..04** | Duplicate Fee Account on lead conversion, single-record branch isolation, HTTP `404` & `noindex` + canonical `robots.txt`/`sitemap.xml`, 13-viewport E2E | **Fixed & Verified:** `DuplicateFeeAccountError` (`409` sibling-safe), single-record `ensureBranchAccess` (`403`), 404 route view + `noindex`, and `13` landing + `32` workspace viewport checks pass in Chrome. |

---

## 3. What Remains Before Live Commercial Launch

1. **Cloud Staging Deployment & Live Verification (Pending User Provisioning):**
   - Deploy free stack via [`docs/DEPLOY_NEON_FREE.md`](./DEPLOY_NEON_FREE.md) (`Neon ap-south-1` + `Render Free` / `Cloud Run minScale: 0` + `Firebase Spark`), verify live cloud Google Sign-In/TOTP MFA, attach live `SENTRY_DSN`, run timed live-Postgres restore drill, wire Cloudflare Turnstile UI widget script before enabling `ENABLE_PUBLIC_CAPTCHA=true`, and add a cron/worker loop before enabling `ENABLE_PG_BOSS_QUEUE=true`.
2. **External Legal, Financial & Commercial Gates (`docs/LAUNCH_BLOCKERS.md` — `LB-01` to `LB-07`, all `open`):**
   - **LB-01:** DPDP counsel sign-off on DPA, Fiduciary/Processor roles, verifiable parental consent (`<18`), and 8-year financial retention vs unconverted lead purge.
   - **LB-02:** CERT-In breach notification SLA, designated Grievance Officer contacts, off-box DR sign-off.
   - **LB-03:** Razorpay/Cashfree merchant KYC for direct-to-institution settlement (`ENABLE_PAYMENT_WEBHOOKS=false` until verified).
   - **LB-04:** CA GST & TDS validation (`ENABLE_B2B_BILLING=false` until validated).
   - **LB-05:** Meta Business Verification, WhatsApp BSP onboarding & TRAI DLT registrations (`ENABLE_MESSAGING_ADAPTER=false` until registered).
   - **LB-06 & LB-07:** Primary market research, founder discovery calls, mystery-shop audits, NDA-signed operators, and first controlled 30-day paid pilots.

---

## 4. Authoritative Audit & Operations Documentation Index

- **Audit Suite:** [`docs/audit/FINAL_READINESS_REPORT.md`](./audit/FINAL_READINESS_REPORT.md) · [`ISSUE_REGISTER.md`](./audit/ISSUE_REGISTER.md) · [`FEATURE_MATRIX.md`](./audit/FEATURE_MATRIX.md) · [`API_INVENTORY.md`](./audit/API_INVENTORY.md) · [`DATABASE_AUDIT.md`](./audit/DATABASE_AUDIT.md) · [`SECURITY_AUDIT.md`](./audit/SECURITY_AUDIT.md) · [`BROWSER_TEST_REPORT.md`](./audit/BROWSER_TEST_REPORT.md) · [`PERFORMANCE_REPORT.md`](./audit/PERFORMANCE_REPORT.md) · [`TEST_RESULTS.md`](./audit/TEST_RESULTS.md) · [`REMAINING_BLOCKERS.md`](./audit/REMAINING_BLOCKERS.md)
- **Tracking & Architecture:** [`FIX_LOG.md`](../FIX_LOG.md) · [`LAUNCH_READINESS.md`](./LAUNCH_READINESS.md) · [`LAUNCH_BLOCKERS.md`](./LAUNCH_BLOCKERS.md) · [`DEPLOY_NEON_FREE.md`](./DEPLOY_NEON_FREE.md)
