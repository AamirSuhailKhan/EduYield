# EduYield — Third-Party Integrations & Adapter Plan

## 1. Current Integration Inventory

| Integration | Purpose | Current State | Activation Gate |
| --- | --- | --- | --- |
| **Firebase Auth & Firestore** | Identity & tenant database | **Configured via env vars** (empty by default; demo runs offline) | Dedicated staging/prod Firebase project + verified emulator smoke test |
| **Google Gemini API (`@google/genai`)** | Tone check, reply draft, call summary, weekly digest | **Coded & disabled (`ENABLE_AI=false`)** | `GEMINI_API_KEY`, supported `GEMINI_MODEL`, processor DPA, privacy review |
| **Razorpay / Cashfree Webhooks** | Direct-to-school fee verification & receipts | **Signature verifier coded & disabled (`ENABLE_PAYMENT_WEBHOOKS=false`)** | Institution merchant KYC, `RAZORPAY_WEBHOOK_SECRET`, Admin SDK ledger persistence |
| **WhatsApp Business API (BSP)** | Minute-0 welcome, demo reminders, fee cadences | **Fail-closed Policy & Template Gate Coded (`src/utils/commsEngine.ts`)** (draft templates only; no live BSP transport) | Meta Business Verification, official BSP (Interakt/AiSensy/Gupshup), opt-in store |
| **SMS (TRAI / DLT)** | Fallback reminders & OTPs | **Fail-closed Policy & Template Gate Coded (`src/utils/commsEngine.ts`)** (no live DLT transport) | DLT Principal Entity + header + template approvals |
| **Cloud Telephony** | Click-to-call, virtual missed-call capture, consent call recording | **Not implemented** (consent & quiet-hour checks active) | Exotel/Knowlarity/MyOperator account, consent announcement |
| **Lead Capture Webhooks** | Meta Lead Ads, Google Ads, website enquiry forms | **Not implemented** | Signed webhook endpoints + tenant routing key + dedupe queue |
| **Google Sheets / XLSX / Tally / ERPs** | Two-way sync & accounting exports | **CSV import & formula-safe CSV export implemented**; XLSX/Sheets/Tally missing | Client authorization & integration adapter phase |

---

## 2. Adapter Safety Standards
1. **No Unofficial Automation:** Never automate personal WhatsApp Web sessions, scrape portals, or use purchased contact lists.
2. **Pre-Dispatch Policy Gate:** Every outbound adapter (`WhatsApp`, `SMS`, `Voice`) must pass `canContactParent()` + persisted `optOut` check + `holdSensitive` check before hitting an external provider API.
3. **Signed Webhooks Only:** All inbound webhooks (payments, Meta leads, WhatsApp delivery callbacks) must verify provider signatures/tokens and deduplicate by `idempotencyKey`.
