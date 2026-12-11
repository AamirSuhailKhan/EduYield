# EduYield — External Launch Blockers (Non-Code & Third-Party Gates)

> **Compliance Boundary Rule:** Software safeguards in this repository **do not confer legal compliance** and must never be treated as approved sign-off. Every item below requires explicit external execution, registration, or qualified professional review before production onboarding of real student, guardian, or institutional financial data.

| ID | Category | Blocker Description | Owner | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| **LB-01** | Legal & Privacy | DPDP Act counsel sign-off on Data Processing Agreement (`DPA`), Data Fiduciary (`Institution`) vs. Data Processor (`EduYield`) roles, verifiable parental consent for students under 18, and retention schedule balancing 8-year statutory financial records against unconverted lead purge. | | | `open` |
| **LB-02** | Security & Incident | Formal CERT-In & DPDP breach-notification SLA review, designated Grievance Officer / legal escalation contacts, and off-box disaster restore sign-off. | | | `open` |
| **LB-03** | Financial & RBI | Razorpay or Cashfree merchant KYC completion verifying **direct settlement into the institution's bank account** (zero pooled-funds / payment-aggregator custody by EduYield). | | | `open` |
| **LB-04** | Tax & Accounting | Chartered Accountant validation of GST invoicing, SaaS retainer vs. outcome-fee tax treatment, and TDS workflows before generating live B2B invoices. | | | `open` |
| **LB-05** | Telecom & Messaging | Meta Business Verification, official WhatsApp BSP onboarding & approved template IDs, plus TRAI DLT Principal Entity, headers, and template registration. | | | `open` |
| **LB-06** | Market Research | Supply the missing **Completed EduYield Deep Research report** or replace unverified market/competitor pricing assumptions with primary cited research. | | | `open` |
| **LB-07** | Commercial Pilots | Execute founder discovery interviews, 20 mystery-shop audits, and first controlled 30-day paid pilots using [`docs/PILOT_TEMPLATES.md`](./PILOT_TEMPLATES.md). | | | `open` |
