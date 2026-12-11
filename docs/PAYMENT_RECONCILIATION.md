# EduYield — Payment Architecture & Reconciliation Specification

## 1. Settlement Principle (Zero Custody)
EduYield **never** holds, pools, or settles parent fee funds in its own bank account. All digital payments (UPI, Payment Links, Cards, NetBanking, UPI AutoPay) must settle directly into the educational institution's own verified merchant bank account via an authorized Indian payment aggregator/gateway (e.g., Razorpay or Cashfree).

---

## 2. Transaction Lifecycle States

| Status | Meaning | Permitted Transition |
| --- | --- | --- |
| `initiated` | Hosted payment link/order created on gateway | -> `pending`, `failed` |
| `pending` | Parent opened checkout or manual UTR logged awaiting bank match | -> `verified`, `failed`, `mismatch` |
| `verified` | Server-verified gateway webhook / API capture confirmed | -> `reconciled`, `refunded` |
| `mismatch` | UTR/cheque/amount discrepancy flagged during manual or statement review | -> `reconciled` (after correction/adjustment), `failed` |
| `refunded` | Authorized refund confirmed by gateway/bank | Terminal (creates negative adjustment entry) |
| `reconciled` | Matched to settlement payout / verified bank statement | Terminal |

**Rule:** Never mark a payment `verified` or `reconciled` based on browser redirect parameters alone.

---

## 3. Current Implementation vs. Target Production Flow

### Implemented Today (Manual Pilot)
- Integer-paise precision (`asPaise`, `computePaymentPatch`, `computeConcessionPatch`) rejects overpayments, negative numbers, and >2 decimal places.
- Manual payment entry requires an actual reference string; generates `SHA-256(uid|instituteId|NORMALIZED_REF)` to reject duplicate references transactionally in Firestore (`recordManualPayment`).
- Firestore rule (`validPaymentUpdate`) enforces atomic receipt creation in `institutes/{id}/payments/{paymentId}` and forbids receipt tampering or deletion.
- UI displays manual receipts clearly labeled `"pending verification"` and provides a manual reconciliation review dialog (`Matched` / `Pending` / `Mismatch`) logged to `interactions`.
- Express server provides `POST /api/webhooks/razorpay` (disabled by default via `ENABLE_PAYMENT_WEBHOOKS=false`) with constant-time HMAC-SHA256 verification (`verifyHmacSha256Signature`) and payload parsing (`parseRazorpayWebhookPayload`).

### Required Before Live Gateway Activation (P0/P1)
1. **Server-Side Persistence (`Admin SDK`):** Wire verified `POST /api/webhooks/razorpay` events inside a server-side DB transaction that checks `webhookEvents/{idempotencyKey}` and atomically credits `feeAccounts`, writes `ledgerEntries` + `payments`, and handles `payment.failed` / `refund.processed`.
2. **Active Status Verification Polling:** Add fallback server polling (`GET /v1/payments/{id}`) for payments stuck in `pending` if webhooks are delayed.
3. **Bank Statement CSV Reconciliation:** Build statement-import parser matching UTR/reference numbers from NEFT/IMPS/direct UPI transfers against `Pending` / `Mismatch` fee accounts.
4. **Sandbox Integration Tests:** Verify `payment.captured`, duplicate webhook replay, signature mismatch (`401`), partial installment payment, and refund reversal against Razorpay Test Mode before live keys are permitted.
