# EduYield Phase 3 — P1 Architecture Design Notes & Integration Contracts

All capabilities documented in `docs/epics/` represent scoped **Phase 3 design specifications and feature-flagged fail-closed TypeScript interfaces** (`src/integrations/contracts.ts`). None connect to live production payment gateways, Meta BSPs, TRAI DLT aggregators, telephony dialers, or GST billing ledgers until their corresponding external launch blockers in [`docs/LAUNCH_BLOCKERS.md`](../LAUNCH_BLOCKERS.md) are signed off and explicitly enabled via environment flags.

| # | Epic Design Document | Feature Flag (Default Off) | Blocking External Dependency (`LAUNCH_BLOCKERS.md`) |
| --- | --- | --- | --- |
| 01 | [Payment Gateway Adapter (Razorpay / Cashfree)](./01-payment-gateway.md) | `ENABLE_PAYMENT_WEBHOOKS=false` | `LB-03` (Merchant KYC & direct school settlement) |
| 02 | [WhatsApp BSP & TRAI DLT SMS Messaging](./02-messaging-adapters.md) | `ENABLE_MESSAGING_ADAPTER=false` | `LB-05` (Meta BSP, DLT Entity & approved templates) |
| 03 | [Telephony & Meta Lead Ads Ingestion](./03-telephony-and-lead-capture.md) | `ENABLE_TELEPHONY_WEBHOOKS=false` | Signed DPA (`LB-01`), webhook signing secrets |
| 04 | [Durable Background Job Queue (`pg-boss`)](./04-durable-job-queue.md) | `ENABLE_PG_BOSS_QUEUE=false` | Approved `pg` + `pg-boss` packages (`Rule 7`) & live Postgres |
| 05 | [Extended Admissions Stages & Manager Approval](./05-admissions-lifecycle-approvals.md) | `ENABLE_EXTENDED_PIPELINE=false` | School pilot workflow validation |
| 06 | [Parent Portal Server-Side PDF Receipts](./06-parent-portal-pdf-receipts.md) | `ENABLE_PDF_RECEIPTS=false` | `LB-03` (for live Pay Now links), approved PDF renderer |
| 07 | [B2B SaaS & Retainer GST Billing (Design Only)](./07-b2b-billing-gst.md) | `ENABLE_B2B_BILLING=false` | `LB-04` (Chartered Accountant GST/TDS sign-off) |
| 08 | [Super Admin Time-Limited Approved Impersonation](./08-super-admin-impersonation.md) | `ENABLE_SUPPORT_IMPERSONATION=false` | Customer DPA & written approval workflow (`LB-01`) |
