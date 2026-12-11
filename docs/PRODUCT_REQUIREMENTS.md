# EduYield — Product Requirements Document (PRD)

**Positioning:** *EduYield — The Revenue Operations Partner for Educational Institutions.*  
**Scope:** Combines software, automation, analytics, and human-assisted managed revenue operations across two integrated desks: **Admissions Recovery Desk** and **Fee Collection & Recovery Desk**.

---

## 1. User Personas & Roles

### Platform / Managed Service Roles (EduYield Team)
- **EduYield Super Administrator**: Tenant provisioning, feature flags, platform health, time-boxed audited support access.
- **EduYield Operations Manager**: Assigns institutions to desk executives, monitors SLAs, reviews QA scorecards, handles escalations.
- **EduYield Revenue Desk Executive (Counsellor / Caller)**: Works daily call & message queues, logs outcomes, follows approved scripts and Code of Conduct.
- **Quality Assurance Manager**: Audits call notes/recordings and message tone compliance.

### Institution Roles (Customer Tenant)
- **Institution Owner / Trustee / Director**: Full institutional overview, onboarding, fee structures, team management, billing, impact reports.
- **Principal**: Approves Principal Holds, concessions/waivers, academic-sensitive escalations.
- **Branch Manager**: Branch-scoped admissions & fee oversight.
- **Admission Counsellor**: Manages leads, demos, follow-ups, lost reasons, and admission conversions.
- **Accountant / Finance Manager**: Manages fee ledgers, manual/gateway reconciliation, receipts, concessions, refunds.
- **Read-only Auditor**: Read access to financial ledgers, receipts, and audit trails.
- **Parent / Authorized Guardian**: Views own child's fee obligations, receipts, due dates; submits payment-plan/dispute/callback requests (P1).

---

## 2. Functional Requirements by Priority

### P0 — Mandatory for Controlled Paid Pilot
1. **Multi-Tenant Isolation & RBAC**:
   - Strict `instituteId` scoping enforced server-side (`memberships` + JWT/middleware/rules) — client-provided tenant IDs never trusted without membership check.
   - Support EduYield operators explicitly assigned to specific client institutes with audited access.
2. **Institution Onboarding & Data Import**:
   - Guided setup: Institute profile, branches, academic session, desk mode, working hours, approved channels.
   - CSV/Excel import with column mapping preview, row-level validation errors, duplicate detection (composite key for fee siblings/due dates), import history, and rollback.
3. **Admissions Recovery Desk**:
   - Lead capture (manual, website enquiry form, CSV import, Meta/Google webhook endpoints).
   - Configurable pipeline (`New`, `Contacted`, `Demo Booked`, `Demo Attended`, `Fee Discussion`, `Admitted`, `Nurture`, `Lost` with mandatory lost reason).
   - Real 5-minute first-contact SLA tracker respecting working hours, plus SLA breach alerts.
   - Lead-to-Fee unified handoff when `Admitted` (prevents duplicate student records).
4. **Fee Collection & Recovery Desk**:
   - Integer-paise fee ledger (`totalFee`, `concessionAmount`, `paidAmount`, `dueDate`, `daysOverdue` in IST).
   - Manual & gateway payment recording with unique reference hash, immutable receipt generation, and reconciliation status (`Matched`, `Pending`, `Mismatch`).
   - Approved concession/waiver tracking (reason + approver required).
   - Promise-to-Pay commitment logging & missed-promise escalation.
   - Principal Hold / Sensitive Case pause (immediately halts automated/operator collection outreach).
5. **Managed Operations Task Queue**:
   - Unified prioritized queue across Admissions (`5m SLA`) and Fees (`daily reviews`, `overdue check-ins`, `Principal reviews`).
   - Required structured outcome & audit note logged immutably to `interactions`.
6. **Consent-Aware Communication Guardrails**:
   - Enforce quiet hours (`21:00–07:59 IST`), max 1 outbound attempt per channel per calendar day, opt-out suppression, and Principal Hold block at dispatch time.
7. **Owner Overview & Truthful Export**:
   - Metrics calculated strictly from verified workspace records with clear denominators and unverified-ledger disclaimers.
   - Formula-injection-safe CSV export for leads and fee accounts.
8. **Security, Audit Trail & Compliance Baseline**:
   - Immutable audit logs (`interactions`, `payments`, `auditLogs`), CSP & security headers, PII-redacted logging, DPDP consent/opt-out schema, backup & restore procedures.

### P1 — Required for Broader Commercial Launch
- Durable workflow automation engine (BullMQ/Temporal or Cloud Tasks) with retries, dead-letter queue, pause/resume, and dry-run mode.
- Official WhatsApp Business API (BSP) + TRAI/DLT SMS + authorized Click-to-Call telephony integration with delivery webhooks.
- Direct-to-institution Razorpay/Cashfree payment links, UPI AutoPay mandates, and automated webhook settlement reconciliation.
- Parent Self-Service Portal (mobile-first low-bandwidth view for fee balances, payment links, receipts, disputes, callbacks, preferences).
- Unified Student / Guardian / Enrollment / Branch / Academic Session relational model.
- EduYield Impact & Attribution Engine separating accelerated receivables from baseline-compared incremental revenue.
- Institution Subscription & Service Billing (separate from student fee collections, GST-ready).
- Customer Success Workspace (onboarding tracker, support tickets, monthly business review template).

### P2 — Expansion & Differentiation
- Human-reviewed AI Copilot (optional, explicit processor DPA): tone checker, bilingual reply drafter, call summary & promise extractor, weekly digest.
- Multi-branch franchise head-office dashboards, regional language templates, ERP bi-directional sync (Google Sheets, Tally export, school ERPs).

---

## 3. Non-Functional Requirements
- **Financial Precision**: 100% integer paise arithmetic (`asPaise`); zero floating-point drift.
- **Security**: Zero cross-tenant leakage; zero secret exposure in `VITE_*`; fail-closed default deny on rules and disabled external integrations.
- **Performance Targets (to benchmark under load)**:
  - Initial landing page interactive < 2.5s on 4G mobile (code-split landing from Recharts/workspace).
  - Paginated table queries < 300ms p95 at 10,000 leads/accounts per institute.
  - CSV validation/import up to 500 rows < 3s synchronously (larger via background job).
- **Accessibility & UX**: Keyboard-accessible focus-trapped dialogs, WCAG AA text contrast, reduced-motion CSS support, responsive 320px–1440px layouts.
