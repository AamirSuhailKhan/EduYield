# EduYield — Launch Readiness Assessment & Release Gates

**Assessment Date:** 2026-12-11  
**Overall Release Verdict:** **NOT READY FOR PUBLIC PRODUCTION.**  
**Permitted Scope Today:** Local synthetic demonstration (`http://localhost:3000`) and CI/staging technical verification. **Do NOT enter real student, guardian, or financial data until all blocking P0 gates pass.**

---

## Gate Summary

| Release Gate | Classification | Verdict Rationale |
| --- | --- | --- |
| **1. Engineering Gate** | **NOT VERIFIED** | Static TypeScript (`tsc --noEmit`), Firestore rules ESLint, **51/51** unit + persistence + PostgreSQL adapter + HTTP integration tests, `vite build`, `verify-backup-and-migration.mjs`, `smoke-production-server.mjs`, **headless Chrome E2E** (landing, pilot demo modal, 8 workspace views across `320px`/`390px`/`1440px`), and `npm audit --omit=dev` (0 vulnerabilities) pass. **Missing verification:** Firebase Emulator smoke execution (`firebase` CLI absent locally), live authenticated Google Sign-In E2E, live `pg.Pool` runtime driver wiring in cloud hosting, and load testing. |
| **2. Financial Gate** | **BLOCKED** | Integer-paise math, overpayment rejection, atomic manual receipt rules, and HMAC-SHA256 webhook signature verifier exist and pass unit tests. **Blocked by:** No live/sandbox merchant account, no Admin SDK server-side ledger allocation, no automated bank/gateway reconciliation, no refund/reversal ledger workflow. |
| **3. Privacy & Compliance Gate** | **BLOCKED** | Quiet hours, Principal Hold, AI de-identification checkbox + server PII screen, and Privacy/Terms disclosures exist. **Blocked by:** No signed MSA/DPA, no legal counsel sign-off on DPDP Act & children's verifiable parental consent, no DSAR deletion/retention job, no TRAI/DLT or Meta WhatsApp approval. |
| **4. Operational Gate** | **BLOCKED** | Playbook SOPs (`OPERATIONS_SOP.md`), escalation protocols, and backup/incident runbooks are documented. **Blocked by:** No production/staging monitoring/alerting, no tested backup restoration drill, no trained operator team or signed NDAs, no live support ticketing system. |
| **5. Commercial Gate** | **BLOCKED** | ICP, pricing tiers, mystery-shop audit offer, and pilot proposal templates are prepared. **Blocked by:** Missing Deep Research report validation, zero customer discovery interviews completed, zero paid pilots executed, unvalidated pricing/gross-margin assumptions. |

---

## Detailed Gate Verification Checklist

### 1. Engineering Gate (`NOT VERIFIED`)
- [x] `tsc --noEmit` passes (`0` errors).
- [x] `eslint firestore.rules` passes (`0` errors).
- [x] **51/51** automated tests pass (`engines`, `workflowEngine`, `commsEngine`, `pilotSafety`, `revenueLogic`, `serverSecurity`, `rbac`, `serverHttp`, `tenantPersistence`).
- [x] `vite build` succeeds with code-split chunks (`dist/`).
- [x] `npm audit --omit=dev` reports `0` vulnerabilities.
- [ ] Execute `scripts/emulator-smoke.mjs` against Firebase Auth + Firestore emulators.
- [x] Verified public landing, `#pricing` pilot modal persistence, and all 8 workspace modules across `320px`/`390px`/`1440px` viewports in headless Chrome (`npm run test:browser`); **pending:** authenticated Google Auth browser E2E against Firebase Auth Emulator.
- [x] Server-side RBAC (`src/utils/rbac.ts`), role-scoped `/workspace` hydration, Firestore composite indexes, and PostgreSQL baseline DDL (`docs/migrations/001_initial_schema.sql`) implemented & HTTP-tested; wire live PostgreSQL pool before multi-instance prod.

### 2. Financial Gate (`BLOCKED`)
- [x] Integer-paise validation (`asPaise`, `computePaymentPatch`, `computeConcessionPatch`).
- [x] Manual receipt immutability and duplicate reference rejection.
- [x] HMAC-SHA256 Razorpay webhook verification helper tested offline.
- [ ] Connect sandbox Razorpay/Cashfree account settling directly into test institute bank/MID.
- [ ] Move payment verification and webhook ledger mutation into authoritative server Admin SDK transactions.
- [ ] Test duplicate webhook replay, partial payments, refunds, and UTR mismatch resolution in sandbox.

### 3. Privacy Gate (`BLOCKED`)
- [x] AI disabled by default (`ENABLE_AI=false`) with explicit PII screen and auth verification.
- [x] Quiet hours (`21:00–07:59 IST`), daily cap (`1/channel/day`), and Principal Hold safeguards implemented.
- [x] Demo mode strictly separated from authenticated cloud mode; Privacy Notice & Pilot Terms accessible.
- [ ] Legal review of DPDP Act obligations (Data Processor Agreements, parental consent, retention schedule).
- [ ] Build consent withdrawal, DSAR export, and hard-delete/anonymization endpoints.
- [ ] Register TRAI DLT entity/headers & verify WhatsApp Business API opt-in workflow.

### 4. Operational Gate (`BLOCKED`)
- [x] Operator Code of Conduct, fee cadence SOP, counsellor call skeleton documented.
- [ ] Provision staging environment in India data region (`asia-south1` / Mumbai) with HTTPS and secrets manager.
- [ ] Verify automated daily Firestore backup + execute and time a full restore drill.
- [ ] Set up error monitoring (Sentry with PII scrubbing) and uptime/webhook alerts.
- [ ] Onboard and role-play first pilot operators with signed NDAs and QA scorecard calibration.

### 5. Commercial Gate (`BLOCKED`)
- [ ] Supply missing Deep Research report or conduct 10–15 Indian coaching/school founder validation interviews.
- [ ] Validate pricing willingness-to-pay (`₹30k/mo` Admissions Starter, `₹20k/mo` Fee Starter, growth retainer + %).
- [ ] Execute 20 mystery-shop audits and close first 2–3 discounted 30-day controlled paid pilots.

---

## Distinction Summary (Required by Directive §44)
- **Implemented & Automated-Tested:** Integer-paise math & approved refund bounds, manual/webhook receipt immutability, Razorpay HMAC-SHA256 verification + idempotency, 13-role server RBAC & role-scoped `/workspace` hydration, fail-closed `commsEngine` & `workflowEngine`, DSAR export & anonymization, CSV column normalization + dedupe + formula-safe export + batch rollback, support tickets, commercial plan tracking, public demo intake + honeypot, MFA Super Admin overview, and all 8 workspace UI views + public landing page.
- **Implemented, Awaiting Integration / External Execution:** `firestore.rules` + `firestore.indexes.json` multi-tenant isolation (`firebase` CLI emulator unrun locally), `001_initial_schema.sql` execution against live PostgreSQL, Firebase Google Auth onboarding, Express Gemini AI endpoints.
- **Externally Blocked:** Live direct-settlement payment links (Razorpay/Cashfree KYC), live WhatsApp BSP / SMS DLT / Telephony dispatch, DPDP legal & CA invoicing sign-off, production hosting (`asia-south1`), and paid pilot customer validation.
