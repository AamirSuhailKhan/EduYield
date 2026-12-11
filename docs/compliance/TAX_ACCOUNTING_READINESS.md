# EduYield Tax, GST & Accounting Readiness (`LB-04`)

> **CHARTERED ACCOUNTANT SIGN-OFF MANDATORY:** Code in `src/utils/b2bBillingEngine.ts` and `src/utils/pdfReceipt.ts` enforces strict fail-closed separation between **EduYield B2B revenue** (`EDUYIELD_B2B_REVENUE_ONLY`) and **institution student tuition collections**, and labels all generated B2B billing outputs as `'DRAFT_REQUIRES_CA_APPROVAL'` until `LB-04` is verified by a qualified Indian Chartered Accountant and `ENABLE_B2B_BILLING=true`.

## 1. Implemented Accounting & Tax Preparation Features

| Component | Technical File & Route | Functional Scope | Guardrail |
|---|---|---|---|
| **B2B Subscription State** | `TenantSubscriptionRecord` (`GET/PUT /api/tenants/:id/subscription`) | Stores `planCode` (`PILOT_STARTER`, `GROWTH_DESK`, `ENTERPRISE_MULTI`), `billingCycle`, `retainerInr`, and lifecycle `status` | Subscription ledger isolated from school student fee accounts |
| **Provisional Prorated GST Quote** | `computeB2bGstQuoteDesignOnly()` (`POST /api/tenants/:id/subscription/quote`) | Integer-paise prorated retainer calculation, intra-state CGST+SGST (9%+9%) vs. inter-state IGST (18%), optional TDS Sec 194J display | Disabled by default (`503` when `ENABLE_B2B_BILLING=false`) |
| **Invoice Draft Builder (Retainer + Outcome Fees)** | `buildB2bInvoiceDraftDesignOnly()` (`POST /api/tenants/:id/billing/drafts`, `GET .../billing/drafts`) | Combines monthly `retainerPaise` + verified `outcomeFeePaise`, configurable `sacCode` (default `998314`), configurable GST %, `issuerGstin`, `recipientGstin`, and TDS (`NONE`, `194J` 10%, `194C` 2%) | Automatically stamped `DRAFT_REQUIRES_CA_APPROVAL`; requesting `issueOfficialTaxInvoice: true` returns `403 LAUNCH_GATE_BLOCKED` until `LB-04` = `EXTERNALLY_VERIFIED` |
| **Credit Notes** | `buildB2bCreditNoteDesignOnly()` (`POST /api/tenants/:id/billing/credit-notes`) | Links credit adjustment to original `invoiceDraftId` in integer paise with mandatory reason audit trail and proportional GST calculation | Provisional status until `LB-04` verified |
| **Formula-Safe Accounting Export** | `exportB2bAccountingCsv()` (`GET /api/tenants/:id/billing/export.csv`) | Exports combined `INVOICE_DRAFT` and `CREDIT_NOTE` rows separating retainer, outcome fee, CGST, SGST, IGST, TDS section/amount, and net payable | Neutralizes spreadsheet formulas (`=`, `+`, `-`, `@`, tab, CR) via `escapeCsvCell()` |

---

## 2. Chartered Accountant Validation Questions (`LB-04`)

1. Confirm EduYield entity GST registration obligation (turnover threshold vs. mandatory inter-state SaaS/e-commerce provisions under Section 24 of CGST Act).
2. Confirm exact **SAC code** classification (`998314` / `9982` / `9985`) separately for:
   - Software SaaS workspace subscription retainer
   - Managed admission/fee operations retainer
   - Verified admission/collection outcome fees
3. Confirm whether any bundled educational support services qualify for GST exemptions (almost certainly B2B SaaS/managed service to an educational trust is taxable at standard 18% GST — requires CA ruling).
4. Confirm Section **194J** (10% technical/professional services) vs. Section **194C** (1%/2% contractual) TDS applicability for schools/societies deducting TDS at payment time, and credit-note/GST adjustment mechanics under Section 34 of CGST Act.
5. Verify separation of institutional student fee receipts from EduYield SaaS payouts so EduYield revenue never commingles with school tuition receipts on accounting ledgers.
