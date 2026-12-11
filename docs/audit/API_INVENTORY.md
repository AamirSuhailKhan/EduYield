# EduYield — Complete HTTP API Inventory (`src/server/app.ts`)

All routes use centralized Express JSON parsing (`limit: '1mb'` with raw body buffer capture) except `/api/imports/parse-xlsx` (`express.raw` `2mb`), emit `X-Request-Id` & W3C `traceparent` headers, enforce `Cache-Control: no-store` on authenticated/sensitive routes, and apply rate limits via `RateLimitStore` (`PostgresRateLimitStore` when `DATABASE_URL` is configured).

## 1. Health, SEO, Public & Webhook Routes

| Method | Route | Auth / Signature | Rate Limit | Tested | Purpose |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | None | Yes (`smoke-production`, `serverHttp`) | Server health, environment, flags |
| `GET` | `/robots.txt` | Public | None | Yes (`auditRegressions`) | Dynamic `Host`-safe crawl policy (`Disallow: /workspace`, `/api/`) |
| `GET` | `/sitemap.xml` | Public | None | Yes (`auditRegressions`) | Dynamic `Host`-safe public sitemap |
| `POST` | `/api/public/demo-request` | Public + Honeypot + optional Turnstile (`ENABLE_PUBLIC_CAPTCHA`) | `public_demo` (`5 / 10m`, fail-closed) | Yes (`serverHttp`, Chrome E2E, `phase3`) | Record pilot demo booking |
| `POST` | `/api/webhooks/razorpay` | `x-razorpay-signature` HMAC-SHA256 (`ENABLE_PAYMENT_WEBHOOKS`) | Raw/HMAC | Yes (`webhookReplay`, `serverHttp`) | Idempotent payment capture & reconciliation |
| `POST` | `/api/webhooks/messaging/inbound` | `x-hub-signature-256` (`ENABLE_MESSAGING_ADAPTER`) | Meta App Secret | Yes (`phase3`) | Automated inbound `STOP` opt-out & reply log |
| `POST` | `/api/webhooks/telephony` | `x-telephony-signature` HMAC (`ENABLE_TELEPHONY_WEBHOOKS`) | Secret | Yes (`phase3`) | Deduplicated inbound call lead capture |
| `GET`/`POST` | `/api/webhooks/meta-leads` | Verify token (`timingSafeEqual`) / `x-hub-signature-256` (`ENABLE_META_LEAD_ADS`) | Secret | Yes (`phase3`) | Meta Lead Ads webhook challenge & ingestion |
| `POST` | `/api/imports/parse-xlsx` | `express.raw` `2mb` OpenXML | `xlsx_parse` (`30 / 15m`) | Yes (`xlsxImport.test.ts`, Chrome E2E) | Convert `.xlsx` buffer to normalized CSV/headers |

## 2. Platform Super Admin Routes (`requireSuperAdmin` — Verified Auth + MFA + Allowlist/Platform Grant)

| Method | Route | Purpose | Tested |
| --- | --- | --- | --- |
| `GET` | `/api/admin/overview` | Platform institute counts, open tickets & telemetry snapshot | Yes |
| `GET` | `/api/admin/telemetry` | Route latency histograms & recent scrubbed errors | Yes |
| `GET` | `/api/admin/demo-requests` | Inspect captured public demo requests | Yes |
| `GET` / `POST` | `/api/admin/backups` | List or create SHA-256 snapshot backup | Yes |
| `PATCH` | `/api/admin/institutes/:instituteId/status` | Suspend / activate / set offboarding mode | Yes |
| `GET` | `/api/admin/tenants/:instituteId/diagnostics` | Read-only diagnostics (`ENABLE_SUPPORT_IMPERSONATION` + active `SupportImpersonationGrant` required) | Yes |

## 3. Authenticated Workspace Bootstrap & Multi-Tenant Operations (`/api/tenants/*`)

All `/api/tenants/:instituteId/*` endpoints require a verified Firebase Bearer token (`verifyFirebaseBearerToken`), active membership, role permission check (`rbac.ts`), single-record branch scope (`BUG-AUD-02` `ensureBranchAccess`), and non-`GET` write rejection (`403`) when the institute is `suspended`/`offboarding`. Write routes are rate-limited (`120 / 60s`).

- **Tenants & Membership:** `GET /api/tenants`, `POST /api/tenants`, `POST /api/invites/accept` (`failClosed` rate limit), `GET /api/tenants/:id/workspace`, `GET /members`, `POST /invites`, `POST /members/:userId/revoke`, `PATCH /members/:userId`
- **Structure:** `GET/POST /branches`, `GET/POST /sessions`, `GET/POST /courses`, `GET/PUT /onboarding` (CAS revision checks)
- **Admissions Desk:** `GET /leads` (branch-filtered, paginated), `GET /leads/duplicates`, `POST /leads` (`409 DUPLICATE_LEAD`), `PATCH /leads/bulk-assign`, `PATCH /leads/:leadId/stage` (`409 STAGE_APPROVAL_REQUIRED` under `ENABLE_EXTENDED_STAGES`), `GET /stage-approval-requests`, `POST /leads/:leadId/stage-approval-request`, `POST /stage-approval-requests/:requestId/decide`
- **Fee Desk & Reconciliation:** `GET /fee-accounts`, `POST /fee-accounts` (`409 DUPLICATE_FEE_ACCOUNT`), `POST /fee-accounts/:accountId/payments`, `POST /concessions`, `PATCH /hold`, `POST /promise`, `PATCH /reconciliation`, `POST /refunds`, `GET/POST /installments`, `GET /payment-intents`, `POST /fee-accounts/:accountId/payment-intents`, `POST /fee-accounts/:accountId/payment-links`, `GET /reconciliation/settlements`, `POST /reconciliation/settlement-batch`
- **Imports & Tasks:** `GET/POST /imports`, `POST /imports/:jobId/rollback`, `GET/POST /tasks`, `POST /handovers`, `POST /tasks/generate-fee-reviews`, `PATCH /tasks/:taskId/complete`
- **Parent Self-Service:** `GET /parent/summary`, `GET/PUT /parent/preferences`, `POST /parent/requests`, `GET /parent/requests` (`fees:view`), `PATCH /parent/requests/:requestId`, `GET /receipts/:receiptId/pdf` (`ENABLE_PDF_RECEIPTS`, strict parent linked-student isolation)
- **Workflows, Messaging, Billing & Support:** `POST /workflows/dry-run`, `GET/POST /workflow-rules`, `GET /workflows/executions`, `POST /workflows/evaluate`, `GET/POST /jobs` & `/jobs/sweep` (`ENABLE_PG_BOSS_QUEUE`), `POST /messages/dispatch` (`ENABLE_MESSAGING_ADAPTER`), `GET/POST /support-tickets`, `PATCH /support-tickets/:ticketId`, `GET/PUT /subscription`, `POST /subscription/quote` (`ENABLE_B2B_BILLING`), `GET/POST /support-grants`, `POST /support-grants/:grantId/revoke`, `GET /impact`, `GET /audit-logs`, `POST /notes`, `GET/POST /consent`, `GET /dsar/export`, `POST /dsar/anonymize`, `POST /privacy/retention-sweep`, `GET /export-archive`
- **AI Copilot (`ENABLE_AI=false` by default, strict PII screen):** `POST /api/ai/tone-check`, `POST /api/ai/draft-reply`, `POST /api/ai/call-summary`, `POST /api/ai/weekly-digest`
