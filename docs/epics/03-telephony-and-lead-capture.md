# Epic 03 — Telephony (Exotel / Knowlarity / MyOperator) & Meta Lead Ads

**Feature Flag:** `ENABLE_TELEPHONY_WEBHOOKS=false`  
**Contract Stub:** `TelephonyWebhookVerifier`, `MetaLeadAdsVerifier` in `src/integrations/contracts.ts`  
**External Blocker:** `LB-01` (DPA / recording disclosure notices) and live vendor signing credentials.

## Architecture & Webhook Security
1. **Mandatory Signature Verification on Every Inbound Webhook:**
   - **Telephony (`Exotel` / `Knowlarity` / `MyOperator`):** Verify vendor HMAC signature or mutual-secret header (`X-Exotel-Signature` / provider header via `timingSafeEqual`) against `rawBody` before logging missed calls or call outcomes.
   - **Meta Lead Ads (`X-Hub-Signature-256`):** Support Facebook webhook verification challenge (`GET` hub.verify_token) and validate `sha256=<hex>` `X-Hub-Signature-256` against the raw POST payload using app secret before queuing lead ingestion.
2. **Canonical Deduplication & Attribution Integrity:**
   - Incoming missed-call or ad-form phone numbers normalize through `normalizeIndianMobile` (`/^[6-9]\d{9}$/`) so duplicate enquiries inside an institute create follow-up timeline interactions or surface cleanly rather than spawning duplicate student records.
3. **Privacy-Safe Storage:**
   - Never expose third-party call recording URLs publicly; proxy/sign access only for authorized branch staff with RBAC permission (`leads:view` / `tasks:work`) and redact credentials from logs.
