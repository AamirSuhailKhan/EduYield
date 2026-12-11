# EduYield 30-Day Controlled Commercial Pilot Execution Plan (`LB-07`)

> **MANDATORY PRE-CONDITION:** No real school student or guardian PII may be ingested during pilot setup (`dataClassification = 'live_customer'` stays technically blocked in code) until **LB-01 (DPDP Legal Review)** and **LB-02 (Security/Incident Readiness)** are `EXTERNALLY_VERIFIED`. Until then, pilot rehearsals, onboarding training, and workflow walkthroughs operate strictly on `synthetic` training datasets (`LB-07` sandbox drills).

---

## 1. Pilot Onboarding Checklist (12-Item Pre-Flight)

- [ ] Confirm `LB-01` & `LB-02` `EXTERNALLY_VERIFIED` before enabling `live_customer` mode *(use `synthetic` training mode beforehand)*.
- [ ] Sign Pilot Agreement & Data Processing Agreement (`[DRAFT — PENDING LEGAL REVIEW]`).
- [ ] Configure Institution tenant, branches, active Academic Session, and courses (`GovernanceView.tsx`).
- [ ] Invite Principal, Admission Counsellors, Finance Manager, and Accountant; verify TOTP MFA on Owner/Principal.
- [ ] Import sample/baseline data via inline CSV/XLSX validation workbench (`AuditImportView.tsx`), verify zero formula-injection anomalies & zero cross-branch leakage.
- [ ] Capture explicit Merchant Direct Settlement metadata (`LB-03` for live checkout, or `PAYMENT_SANDBOX_MODE=true` for rehearsal).
- [ ] Verify Messaging Opt-In Consent ledger & approved DLT/WhatsApp templates (`LB-05`; never dispatch without verified template + consent + outside `21:00–07:59 IST`).
- [ ] Persist tenant onboarding checklist via `PUT /api/tenants/:instituteId/onboarding` with optimistic version locking.
- [ ] Confirm Parent self-service portal (`parent:self_view`) shows only linked child receipts & respectful dispute/hardship controls.
- [ ] Document pre-pilot 90-day baseline metrics in Section 3 below.

---

## 2. Pilot Agreement Summary Draft `[DRAFT — PENDING QUALIFIED LEGAL REVIEW]`

- **Pilot Term:** 30 calendar days following technical workspace activation (`Day 0` go-live).
- **Fee & Billing Terms:** Defined pilot fee / provisional quote logged under `b2bBillingEngine` (`DRAFT_REQUIRES_CA_APPROVAL` until CA sign-off `LB-04`); **zero** automated auto-renewal lock-in without Day-30 mutual exit review.
- **Data Ownership & Exit:** Institution retains 100% ownership of leads, fee ledgers, and receipts; EduYield provides one-click portable archive export (`exportInstitutionArchive`) + DSAR erasure on non-promoted leads if the school opts not to continue.
- **Respectful Conduct Covenant:** Neither party permits threatening fee reminders, child-targeted contact, or unconsented bulk outreach.

---

## 3. Baseline Measurement Template (Recorded Before Day-1 Outreach)

| Metric | Baseline Window (`Prior 60–90 Days`) | Verified Numeric Baseline | Source Export / Verification Method |
|---|---|---|---|
| Monthly Gross Enquiries (`N_enq`) | `[YYYY-MM to YYYY-MM]` | `[Integer]` | Institution raw CRM / Google Sheet export |
| First-Contacted Enquiries within 4 Hours (`%`) | `[Window]` | `[%]` | Call / Sheet timestamps |
| Baseline Enquiry-to-Enrollment Conversion (`%`) | `[Window]` | `[%]` | Admission register vs. enquiry count |
| Fee Scheduled Due in Pilot Window (`INR Paise`) | `[Academic Term Due]` | `[INR]` | Fee ERP / Tally opening receivable ledger |
| Normal On-Time Fee Collection Rate by Due +7d (`%`) | `[Prior Term]` | `[%]` | Bank deposit vs. term due schedule |
| Unreconciled Bank UTR / Screenshot Exceptions (`Count`) | `[Prior Term]` | `[Integer]` | Finance team audit |

---

## 4. 30-Day Pilot Execution Cadence

| Days | Phase | Primary Activities | Guardrails Verified |
|---|---|---|---|
| **Days 1–5** | Setup & Rehearsal | Synthetic workspace walkthrough, RBAC team onboarding, baseline upload, workflow dry-run (`workflows/dry-run`), duplicate-lead cleanup audit (read-only) | `workflows/dry-run` proves quiet-hours + hold blocks before any live dispatch |
| **Days 6–15** | Active Admissions & Fee Cadence | SLA follow-up execution via `TaskQueueView`, overdue/upcoming respectful reminders, payment reconciliation & UTR matching | Principal Hold / Dispute freezes outreach; duplicate lead creation warns operator |
| **Days 16–23** | Mid-Pilot Calibration | Review bottleneck stages (`Visit Scheduled`, `Application Started`), lost-lead reasons, parent support resolution times, refund & concession audit | Manager approval enforced on backward stage moves (`StageApprovalRequiredError`) |
| **Days 24–30** | Exit Audit & Honest Attribution | Audit recovered stale leads (`>48h` missed SLA before EduYield touch), distinguish incremental enrollments vs. cash-flow pull-forward, conduct renewal review | Provisional B2B outcome sheet exported via formula-safe CSV |

---

## 5. Admissions Recovery Standard Operating Procedure (SOP)

1. Capture every new inquiry (walk-in, manual, CSV/XLSX, approved Meta webhook) with normalized 10-digit `+91` mobile.
2. Duplicate mobile numbers in the same institute raise `DUPLICATE_LEAD` warning (`Open existing` vs. audited override with reason) to eliminate split counsellor trails.
3. Contact `New` enquiries promptly within SLA target (outside `21:00–07:59 IST`). Log call/WhatsApp summary via Interaction Timeline.
4. Track progression transparently: `New` -> `Contacted` -> `Counselling Scheduled` -> `Visit Scheduled` -> `Application Started` -> `Admitted` / `Deferred -> Nurture` / `Lost`.
5. Any backward move (e.g., `Application Started` back to `Contacted`) triggers `StageApprovalRequiredError` requiring Owner/Principal/Manager approval.

---

## 6. Fee Management SOP (Respectful Operations)

1. Never use aggressive language, threats, public shaming, or contact during `21:00–07:59 IST`.
2. Parents requesting a callback, installment plan, or balance review (`ParentPortalView`) trigger an immediate `ParentSupportRequest` and pause automated reminders if marked `Disputed` or `Principal Hold`.
3. Online fee payments update ledger balances ONLY after verified server-side gateway confirmation + signature validation (`gateway_webhook`), never on client UI redirect alone.
4. Finance Manager reconciles bank UTR batches via exact integer-paise settlement matching (`reconciliation/settlement-batch`).

---

## 7. Weekly Customer Reporting & KPI Dashboard Spec

Weekly 1-page Principal Report tracks with **explicit denominators**:
1. **Enquiries Handled:** `Recovered SLA Breaches / Total Overdue Enquiries (%)`
2. **Enrolment Conversion:** `Admitted Students / Active Cohort Enquiries (%)` *(explicitly tagging `Recovered Stale Leads` separately from organic walk-ins)*
3. **Fee Cash-Flow Timing:** `Collected in Pilot Window / Opening Eligible Receivables (%)`
4. **Exception Hygiene:** `Resolved Parent Support Tickets` & `Unreconciled UTR Exceptions`
5. **Consent & Opt-Out Integrity:** `Total Active Consents`, `Inbound Opt-Outs Honored` (`0` post-opt-out outreach violations allowed)

---

## 8. Honest Revenue Attribution Methodology (Incremental vs. Accelerated)

- **Accelerated Fee Collection (Cash-Flow Pull-Forward):** Tuition fees already contracted/billed in a student's academic fee plan collected earlier than historical average (e.g., collected `12` days sooner, reducing `>30d` ageing). **NEVER report tuition receivables that the school already earned/owned as "new revenue generated by EduYield".** Credit strictly the **working-capital acceleration days** and **reduced DSO/bad-debt recovery on >60d chronic arrears**.
- **Genuine Incremental Revenue:** New annual tuition contracts from previously `Cold / SLA-breached (>48h unfollowed)` or `Recovered Lost` admission enquiries converted through documented EduYield follow-ups above the school's historical baseline conversion rate.

---

## 9. Customer Satisfaction Survey & Pilot Exit / Renewal Criteria

- **Day-15 & Day-30 Principal/Staff NPS Prompt (1–5 scale):** Onboarding clarity, UI ease for counsellors/accountants, trust in financial reconciliation accuracy, parent feedback quality.
- **Pass Criteria to Transition from Pilot -> Paid Production (`Go`):**
  1. `0` cross-tenant data leaks, `0` paise ledger discrepancies, `0` post-opt-out/quiet-hour communication violations.
  2. Verified improvement in lead SLA contact rate OR measurable reduction in `>30d` overdue receivables ageing validated jointly with Principal/Accountant.
  3. All required external gates (`LB-01`..`LB-05`) carry active, non-expired `EXTERNALLY_VERIFIED` status.
- **No-Go / Clean Exit (`Stop`):** Institution receives full JSON/CSV archive export; pilot fees capped as documented in agreement; synthetic rehearsal or non-renewed lead data wiped per agreed schedule.
