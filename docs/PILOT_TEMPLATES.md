# EduYield Commercial Pilot & Reporting Templates

Standardized operational, discovery, and reporting templates supporting controlled paid pilots in the Indian education market (Directive §31 & §33).

> **Evidence & Attribution Rule:** Never replace `[TO BE MEASURED]` placeholders with projections, estimates, or unverified industry averages when sharing with customers. All reported outcomes must trace to verified baseline data, server-side payment/enrollment records, and explicit attribution rules approved by the institution.

---

## 1. Discovery Call Questionnaire

Use during initial qualification calls with authorized institutional decision-makers (Founder, Director, Principal, Trustee, or Finance Lead).

### Institution Profile
- **Institution Name & Legal Entity:** `[Institution / Trust / Society Name]`
- **Segment:** `[ ] K-12 School  [ ] Test-Prep / Coaching Institute  [ ] Vocational / Higher Ed`
- **Branches Covered in Pilot:** `[Number & Cities]`
- **Primary Decision-Maker & Authorised Signatory:** `[Name, Role, Verified Email/Phone]`
- **Existing Software Stack:** `[Current ERP / CRM / Accounting / WhatsApp BSP / Payment Gateway]`

### Baseline Admissions Volume & Leakage
1. Monthly new admission enquiries across walk-ins, phone, forms, and referrals: `[TO BE MEASURED]`
2. Current average time-to-first-contact after an enquiry arrives: `[TO BE MEASURED]`
3. Where do enquiries most commonly stall or drop off (missed callbacks, unscheduled counselling, incomplete forms)? `[Notes]`
4. Who currently executes follow-ups (dedicated counsellors, front-desk staff, faculty)? `[Notes]`

### Baseline Fee Collection & Reconciliation
1. Active enrolled students and billing frequency (monthly / quarterly / term / annual): `[Number & Schedule]`
2. Current outstanding receivables bucketed by overdue age (`1-15d`, `16-30d`, `31-60d`, `60d+`): `[TO BE MEASURED]`
3. How are parent reminders sent today, and what communication guardrails apply (language, quiet hours, dispute/hardship holds)? `[Notes]`
4. How does finance reconcile UPI / NEFT / Cash / Gateway receipts back to student ledger entries today? `[Notes]`

### Commercial & Compliance Prerequisites
1. Target 30-day pilot start date and dedicated institutional point of contact: `[Date / Name]`
2. Readiness for DPDP verifiable guardian consent, TRAI DLT header registration, and WhatsApp BSP opt-in policies: `[Verified / Pending Legal Review]`
3. Direct settlement merchant account ownership (Razorpay / Cashfree / existing PG): `[Confirmed Institution-Owned / Pending KYC]`

---

## 2. 30-Day Controlled Pilot Proposal & Scope Document

| Field | Detail |
| --- | --- |
| **Institution** | `[Institution Name]` |
| **Pilot Branch(es) & Scope** | `[1 Branch / Up to N Active Student & Lead Records]` |
| **Pilot Duration** | `30 calendar days from onboarding sign-off ([Start Date] to [End Date])` |
| **Commercial Terms** | `[Unvalidated pilot hypothesis: e.g., INR X software + managed desk retainer; GST extra per CA guidance]` |
| **Cancellation & Data Exit** | `Cancel anytime with 7 days written notice; full CSV/JSON data export provided upon offboarding` |

### In-Scope Deliverables
- **Controlled Multi-Tenant Workspace:** Dedicated tenant isolation (`institutionId` / `branchId`), RBAC roles (`Owner`, `Counsellor`, `Accountant`, `EduYield Desk`), and audit logging.
- **CSV Onboarding & Clean Lead/Fee Ledger Import:** Column mapping, validation preview, duplicate detection, and paise-precision fee installment tracking.
- **Admissions & Fee Recovery Queues:** Daily prioritized follow-up queues with consent verification, quiet hours, frequency caps, and hardship/dispute pause controls.
- **Managed Operations Execution (Human-in-the-Loop):** Dedicated EduYield revenue desk coverage during agreed institutional hours following the Institution-Approved Operator Code of Conduct (`docs/OPERATIONS_SOP.md`).
- **Weekly Visibility & 30-Day Attribution Review:** Verified backend counts distinguishing **observed collections/enrollments**, **accelerated receivables**, and **methodology limitations**.

### Out-of-Scope for Pilot
- Replacing existing academic LMS, attendance hardware, timetable, or full school ERP modules.
- Pooled funds or holding institution fee money (all online fees settle directly into the institution's authorized merchant account).
- Unapproved bulk messaging, child profiling, or automated/punitive denial of educational access.

### Acceptance Criteria (Day-30 Go/No-Go Review)
- All imported records reconciled against institution baseline ledger with zero unexplained balance mismatches.
- Zero unauthorized cross-tenant disclosures or unapproved message templates sent.
- Written institution feedback collected on workflow accuracy, parent tone, and ongoing commercial terms.

---

## 3. Monthly Performance & Attribution Report Template

Delivered at month-end by the assigned Customer Success Manager and Operations Lead. Every figure must cite its exact numerator, denominator, time window, and source table.

### Header & Data Freshness
- **Institution & Reporting Period:** `[Institution Name] | [YYYY-MM-01 to YYYY-MM-DD]`
- **Baseline Reference Window:** `[Pre-pilot 30/60/90-day comparison window, if verified]`
- **Data Freshness & Completeness Notes:** `[Timestamp of last ledger sync; list any manual/offline receipts not yet imported]`

### Admissions Funnel Performance (Observed)
| Metric | Formula & Source | Baseline | Current Period | Observed Change | Attribution Classification |
| --- | --- | --- | --- | --- | --- |
| Enquiries Logged | Count of deduplicated leads created in window | `[TO BE MEASURED]` | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Associated Volume |
| First-Contact Within SLA | Leads contacted within configured target / total new leads | `[TO BE MEASURED]` | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Operational SLA |
| Enrolment Conversion Rate | Verified `ENROLLED` count / cohort enquiries | `[TO BE MEASURED]` | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Associated Outcome *(unless A/B or holdout verified)* |
| Recovered Cold Leads | Re-engaged leads (>14d stale before EduYield task) enrolled | `[Baseline: 0 / N/A]` | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Associated Recovery |

### Fee Operations Performance (Integer Paise Ledger Verified)
| Metric | Formula & Source | Baseline | Current Period | Notes |
| --- | --- | --- | --- | --- |
| Total Scheduled Receivables | Sum of due installments + opening balance in window (INR) | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Exact fixed-precision INR |
| Verified Collections | Sum of verified/reconciled payment allocations (INR) | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Distinguish Gateway vs Manual Offline |
| On-Time Collection Rate | Collected by due date (+ grace) / total due in window (%) | `[TO BE MEASURED]` | `[TO BE MEASURED]` | — |
| Accelerated vs. Incremental | Overdue balances cleared earlier vs. newly billed fees saved | `[TO BE MEASURED]` | `[TO BE MEASURED]` | **Do not double-count accelerated cash flow as new revenue** |
| Open Exceptions & Disputes | Unreconciled gateway payouts or active parent dispute tickets | `[TO BE MEASURED]` | `[TO BE MEASURED]` | Track SLA to resolution |

### Service Operations & Quality Summary
- **Tasks Completed vs. Overdue:** `[Completed] / [Assigned]` | `[Overdue count]`
- **Parent Opt-Outs / Escalations / Complaints:** `[Exact count & root-cause summary]`
- **Service Costs Incurred:** `[Retainer + messaging usage breakdown]`
- **Methodological Limitations:** `[e.g., Seasonality effects during admission rush; manual cash receipts synced weekly]`
- **Next Month Action Plan:** `[3 concrete workflow or script adjustments agreed with institution]`

---

## 4. Customer Feedback Interview Guide (Day 15 & Day 30)

Conducted by Customer Success or Founder separately from daily task operators to surface candid friction.

1. **Operational Trust:** Did the daily admissions and fee queues match what actually happened on the ground at your front desk? What felt out of sync?
2. **Parent Experience:** Did any parent share feedback—positive or negative—on the tone, timing, or clarity of follow-up calls and payment reminders?
3. **Finance & Reconciliation Effort:** How many hours did your accounts team spend reconciling collections this month compared to before the pilot? What friction remained?
4. **Workspace Usability:** Which screens or reports did your staff open daily, and which features created confusion or extra clicks?
5. **Commercial Continuation:** At `[proposed price]`, does the operational workload relief and collection visibility justify continuing into a recurring term? Why or why not?

---

## 5. Approved Case Study Template (Post-Pilot Only)

> **Publication Gate:** May ONLY be completed and published after (a) verified completion of a live paid engagement, (b) verification of every cited figure against signed reconciliation reports, and (c) written authorization from an institution signatory. Never invent logos, quotes, or extrapolated ROI claims.

- **Institution Profile (Anonymized if requested):** `[Type, City/Tier, Approximate Student Strength]`
- **Signed Release Status:** `[Written Signatory Approval Ref # & Date — REQUIRED]`
- **Operational Challenge Before EduYield:** `[Documented pre-pilot bottleneck with baseline date range]`
- **Implemented Workflows:** `[Exact modules enabled: e.g., Admissions Task Queue + CSV Ledger Reconciliation + Approved Reminders]`
- **Verified Observed Results (Time-Bounded):**
  - Admissions response time moved from `[Baseline X]` to `[Verified Y]` over `[N days]`
  - On-time or overdue fee clearance changed from `[Baseline X%]` to `[Verified Y%]` across `[N accounts]` *(explicitly noting seasonal context)*
- **Verified Stakeholder Quote:** `"[Verbatim approved quote]" — [Authorized Name & Designation]`
