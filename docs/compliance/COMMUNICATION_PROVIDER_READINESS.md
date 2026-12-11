# EduYield Communication Provider & Telecom Readiness (`LB-05`)

> **ZERO UNSOLICITED OUTREACH GUARANTEE:** EduYield does **not** use unofficial WhatsApp automation, personal SIM relays, scraped databases, or unapproved SMS headers. Every outbound communication transport stays fail-closed (`ENABLE_MESSAGING_ADAPTER=false`) until Meta Business Verification, official BSP onboarding, TRAI DLT Principal Entity registration, and Email SPF/DKIM verification are completed and recorded under `LB-05`.

## 1. Multi-Channel Adapter & Policy Controls Implemented

| Channel | Technical Module | Safeguards Enforced Before Dispatch | Approval Status Field |
|---|---|---|---|
| **Official WhatsApp Business** | `ConfiguredMessagingAdapter` (`src/integrations/adapters.ts`) + `evaluateOutboundDispatch()` (`src/utils/commsEngine.ts`) | Approved BSP template ID (`approvedTemplateId`), explicit `whatsappOptIn`, `guardianVerifiedForMinor`, zero channel opt-out, zero Principal Hold (`holdSensitive`) / dispute (`disputed`), daily cap, quiet hours `21:00–07:59 IST` | `CommsChannelConfig.whatsappWabaId` + `metaBusinessVerified` |
| **TRAI DLT SMS** | `ConfiguredMessagingAdapter` + `evaluateOutboundDispatch()` | Approved `dltTemplateId` match, explicit `smsOptIn`, zero opt-out/hold/dispute, quiet hours `21:00–07:59 IST`, respectful institutional templates (English & Hindi) | `CommsChannelConfig.traiDltPrincipalEntityId` + `smsHeader` |
| **Transactional Email** | `ConfiguredEmailAdapter` (`src/integrations/emailAdapter.ts`) + `POST /api/tenants/:id/comms/test-email` | Requires `ENABLE_MESSAGING_ADAPTER=true` + verified sender domain (`VERIFIED_EMAIL_DOMAIN` matches `EMAIL_FROM_ADDRESS`), suppresses disputed/hold & non-transactional opt-outs and quiet hours; sandbox tested via `EMAIL_SANDBOX_MODE=true` | `CommsChannelConfig.verifiedEmailDomain` + `emailFromAddress` |
| **Official Telephony** | `ConfiguredTelephonyWebhookVerifier` + `POST /api/webhooks/telephony/events` | HMAC-SHA256 webhook signature check (`ENABLE_TELEPHONY_WEBHOOKS`), idempotent call-log recording tied to `instituteId` & `leadId` | Disabled until `ENABLE_TELEPHONY_WEBHOOKS=true` & webhook secret configured |
| **Inbound Reply & Auto Opt-Out** | `POST /api/webhooks/messaging/inbound` (`verifyMetaHubSignature256`) | Verifies `x-hub-signature-256` over raw body; automatically applies opt-out on keywords (`STOP`, `UNSUBSCRIBE`, `OPTOUT`, `CANCEL`); idempotent replay dedupe | Active only when `ENABLE_MESSAGING_ADAPTER=true` & `META_APP_SECRET` set |
| **Scheduled Retries & Queuing** | `InMemoryDurableJobQueue` / Postgres `pg-boss` wrapper (`src/utils/durableJobQueue.ts`) | Singleton idempotency keys, max retry limit (`3`), dead-letter state (`dead_letter`) | Gated by `ENABLE_PG_BOSS_QUEUE=true` |

---

## 2. External Registration Checklist (`LB-05`)

1. **Meta Business Verification:** Verify legal business entity documents (GST/Incorporation/Bank) on Meta Business Manager; onboard official WhatsApp BSP (e.g., Interakt, Gupshup, Wati, Kaleyra, Route Mobile) under Institution or authorized BSP WABA setup.
2. **WhatsApp Template Approvals:** Submit transactional & utility bilingual templates (admission enquiry ack, counselling confirmation, due reminder, official payment receipt) for Meta review — zero coercive or child-targeted templates.
3. **TRAI DLT Principal Entity Registration:** Register EduYield / Customer School as Principal Entity on Jio/Airtel/Vodafone/BSNL DLT portal; register PE-TM chain, 6-char SMS Headers (PEID-linked), and template IDs matching `APPROVED_TEMPLATES`.
4. **Email Authentication:** Configure custom domain DNS SPF, DKIM, and DMARC (`p=quarantine`/`reject` recommended) on AWS SES / Postmark / Resend before sending non-sandbox guardian emails.
5. **Verification:** Attach BSP approval screenshots, DLT Entity IDs, and template lists in `EXTERNAL_APPROVAL_REGISTER.md` under `LB-05` before toggling `ENABLE_MESSAGING_ADAPTER=true`.
