# EduYield External Launch Blockers Master Registry (LB-01 to LB-07)

> **HONEST LAUNCH PRINCIPLE:** Technical controls, database safeguards, adapters, and legal drafts implemented inside this repository prepare EduYield for review, **not** production certification. No blocker in this registry is marked resolved without independent third-party evidence or explicit external verification recorded in the Central Launch Gate Registry (`src/utils/launchGateRegistry.ts`).

## 1. Central Gate Summary & Machine-Enforced Defaults

| Blocker ID | Domain | Current Code State | Required External Sign-Off | Enforced Fail-Closed Behaviour in Code |
|---|---|---|---|---|
| **LB-01** | Legal & Privacy (DPDP Act 2023) | `TECHNICALLY_PREPARED` | Indian privacy counsel review of 11 draft documents, verifiable minor consent validation, retention hierarchy approval | `PUT /api/tenants/:id/data-classification` and `POST /imports` block `live_customer` student data (`403 LAUNCH_GATE_BLOCKED`) unless `LB-01` and `LB-02` are `EXTERNALLY_VERIFIED` |
| **LB-02** | Security, Backup & CERT-In Incident Readiness | `TECHNICALLY_PREPARED` | Designation of Grievance Officer/Security lead, external sign-off on CERT-In 6-hour SLA, off-site encrypted bucket provisioning, live staging restore drill | Telemetry scrubs PII, AES-256-GCM snapshot backup support added (`EDUYIELD_BACKUP_ENCRYPTION_KEY`), `TelemetryTracker.dispatchSecurityAlert()` supports HTTPS alert webhooks; onboarding live students still blocked until external sign-off |
| **LB-03** | Payment Gateway & Direct Institution Settlement (RBI) | `TECHNICALLY_PREPARED` | Razorpay/Cashfree merchant KYC per onboarded institution + verified institution bank settlement account + sandbox reconciliation check | `ENABLE_PAYMENT_WEBHOOKS=false` by default; `POST /payment-links` returns `503` when off or `403 LAUNCH_GATE_BLOCKED` in live non-sandbox mode unless `LB-03` = `EXTERNALLY_VERIFIED` AND owner bank settlement verified |
| **LB-04** | Tax, GST & TDS Validation (Chartered Accountant) | `TECHNICALLY_PREPARED` | Chartered Accountant written validation of SAC codes, CGST/SGST/IGST treatment, TDS Sec 194J/194C, and corporate GSTIN | `ENABLE_B2B_BILLING=false` by default; `POST /billing/drafts` emits provisional `'DRAFT_REQUIRES_CA_APPROVAL'` quotes only; requesting `issueOfficialTaxInvoice: true` fails closed (`403`) until `LB-04` = `EXTERNALLY_VERIFIED` |
| **LB-05** | Telecom, WhatsApp BSP & TRAI DLT Registration | `TECHNICALLY_PREPARED` | Meta Business Verification, official BSP onboarding, TRAI DLT Principal Entity + sender headers + bilingual template approvals, SPF/DKIM email domain | `ENABLE_MESSAGING_ADAPTER=false` by default; outbound WhatsApp/SMS requires approved template + DLT ID + opt-in + outside 21:00–07:59 IST quiet hours; `POST /comms/test-email` fails closed unless `LB-05` verified or `EMAIL_SANDBOX_MODE=true` |
| **LB-06** | Primary Market & Pricing Research Validation | `OPEN` | Supply missing EduYield Deep Research report; conduct >=10 primary customer interviews & permissioned audits; verify pricing willingness-to-pay | Documentation explicitly blocks fabricated TAM, conversion claims, or competitor pricing assumptions (`docs/commercial/MARKET_VALIDATION.md`) |
| **LB-07** | Controlled Commercial Pilot Execution | `OPEN` | Signed 30-day pilot agreements (post `LB-01`/`LB-02`), pre-pilot baseline capture, weekly operator reviews, honest pilot attribution review | Synthetic demo mode separated cleanly from `live_customer`; `impactEngine.ts` + pilot playbooks enforce strict separation of incremental admissions from accelerated fee collection |

---

## 2. Fail-Closed Central Gate Mechanics (`src/utils/launchGateRegistry.ts` & `src/server/app.ts`)

1. **Supported Statuses (`LAUNCH_GATE_STATUSES`):**
   - `OPEN`
   - `TECHNICAL_PREPARATION_IN_PROGRESS`
   - `TECHNICALLY_PREPARED`
   - `AWAITING_EXTERNAL_REVIEW`
   - `EXTERNALLY_VERIFIED`
   - `REJECTED`
   - `EXPIRED`
2. **Reviewer Authorization & MFA Enforcement:**
   - Only requests authenticated as `EduYield Super Administrator` (`EDUYIELD_SUPER_ADMIN_UIDS` allowlist) with verified second-factor session (`actorMfaVerified === true`) may mutate `PUT /api/admin/launch-gates/:blockerId`.
   - Transitioning to `EXTERNALLY_VERIFIED` **strictly rejects** empty `reviewer`, short/empty `evidenceReference`, invalid `reviewDateIso`, past `expirationDateIso`, or unmet dependency gates (e.g., `LB-01` cannot be verified while `LB-02` is unverified; `LB-03` cannot be verified while `LB-01` or `LB-02` is unverified).
3. **Zero Unauthorized Disclosure:**
   - Non-admin tenant users call `GET /api/tenants/:instituteId/safety-gates`, which invokes `sanitizeLaunchGatesForTenant()` and strips internal `reviewer`, `evidenceReference`, `updatedBy`, and review notes. Only effective capability booleans (`realStudentDataOnboardingAllowed`, `livePaymentsAllowed`, `liveMessagingAllowed`, `officialGstInvoicingAllowed`) and high-level blocker statuses are returned.
4. **Immutable Append-Only Audit Log & Expiry Alerting:**
   - Every transition appends to `launchGateAuditTrail` and `auditLogs` (`platform.launch_gate_updated`).
   - Time-bounded approvals auto-evaluate to `EXPIRED` once `expirationDateIso` passes (`effectiveLaunchGateStatus()`). Revocations/expiries dispatch a PII-scrubbed critical alert via `TelemetryTracker.dispatchSecurityAlert()`.
