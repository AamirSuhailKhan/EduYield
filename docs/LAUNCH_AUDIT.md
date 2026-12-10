# Launch readiness audit — December 10, 2026

**Release verdict: NOT READY for unrestricted production. Manual pilot candidate, pending real integration and browser verification.** This report distinguishes source changes from executed tests. It is not a certification. Do not use actual children's data or handle live payment collection before the release gates pass.

## Scope and architecture decision

Reviewed the uploaded 18-page EduYield playbook and Seatly-main.zip: React/Vite/Tailwind UI, Express server, Firebase Google auth + Firestore, Firestore rules, seed data, revenue logic/tests and four Gemini API endpoints. The PDF calls for two desks and shared workflow (pp. 2–5), a multi-tenant database, imports, capture webhooks, WhatsApp, queue, payment links/reconciliation, dashboards and digest (pp. 6–8), privacy and conduct rules (pp. 8–12), website (p. 14), launch gates (pp. 16–17). The original suggests PostgreSQL, but source uses Firestore. Kept Firestore to avoid an untested migration and preserve UI; this is a limited owner-only architecture, not the full multi-user design.

```text
Browser (React/Vite) -> Firebase Auth (verified account)
                    -> Firestore rules -> institutes, leads, feeAccounts, tasks, interactions
                                         institutes/{id}/payments/{reference hash}
                    -> Express API -> optional authenticated Gemini (disabled by default)
Manual fee review generation / first-call task creation -> Firestore
No automated external sender, telephony, gateway or scheduler.
```

## Findings and changes

| Area | Original finding | Changed in candidate | Remaining |
| --- | --- | --- | --- |
| Frontend | Demo shown alongside cloud data; sign-out could retain cloud records; fake successful dispatch claims | Demo label, reset at identity change, fresh owner onboarding, truthful messaging, marketing page /welcome, save indicator | Browser, accessibility, mobile, form errors and real onboarding E2E unverified |
| Authentication | AI Studio project config embedded; hard-coded admin email; role selector not authorization; profile sync overwrote createdAt | Env configuration, remove fixed admin, Owner-only real mode, transactional profile upsert | Invite-based membership, server-side permission matrix, MFA/SSO, revocation, App Check |
| Database | Silent limits 25/100 hid records; writes were fire-and-forget; new SLA tasks not persisted | Server-only refresh reads, atomic batches for lead+task+audit, fee+audit, hold+task changes; random IDs; no silent caps | Pagination, index/load tests, deletion & retention, referential constraints, backups, verified rules |
| Money | Random UTR and fake generated UPI address; balance overwritten from stale state; assumed matched | Reference required, paise calculation, transaction reads latest balance, append-only linked manual receipt, UI reports pending verification, no invented destination | Bank/gateway reconciliation, authoritative backend idempotency, event replay, refunds, payout reconciliation and audit export |
| Admissions | Stage buttons implied messages/demo reminders/admission ledger automatic | Explicit manual stage updates, real demo-slot input, first-call task creation and refreshable SLA | Lead capture webhooks, robust dedupe/merge, calendars, transitions, enrollment lifecycle, attribution, business-hours SLA |
| Fees | Hard-coded due dates, static overdue, promise closure inferred | Date entry, IST overdue recalculation, hold persistence and queue filtering, valid balances, manual fee reviews | Concession approval, installment plans, promise reconciliation, sibling identity, receipts/report UI, verified payment matching |
| Imports | CSV split by comma; fake values; false success; fee siblings deduped by phone | Quoted CSV, malformed input rejection, row limit, fee composite identity, actual dates/amounts, neutral submission status | XLSX, Sheets sync, ERP connectors, server-side concurrent dedupe, stable external record IDs, error-by-row preview |
| Workflow | Tasks only in memory, fake timers, nonexistent worker | Persistent first-call tasks, due-time display, owner-generated daily fee reviews, no external sending | Durable queue, retries/dead-letter, opt-in and channel caps, working hours, provider delivery receipts |
| AI / API | Public endpoints, fixed model, raw provider errors | Explicit enable flag, project-bound verified auth lookup, per-instance rate limit, redaction confirmation, configurable model, generic errors, JSON unknown API response | Real provider verification, strict schema validation, actual PII redaction/DPA, distributed rate limit, observability, token revocation testing |
| Trust | Compliance checks default true, sample templates marked approved | Unchecked checklist and draft template labels | Legal agreements, consent, opt-out, DPDP and applicable telecom/provider review, deletion workflows; checkbox is not evidence |
| Deploy | No README, Firebase deploy config or verification workflow | Setup instructions, example env, Firebase config, CI check workflow, emulator smoke script | Run full dependency install, typecheck/build, actual emulator tests, E2E, penetration/load testing, deployment and rollback rehearsal |

## Evidence actually executed

- The original 6 revenue-logic tests and 9 added regression tests ran with Node 22 native type stripping: **15 passed, 0 failed**. See `TEST_RESULTS.txt` for output. The tests cover rupee formatting, SLA calculation, fee metrics, quiet hours, duplicate CSV handling, exact decimal math and overpayment rejection, sensitive holds, opening balance validation, India time/date boundaries, real task deadline, quoted CSV, malformed CSV, zero due, sibling/separate-demand import behavior.
- TypeScript syntax/transpilation inspection via globally installed TypeScript (not a dependency-aware typecheck). See `SYNTAX_RESULTS.txt`. This does not prove that dependencies, APIs or type contracts match.
- Dependency installation was blocked: npm registry DNS unavailable, Bun not installed, no node_modules; npm ci cannot use a Bun-only lock. The original dependency versions and bun.lock were preserved, not independently validated. No full Vite build, React/Chromium browser test, Firebase emulator or live Firebase, provider authentication, payment gateway, or actual sending tests ran. No deploy was performed.
- New code paths and rules require integration validation. In particular Firestore rule compilation and atomic payment rule behavior are unverified; the supplied emulator script is a starting gate, not a passed result.

## P0 release gates — block real data / public release

1. Dependency install, `lint`, unit tests, production bundle and clean deploy with no runtime errors. Run on CI and Chrome mobile/desktop. Test first sign-in, sign-out, second user isolation, new workspace, CSV import, lead task reload, payment reference replay and concurrent same-ledger payments, hold queue behavior, offline/error recovery, keyboard and contrast. Reconcile all discrepancies before release.
2. Compile and verify rules in emulator; extend supplied smoke test. Add authoritative backend for payment and audit writes, robust validation and duplicate keys; no direct client trust for external/financial events. Model consent and staff/institute memberships with least-privilege server-side enforcement. Confirm no cross-tenant leaks and revoke access tests.
3. Obtain institution authorization, contracts/DPA, legal/financial and privacy review (including child data), applicable data retention/deletion, consent records, incident response, approved contact practices and operator training. No live PII until sign-off. Do not claim regulatory compliance based on code or UI checkboxes.
4. Configure a secure staging environment with HTTPS, secrets management, authorized origins, appropriate data region, logging that avoids PII, backups/restore, alerts, quotas, production access policy and rollback procedure. Verify them independently.
5. For live admissions desk: signed/deduplicated provider webhooks, official WhatsApp templates and opt-ins, durable job queue, retries/dead-letter, permitted send windows and per-channel frequency limits, opt-out and hardship block at dispatch time, status receipts and explicit human review. For fee desk: institute-owned merchant account, signed provider webhooks, replay protection, idempotent payment allocation and verified settlement, refunds/reversal handling, reconciliation reports. Do not enable either until sandbox + production acceptance tests pass.

## P1 after manual pilot gates

- Separate Student/Guardian/Enrollment/Branch and stable external record identifiers; unify admissions-to-fee lifecycle, imports and authorized data export.
- Role-based institute team membership/invitation with Owner, Principal, Counsellor, Caller, Accountant, branch scoping; operational metrics by time window and actual incremental attribution.
- Add live lead sources and calendar, telephony with consent, approved bilingual messaging, recurring fee reminders, promise workflow, concession approval and documented reconciliation. Add daily digest scheduler only after dispatch safety gates.
- Replace all-in-memory full workspace read with scoped pagination and indexed queries; consider PostgreSQL if transactional/reporting requirements justify migration after pilot validation.
- Website contact booking, approved legal notices, signed pilot terms, factual case studies. Never advertise simulated ROI or unverified payment/messaging features as live.

## Launch decision

Validate a synthetic workspace first. The next deployable milestone is a tightly controlled, owner-only human-led pilot after P0 gates applicable to it pass. Broader public launch is blocked. The full playbook has not been implemented in this archive; it includes deferred provider, multi-role, data model and operational work. No test count implies production certification.
