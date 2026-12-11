# Epic 01 — Payment Gateway Integration (Razorpay / Cashfree)

**Feature Flag:** `ENABLE_PAYMENT_WEBHOOKS=false` (plus `PAYMENT_PROVIDER=disabled|razorpay|cashfree`)  
**Contract Stub:** `PaymentGatewayAdapter` in `src/integrations/contracts.ts`  
**External Blocker:** `LB-03` (Direct merchant KYC into institution's bank account — EduYield must never act as a pooled-funds aggregator).

## Architecture & Security Design
1. **Hosted Payment Links & Server Verification Only:**
   - Generate hosted payment links tied to immutable `PaymentIntentRecord` entries (`amountPaise > 0`, integer INR paise only). Never store card PAN, CVV, or UPI credentials inside EduYield.
   - Never treat a browser redirect URL as proof of payment; ledger receipts transition to `verified` only via server-to-server status verification or HMAC-authenticated webhooks.
2. **Isolated Raw-Body Webhook Verification (`express.raw`):**
   - Gateway webhook routes (`/api/webhooks/razorpay`, future `/api/webhooks/cashfree`) verify the raw request byte buffer (`Buffer`) with constant-time HMAC-SHA256 signature validation (`verifyHmacSha256Signature`) before JSON parsing or business execution.
   - Reject unverified signatures (`401`) and invalid payloads (`400`).
3. **Idempotency & Replay Protection:**
   - Every webhook payload derives an immutable `provider:eventId` key stored in `webhook_events` (`UNIQUE (provider, idempotency_key)` in `001_initial_schema.sql`). Duplicate deliveries return HTTP `202` with `duplicate: true` without double-crediting `paid_paise`.
4. **Settlement & UTR Reconciliation:**
   - Track distinct lifecycle states: `initiated -> pending -> verified -> reconciled` (`failed` / `refunded` preserved cleanly via additive ledger adjustments).
   - Store provider settlement batch IDs and UTR numbers alongside daily reconciliation jobs flagging mismatches for manual Accountant review.
