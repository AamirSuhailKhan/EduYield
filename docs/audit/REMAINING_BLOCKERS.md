# EduYield — Remaining Blockers & Non-Code Production Prerequisites

Software engineering controls verified in [`FINAL_READINESS_REPORT.md`](./FINAL_READINESS_REPORT.md) **do not authorize public launch or real PII processing** until every external and infrastructure item below clears:

## 1. External Legal, Financial, Telecom & Commercial Blockers (`docs/LAUNCH_BLOCKERS.md`)

All 7 items in [`LAUNCH_BLOCKERS.md`](../LAUNCH_BLOCKERS.md) remain **`status: open`**:
- **LB-01 (DPDP Act Counsel Sign-Off):** Data Processing Agreement (`DPA`), Fiduciary/Processor contract boundary, verifiable parental consent (`<18`), and 8-year financial retention vs lead purge legal sign-off.
- **LB-02 (CERT-In & Breach SLAs):** Breach notification protocol, Grievance Officer escalation details, off-box backup restore sign-off.
- **LB-03 (RBI / Payment Gateway Merchant KYC):** Razorpay or Cashfree KYC proving direct institution bank settlement (`ENABLE_PAYMENT_WEBHOOKS=false` today) + live sandbox testing.
- **LB-04 (Chartered Accountant GST & TDS Sign-Off):** Prorated GST invoice PDF issuance & TDS treatment (`ENABLE_B2B_BILLING=false` today).
- **LB-05 (Meta BSP & TRAI DLT):** Meta Business Verification, official WhatsApp BSP onboarding & approved template IDs, TRAI DLT Principal Entity/headers (`ENABLE_MESSAGING_ADAPTER=false` today).
- **LB-06 (Missing Research Source):** Supply Completed EduYield Deep Research report or cite primary competitor/pricing benchmarks.
- **LB-07 (Pilots & Ops Readiness):** Discovery interviews, 20 mystery-shop audits, onboarded/NDA-signed pilot operators, and 30-day controlled paid pilots.

## 2. Cloud Provisioning & Pre-Flag-Flip Technical Tasks

1. **Provision Live Cloud Staging:** Follow [`DEPLOY_NEON_FREE.md`](../DEPLOY_NEON_FREE.md) (`Neon ap-south-1` + `Render Free` / `Cloud Run minScale: 0` + `Firebase Spark`), add hostname to Firebase Authorized Domains, and verify live Google Sign-In popup + TOTP MFA + HTTPS `SENTRY_DSN` + timed live Postgres restore.
2. **Before Setting `ENABLE_PUBLIC_CAPTCHA=true`:** Inject Cloudflare's Turnstile interactive `<script>` widget inside `LandingPage.tsx` demo modal and permit `https://challenges.cloudflare.com` in `buildProductionCsp` (`src/server/csp.ts`).
3. **Before Setting `ENABLE_PG_BOSS_QUEUE=true`:** Schedule an authenticated worker loop or Cloud Scheduler trigger calling `claimAndRunNext` across queued tenants.
4. **Before Horizontal Scaling Beyond `maxScale: 1`:** Graduate `TenantDataStore` writes completely from snapshot caching (`Option A`) onto normalized row queries (`postgresRelationalSync.ts` `Option B`).
