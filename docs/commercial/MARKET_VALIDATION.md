# EduYield Market & Pricing Validation Framework (`LB-06`)

> **INTEGRITY RULE — ZERO FABRICATED RESEARCH:** As noted in `docs/PROJECT_AUDIT.md`, the referenced EduYield Deep Research report is not present in this repository. Accordingly, this document contains **zero** invented TAM numbers, **zero** fabricated customer interviews, and **zero** guessed competitor prices. Every blank cell below must be filled strictly from primary field research with timestamped notes or cited public sources.

---

## 1. Customer Discovery Questionnaire (School & Coaching Leaders)

Conduct at least **10–15 structured interviews** across target K-12 private schools, NEET/JEE/state coaching institutes, and vocational academies before locking GTM claims:

1. **Institution Profile:** City tier (`Tier 1 / 2 / 3`), annual active student strength, branches, fee range, current ERP/CRM tools in use.
2. **Admissions Leakage:** Roughly how many enquiries arrive monthly per channel (walk-in, Meta Lead Ads, Justdial/Sulekha, calls, website)? Who responds, and within how many minutes/hours?
3. **Follow-Up Consistency:** What percentage of leads receive `>= 3` documented follow-ups before dropping off? Where do enquiry spreadsheets or counsellor diaries break down?
4. **Fee Collection Friction:** What share of term tuition is collected on or before due date vs. 15–60 days overdue? Which reminders work without harming parent goodwill?
5. **Managed Operations vs. Pure SaaS:** Would you prefer in-house staff using clean software (`SaaS-only`) or an assisted/managed revenue desk (`SaaS + Trained Counsellor/Collector`)?
6. **Budget & Buying Authority:** Who approves software/RevOps spend (Trustee, Owner, Principal, Finance Head)? What monthly fee structure matches budget comfort (flat monthly retainer vs. fixed base + verified collection/seat performance)?
7. **Trust & DPDP Sensitivity:** What concerns exist regarding external vendors handling parent mobile numbers and minor student names? Would direct institution bank settlement (no pooled funds) be mandatory?

---

## 2. Competitor Comparison Matrix *(Shell — Populate From Public Docs / Verified Demos Only)*

| Competitor / Alternative | Category | Publicly Listed Pricing / Model | Core Strengths | Observed Limitations in RevOps / Fee Recovery | Primary Source URL / Demo Date |
|---|---|---|---|---|---|
| **Manual Excel / Google Sheets + Personal WhatsApp** | Status Quo | `Rs. 0` software (high hidden counsellor & fee leakage cost) | Zero setup friction | Duplicate phones, no SLA queue, no DLT compliance, no audit trail | `[Primary Interviews Pending]` |
| **NoPaperForms / Meritto** | Education CRM | `[Citation Required]` | Lead capture & application portals | `[Validate post-enrollment fee desk depth via verified demo]` | `[Public URL / Demo Date Required]` |
| **LeadSquared Education** | Horizontal CRM | `[Citation Required]` | Mature automation workflows | `[Validate Indian K-12 fee instalment & parent portal fit]` | `[Public URL / Demo Date Required]` |
| **Entab / Fedena / Teachmint / MyClassCampus** | School ERP | `[Citation Required]` | Attendance, timetable, exam LMS + basic fees | `[Validate proactive missed-enquiry & overdue call/WhatsApp recovery cadence]` | `[Public URL / Demo Date Required]` |
| **In-House Telecalling Team** | Human Ops | `[Salary benchmarks — verify city-wise]` | Direct institutional context | Lacks unified CRM+Fee Ledger guardrails, strict quiet-hours, audit trail | `[Primary Interviews Pending]` |

---

## 3. Pricing Validation Questionnaire

Test reaction during discovery interviews using **non-leading Van Westendorp / tiered anchors** *(do not treat starter `.env`/landing copy numbers as validated market WTP)*:
1. At what monthly price would EduYield feel **too expensive** to consider?
2. At what monthly price would it feel **expensive, yet worth evaluating**?
3. At what monthly price would it feel like a **bargain / great value**?
4. At what monthly price would it feel **too cheap to trust** with student admissions and fee data?
5. Compare preference across: **(A)** Pure SaaS software fee per branch vs. **(B)** Base platform retainer + per-enrolled-seat or verified-overdue-recovery fee (strictly excluding normal scheduled timely fee collections from "incremental" outcome billing).

---

## 4. Permission-Based Admissions Audit Template *(Run With Written Consent Only)*

| Metric Observed (During Authorized 7-Day Mystery/Log Audit) | Target Institution Name | Sample Size (`N`) | Measured Median Result | Benchmark Target *(Internal Goal)* |
|---|---|---|---|---|
| **First Response Time (Inquiry -> First Human/Approved Ack)** | `[Consent Signed Only]` | `[N]` | `[HH:MM]` | `[TBD post discovery]` |
| **Duplicate Unmerged Enquiries in Spreadsheets** | `[Consent Signed Only]` | `[N]` | `[Count / %]` | |
| **Unfollowed Leads (>48h Since Last Touch, Non-Enrolled)** | `[Consent Signed Only]` | `[N]` | `[Count / %]` | |
| **Counselling Show-Up Rate (`Scheduled` vs. `Completed`)** | `[Consent Signed Only]` | `[N]` | `[%]` | |

---

## 5. Fee Operations Audit Template *(Consent Required — Synthetic Sample Preferred Until LB-01/LB-02)*

| Fee Operations Metric | Measured Period | Opening Receivables (`INR`) | On-Time Collection (`%`) | >30d Overdue Share (`%`) | Reconciliation Exceptions | Primary Friction Note |
|---|---|---|---|---|---|---|
| `[School Name]` | `[Academic Term]` | `[Amount]` | `[%]` | `[%]` | `[Count]` | `[Wait-time / receipt confusion / unverified UPI screenshots]` |

---

## 6. Market Sizing Worksheet *(Bottom-Up — No Unverified Top-Down Claims)*

```text
Bottom-Up Serviceable Obtainable Market (SOM) Worksheet:
1. Target Geography Scope (Initial 12 Months): [e.g., Specific City Clusters — Unfilled]
2. Verified Count of Addressable Private Schools + Coaching Centers in Cluster: [Source Required]
3. Realistic Year-1 Qualified Pipeline Conversion Rate: [Validated Post LB-07 Pilot]
4. Blended Verified Monthly Contract Value (MCV): [Validated Post Pricing Survey]
5. Year-1 Bottom-Up ARR Potential = (# Target Customers) x (Validated MCV x 12) = [Pending Evidence]
```

---

## 7. Customer Segmentation & Ideal Customer Profile (ICP) Hypothesis *(To Validate)*

| Segment | Student Strength | Estimated Willingness-to-Pay Fit | Pain Severity Hypothesis | Priority Hypothesis |
|---|---|---|---|---|
| **Independent K-12 CBSE/ICSE Schools (Single/Dual Campus)** | `400–2,000` students | High if ERP lacks admissions/fee recovery workflows | Admissions seasonality + term overdue ageing | **Tier-1 ICP Hypothesis** |
| **Regional NEET/JEE/Foundation Coaching Institutes** | `250–1,500` students | High sensitivity to missed walk-ins & EMI drop-offs | High cost-per-lead wasted via slow counsellor follow-up | **Tier-1 ICP Hypothesis** |
| **Skill / Test-Prep Chains (Multi-Center)** | `1,000+` across branches | Strong fit for branch isolation & HQ revenue visibility | Fragmented branch reporting | **Tier-2 ICP Hypothesis** |
| **Micro Coaching / Single-Tutor Tuitions (`<100` students)** | `<100` students | Low software budget; Excel sufficient | Low SaaS unit economics | **Non-ICP** |

---

## 8 & 9. Primary Customer Feedback & Evidence Citation Register *(Empty Until Field Work)*

| Evidence ID | Date | Source Type (`Interview` / `Audit` / `Public Report`) | Organization / Citation URL | Key Verified Finding (Verbatim / Measured) | Impact on Product / Pricing | Owner |
|---|---|---|---|---|---|---|
| `EV-001` | *(Empty)* | | | *(Must be filled with real primary interview or cited source before closing LB-06)* | | Founder |
