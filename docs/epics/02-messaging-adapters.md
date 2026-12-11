# Epic 02 — Unified Communication Centre (WhatsApp BSP & TRAI DLT SMS)

**Feature Flag:** `ENABLE_MESSAGING_ADAPTER=false`  
**Contract Stub:** `MessagingAdapter`, `WhatsAppBspAdapter`, `DltSmsAdapter` in `src/integrations/contracts.ts`  
**External Blocker:** `LB-05` (Meta Business Verification, BSP onboarding, TRAI DLT Principal Entity + headers + approved template IDs).

## Architecture & Fail-Closed Guardrails
1. **Preserve Existing Policy Gate (`src/utils/commsEngine.ts`):**
   - Every outbound dispatch **must** pass `evaluateOutboundDispatch` before any provider HTTP call: verified institution template status, rendered variable completeness, guardian opt-in, quiet hours (`21:00–07:59 IST`), daily frequency caps, and zero prohibited harassment/shaming language.
2. **Strict Approved Template Enforcement in Production:**
   - Both WhatsApp BSP and DLT SMS adapters validate a non-empty, institution-approved **provider template ID / DLT Template ID** (`approvedTemplateId` + DLT `principalEntityId`).
   - Any free-form / unregistered template dispatch in production is rejected cleanly (`UNAPPROVED_TEMPLATE`) without touching vendor APIs.
3. **Consent, Suppression & Delivery Webhooks:**
   - Official webhook status callbacks (`sent`, `delivered`, `read`, `failed`) must verify provider signatures and update immutable communication logs, automatically honoring opt-out keywords (`STOP` / `UNSUBSCRIBE`) on consent records.
4. **No Unofficial Automation:**
   - Explicitly bans WhatsApp Web scraping, SIM-box automation, or purchased contact lists. Supports English and Hindi templates initially with extensible `locale` keys.
