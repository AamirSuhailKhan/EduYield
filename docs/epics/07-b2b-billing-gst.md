# Epic 07 — B2B SaaS & Managed Retainer Billing (Design Only)

**Feature Flag:** `ENABLE_B2B_BILLING=false`  
**Contract Stub:** `B2BBillingQuoteCalculator` in `src/integrations/contracts.ts`  
**Mandatory Blocker:** `LB-04` (Qualified Chartered Accountant review of GST HSN/SAC classification, RCM, TDS withholding, and e-invoicing thresholds). **Do NOT emit live B2B tax invoices in code prior to CA sign-off.**

## Design Specification
1. **Strict Separation from Institution Tuition Collections:**
   - EduYield's own SaaS/managed-service billing (`subscriptions` / `saas_invoices`) must use dedicated merchant accounts completely isolated from student tuition accounts and school settlement webhooks.
2. **Proration, Metering & GST Computation Architecture (Design Only):**
   - Represent all subscription retainers, per-branch charges, usage charges, and tax breakdowns in integer paise (`subtotalPaise`, `cgstPaise`, `sgstPaise`, `igstPaise`, `tdsReceivablePaise`, `totalPaise`).
   - Compute deterministic day-prorated plan upgrade quotes without mutating prior issued invoice records (use GST-compliant Credit/Debit Notes rather than editing finalized invoices).
   - Server-side GST PDF generation triggers only once SAC codes (educational SaaS vs managed ops) and supplier state/place-of-supply logic are approved in writing under `LB-04`.
