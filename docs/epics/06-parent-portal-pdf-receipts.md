# Epic 06 — Parent Self-Service Portal PDF Receipts & Post-Gateway Pay Now Links

**Feature Flag:** `ENABLE_PDF_RECEIPTS=false`  
**Contract Stub:** `ReceiptPdfRenderer` in `src/integrations/contracts.ts`  
**Dependency:** Complete [Epic 01](./01-payment-gateway.md) & `LB-03` before surfacing live **Pay Now** links.

## Design Overview
1. **Server-Side Official PDF Receipt Generation:**
   - Render tamper-evident PDF receipts exclusively on the backend (using an approved PDF library added via Rule 7 when scheduled), sourcing immutable receipt records, integer-paise amounts, GSTIN/institution letterhead metadata, and verification badge (`Gateway Webhook Verified` vs `Manual School Entry`).
   - Enforce strict parent/guardian session & `linkedStudentIds` authorization before streaming PDF bytes with `Cache-Control: no-store` and `Content-Disposition: attachment`.
2. **Low-Bandwidth & Indian Mobile Compatibility:**
   - Keep receipt PDF payloads compact (`< 40 KB`, embedded fonts minimal) for budget Android devices on 3G/4G networks.
3. **Pay Now Hosted Link Sequence:**
   - Only when `ENABLE_PAYMENT_WEBHOOKS=true` AND an institution has completed direct-settlement KYC (`LB-03`), expose `"Pay Due Installment"` button calling `createPaymentIntent` -> Razorpay/Cashfree hosted link (`Epic 01`).
