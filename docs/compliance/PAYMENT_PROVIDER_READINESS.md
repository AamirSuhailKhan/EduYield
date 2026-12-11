# EduYield Payment Infrastructure & Settlement Readiness (`LB-03`)

> **ZERO CUSTODY GUARANTEE:** EduYield does **not** hold, pool, or settle student tuition funds in an operator bank account or digital wallet. Online collections must route directly from an RBI-authorized Payment Aggregator (Razorpay or Cashfree) to each onboarded educational institution's own verified merchant settlement account.

## 1. Implemented Payment Controls & Architecture

| Capability | Technical Implementation (`src/integrations/*`, `src/server/app.ts`, `src/utils/*`) | Fail-Closed Guardrail |
|---|---|---|
| **Institution-Specific Merchant Metadata** | `MerchantPaymentConfig` in `src/utils/tenantEngine.ts` + `PUT /api/tenants/:instituteId/integrations/payment-config` stores `provider` (`razorpay` / `cashfree`), `merchantId`, masked `settlementAccountLast4` (4 digits only), `accountHolderName`, `sandboxMode`, and `directSettlementVerified` | Non-sandbox (`sandboxMode: false`) configuration returns `403 LAUNCH_GATE_BLOCKED` unless `LB-03` = `EXTERNALLY_VERIFIED` |
| **Hosted Payment Links** | `ConfiguredPaymentGatewayAdapter.createHostedPaymentLink()` creates provider-hosted checkout URLs (`short_url` / Cashfree `link_url`); never handles raw card PANs, CVVs, or UPI PINs | `POST /payment-links` returns `503` when `ENABLE_PAYMENT_WEBHOOKS=false`, or `403 LAUNCH_GATE_BLOCKED` unless `LB-03` is `EXTERNALLY_VERIFIED` (or `PAYMENT_SANDBOX_MODE=true` for sandbox testing) |
| **Raw-Body HMAC Signature Verification** | `verifyHmacSha256Signature()` using `timingSafeEqual` against unparsed raw request `Buffer` (`req.rawBody`) | Rejects missing/mismatched `x-razorpay-signature` headers with `401` |
| **Webhook Idempotency & Replay Safety** | `webhookIdempotency` set (`payment:razorpay:<providerPaymentId>`) in `TenantDataStore` prevents double-crediting across webhook retries | Duplicate events return idempotent status with zero double ledger mutation |
| **Integer-Paise Arithmetic** | `asPaise()` validates finite integer paise amounts on fee balances, payment intents, receipts, refunds, and settlements | Floating-point rupee arithmetic rejected |
| **Settlement & UTR Reconciliation** | `recordSettlementReconciliation()` matches a gateway bank UTR batch in exact paise against verified receipt totals and flags exceptions (`matched` vs. `exception`) | Exceptions preserved in immutable reconciliation & audit log |
| **Refund State Management** | `recordRefund()` validates positive `amount <= paidAmount` and unique reversal reference; `PATCH /api/tenants/:instituteId/refunds/:refundId` (`transitionRefundStatus`) enforces forward states (`requested -> processed | failed`) | Requires `fees:refund_approve` RBAC permission; reverse transitions blocked |
| **Official Receipt PDF** | `OfficialReceiptPdfRenderer` generates compact `< 4 KB` `%PDF-1.4` receipts (`Cache-Control: no-store`) strictly distinguishing verified gateway payments from manual recordings | Strictly gated behind `ENABLE_PDF_RECEIPTS=true` and `parent:self_view` student isolation |

---

## 2. Mandatory Pre-Live Activation Steps (`LB-03` Sign-Off Criteria)

1. Verify `LB-01` and `LB-02` are marked `EXTERNALLY_VERIFIED` (dependency check enforced in `launchGateRegistry.ts`).
2. Complete merchant KYC onboarding for the customer school/institute with Razorpay or Cashfree using the institution's legal entity documents and adult authorized signatories.
3. Obtain written confirmation of institution direct settlement bank account (`merchantId`, last-4 confirmation) and configure via `PUT /integrations/payment-config`.
4. Provision `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (or Cashfree equivalents) in host secrets — **never** in `.env` git files or `VITE_*` variables.
5. Complete at least one end-to-end sandbox link -> webhook verify -> UTR batch reconciliation -> PDF receipt test under `PAYMENT_SANDBOX_MODE=true`.
6. Super Admin (with MFA) records `LB-03` verification evidence and reviewer reference via `PUT /api/admin/launch-gates/LB-03` before disabling `PAYMENT_SANDBOX_MODE` for that pilot rollout.
