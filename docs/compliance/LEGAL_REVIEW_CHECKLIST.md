# EduYield Legal & Privacy Review Package (`LB-01`)

> **[DRAFT — PENDING QUALIFIED LEGAL REVIEW]**
> Every legal clause, policy schedule, and operational template in this document is an **unreviewed working draft** prepared strictly to accelerate qualified Indian legal counsel review. Nothing herein constitutes legal advice or certifies compliance with the Digital Personal Data Protection Act, 2023 (DPDP Act), IT Act, 2000, CERT-In Directions, or Consumer Protection laws.

## 1. Qualified Counsel Review Sign-Off Checklist

| # | Deliverable / Policy Required | Technical Evidence Implemented in Code | Open Questions for Legal Counsel | Counsel Status |
|---|---|---|---|---|
| 1 | Master Service Agreement (MSA) | Multi-tenant SaaS lifecycle (`active`/`suspended`/`offboarding`), SLA support tickets | Liability caps, managed service staffing SLA indemnities, dispute jurisdiction (India) | `[DRAFT — PENDING LEGAL REVIEW]` |
| 2 | Data Processing Agreement (DPA) | Tenant isolation, customer-approved time-limited support grants (`POST /support-grants`) | Confirm Institution = Data Fiduciary and EduYield = Data Processor; subprocessor notice period | `[DRAFT — PENDING LEGAL REVIEW]` |
| 3 | Privacy Policy (Public & Parent Portal) | Zero behavioral pixels in app; masked phone telemetry (`redactLogText`) | Verify Grievance Officer details, DPDP notice wording (English + Hindi + regional schedule) | `[DRAFT — PENDING LEGAL REVIEW]` |
| 4 | Terms of Service (Platform & Portal) | 13-role RBAC enforcement, `parent:self_view` isolation | Acceptable use limits, prohibition of student harassment/defaulters shaming clauses | `[DRAFT — PENDING LEGAL REVIEW]` |
| 5 | Guardian Consent Policy (`<18` Students) | `guardianVerifiedForMinor` consent field, `commsEngine.ts` fail-closed check | Confirm legally defensible **verifiable parental consent** workflow under DPDP Section 9 & Rules | `[DRAFT — PENDING LEGAL REVIEW]` |
| 6 | Data Retention Policy | Configurable `retention-sweep` dry-run & execution (`tenantEngine.ts`) | Validate exact retention conflict rule: unconverted leads purge window (e.g. 180d) vs. 8-year Income Tax/Companies Act fee ledger retention | `[DRAFT — PENDING LEGAL REVIEW]` |
| 7 | Data Deletion / Anonymization Policy | `POST /api/tenants/:id/dsar/anonymize` anonymizes leads/consents, preserves statutory receipts | Verify anonymized `[REDACTED]` lead replacement vs. hard row deletion & off-site backup expiry rule | `[DRAFT — PENDING LEGAL REVIEW]` |
| 8 | Children's Data Protection Policy | Prohibition of marketing/tracking of minors; no punitive student locks | Review strict prohibition against profiling, tracking, or automated denial of academic services | `[DRAFT — PENDING LEGAL REVIEW]` |
| 9 | Subprocessor Register | Modular adapter boundaries + `.env.example` service inventory | Confirm adequacy/data residency clauses (e.g. Mumbai `ap-south-1` Neon, Firebase region, Sentry EU/US/IN) | `[DRAFT — PENDING LEGAL REVIEW]` |
| 10 | Data Processing Inventory | `docs/compliance/DATA_PROCESSING_INVENTORY.md` | Cross-verify field-level necessity & data minimization across Admissions & Fee Desks | `[DRAFT — PENDING LEGAL REVIEW]` |
| 11 | Data Subject Rights (DSAR) Procedures | `GET /dsar/export`, `PATCH /dsar/correct`, `POST /dsar/anonymize`, masked audit logs | Validate identity-verification SOP before fulfilling parent export/correction/erasure requests & response SLA days | `[DRAFT — PENDING LEGAL REVIEW]` |

---

## 2. Review-Ready Draft Documents (For Counsel Redline Only)

### Draft 1: Master Service Agreement (MSA) Summary Terms `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **Parties:** `[EduYield Legal Entity Name, CIN/LLPIN, Registered Address]` ("Provider") and `[Customer Educational Institution Legal Name, Trust/Society/Section 8/Pvt Ltd Details]` ("Customer").
- **Scope:** License to EduYield multi-tenant Revenue Operations SaaS workspace (Admissions Desk, Fee Collection Desk, Parent Portal, Analytics) and optional Managed Desk Executive workflows specified in executed Order Forms.
- **No Funds Custody:** Customer acknowledges EduYield is a software/operations platform and **never** pools, holds, or settles student tuition monies. All online fee payments settle directly from the RBI-authorized Payment Aggregator to Customer's designated bank account.
- **Fees & Billing:** Monthly retainer + any agreed verified outcome fees billed separately from school tuition receipts, subject to Chartered Accountant tax structure (`LB-04`).
- **Term, Suspension & Offboarding:** Supports workspace export (`exportInstitutionArchive`), offboarding transition window, and clear termination assistance.
- **Counsel Review Points:** Liability cap (`12 months fees paid` vs. carve-outs for data breach/gross negligence), governing law (`India`), arbitration seat (`[City]`).

### Draft 2: Data Processing Agreement (DPA) Framework `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **Fiduciary/Processor Roles:** Customer is **Data Fiduciary** for student, applicant, and guardian personal data; Provider acts solely as **Data Processor** processing data strictly on Customer's documented workspace configuration, API calls, and signed support tickets.
- **Technical & Organizational Measures:** Server-side Firebase ID token verification, tenant/branch scoping, AES-256-GCM snapshot backup encryption capability, PII redaction in logs/telemetry, and explicit customer-approved time-limited impersonation grants (`SupportImpersonationGrant`).
- **Subprocessors & Transfers:** Provider maintains an up-to-date Subprocessor Register (Draft 9) with prior notification window (`[30 days]` proposed) to allow Customer objection.
- **Assistance with Principal Rights:** Provider supplies self-service DSAR endpoints (`export`, `correct`, `anonymize`) and deletion tools so Customer can fulfill DPDP Data Principal requests within statutory timelines.
- **Incident Notification:** Provider notifies Customer security contact without undue delay (aligning internally to support CERT-In 6-hour & DPDP Board breach reporting duties — exact legal allocation to be confirmed by counsel).

### Draft 3: Privacy Policy `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **Identity & Grievance Officer:** `[EduYield Legal Entity]` | Grievance Officer: `[Appointed Name]`, Email: `[grievance@domain — UNASSIGNED]`, Address: `[Registered Office]`.
- **Categories Collected:** Adult institutional staff credentials (name, work email, role, MFA metadata); prospective/enrolled student and guardian details entered by the Institution (names, parent `+91` phone, course interest, fee schedules, payment reference IDs, consent preferences).
- **Purposes:** Enquiry follow-up management, fee due reminders under approved templates, payment reconciliation, payment receipts, institutional operations support.
- **Zero Ad-Tech / Tracking of Minors:** EduYield does **not** serve behavioural advertisements, does **not** sell contact databases, and does **not** profile minors across external websites.
- **Data Principal Rights:** Parents/guardians and staff may request summary access/export, correction of inaccurate records, withdrawal of non-essential outreach consent (`STOP` / opt-out), or erasure of eligible non-statutory records via their Institution's Administrator or EduYield Grievance Officer.

### Draft 4: Terms of Service `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **Authorized Adult Accounts:** Only authorized institutional staff (`>=18`) and verified parents/legal guardians (`>=18`) may maintain interactive portal accounts. Children under 18 may not self-register.
- **Acceptable Use & Prohibition of Harassment:** Customers and managed desk operators **strictly agree never** to upload scraped/unconsented phone lists, send threatening recovery notices, disclose student fee arrears publicly, harass families during prohibited hours (`21:00–07:59 IST`), or pressure minor students for fee balances.
- **Accuracy of Institution Configurations:** Customer confirms institution ownership of uploaded fee plans, concessions, and DLT/WhatsApp Business sender registrations before enabling live outreach.

### Draft 5: Guardian Consent Policy (Section 9 DPDP Alignment) `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **Default Fail-Closed Consent State:** All newly created guardian profiles default to `whatsappOptIn: false`, `smsOptIn: false`, `voiceOptIn: false`, and `guardianVerifiedForMinor: false` unless explicitly confirmed with timestamp and actor ID.
- **Channel Granularity & Instant Opt-Out:** Consent is tracked separately for WhatsApp, SMS, and Voice Calls. An inbound reply containing `STOP`, `UNSUBSCRIBE`, `OPTOUT`, or `CANCEL` automatically records channel opt-out (`privacy.inbound_optout_applied`).
- **Counsel Gate:** Legal counsel must specify verifiable parental consent proof required prior to `live_customer` onboarding for `<18` pupils.

### Draft 6: Data Retention Policy `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **Prospective Non-Enrolled Leads:** Subject to Institution-configurable retention threshold (code sweep defaults to `180 days` for un-enrolled/cold leads via `runLeadRetentionSweep` dry-run + execute).
- **Financial Ledgers, Receipts, Refunds & Settlement UTRs:** **Preserved exempt from lead purge** (`preservedFinancialAccounts` count reported on every sweep) to respect Indian Income Tax Act, GST, and Companies Act statutory bookkeeping retention requirements (**provisional 8-year schedule — confirm exact statutory years with Counsel & CA**).
- **Audit Logs & Consent Proof:** Retained to demonstrate consent authorization and security forensics for statutory limitation periods; PII minimized to masked phone suffixes (`***1234`).

### Draft 7: Data Deletion & Anonymization Policy `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **DSAR Erasure Workflow (`POST /api/tenants/:instituteId/dsar/anonymize`):** Replaces `studentName`, `guardianName`, and `phone` on matched admission leads with `[REDACTED]`, appends anonymization note, deletes linked marketing consent preferences, and leaves financial ledger counts untouched where statutory tax preservation applies.
- **Backups:** Encrypted point-in-time backups expire via scheduled rotation (`[30–90 days TBD by CTO/Counsel]`); off-site restore playbooks require re-applying pending DSAR erasures after any emergency snapshot restore.

### Draft 8: Children's Data Protection Policy `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
- **No Direct Solicitation to Children:** Admissions and Fee workflows communicate strictly with parents/adult legal guardians.
- **Zero Punitive Educational Locks:** EduYield never exposes APIs or automation rules that suspend classroom attendance, block exam hall tickets, or publish student fee default lists.
- **Hardship & Dispute Priority:** Flagging a fee account as `disputed` or `holdSensitive` automatically suppresses automated reminders (`commsEngine.ts`).

### Draft 9: Subprocessor Register `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`

| Subprocessor Vendor | Function | Hosted Region / Residency Note | Status |
|---|---|---|---|
| **Google Firebase Auth** | Staff / Parent authentication & MFA | Google Cloud (verify auth region & DPDP addendum) | Active auth in dev/staging; DPA pending `LB-01` |
| **PostgreSQL / Neon** | Multi-tenant relational & snapshot persistence | Planned `ap-south-1` / Mumbai (`asia-south1`) | Schema & pool ready; prod provisioning pending `LB-02` |
| **Cloud Run / Render / App Host** | Express API + React SSR/Static hosting | Target `asia-south1` Mumbai | Staging validation pending `LB-02` |
| **Razorpay / Cashfree** *(Institution-selected)* | Direct merchant checkout & settlement | India (RBI-licensed PA/PG) | Sandbox adapter ready; KYC pending `LB-03` |
| **Official WhatsApp BSP / TRAI DLT SMS / Email Relay** | Approved guardian notifications | India / Configurable per BSP | Disabled by default (`ENABLE_MESSAGING_ADAPTER=false`); `LB-05` |
| **Sentry** *(Optional)* | PII-scrubbed backend error reporting | Explicit `SENTRY_DSN` opt-in | Disabled unless `SENTRY_DSN` set (`LB-02`) |

### Draft 10: Data Processing Inventory
- Maintained in [`DATA_PROCESSING_INVENTORY.md`](file:///C:/Users/aamir/OneDrive/Desktop/Seatly/docs/compliance/DATA_PROCESSING_INVENTORY.md).

### Draft 11: Data Subject Rights (DSAR) Operational Procedures `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`
1. **Verification:** Before acting on a parent/guardian DSAR request, Institution Admin verifies requester authority (matching verified guardian email/phone OTP and child identity within the tenant).
2. **Access / Portability (`GET /api/tenants/:instituteId/dsar/export?phone=...`):** Returns structured JSON bundle of matching leads, fee accounts, and consent records while emitting masked audit entry (`privacy.dsar_exported`).
3. **Correction (`PATCH /api/tenants/:instituteId/dsar/correct`):** Updates inaccurate `studentName`, `guardianName`, or `courseInterest` across matching tenant leads and fee accounts alongside mandatory `reason` logged as `privacy.dsar_corrected`.
4. **Erasure / Anonymization (`POST /api/tenants/:instituteId/dsar/anonymize`):** Anonymizes non-financial PII and clears consent while reporting preserved financial ledger count (`privacy.dsar_anonymized`).
5. **Grievance Escalation:** Unresolved guardian complaints escalate to EduYield's designated Grievance Officer within agreed statutory response SLA (`[Days TBD by Counsel]`).
