# EduYield — API Documentation

All API routes are served by `src/server/app.ts` (`createApp`, mounted by `server.ts`). Unknown `/api/*` routes return JSON `404 { "error": "API route not found" }`. Malformed JSON payloads return `400 { "error": "Invalid request body" }`.

> **Persistence Note:** `server.ts` mounts `TenantDataStore` (`src/utils/tenantEngine.ts`) backed by `JsonFileTenantPersistence` (`EDUYIELD_DATA_FILE`, defaulting to `.data/eduyield-tenants.json`), providing atomic temp-file + rename persistence across server restarts for single-node local/staging trials. Horizontal/multi-instance production scaling requires migrating the `TenantPersistenceAdapter` interface to a managed database (Firestore Admin SDK or PostgreSQL).

---

## 1. Public & Webhook Endpoints

### `GET /api/health`
Process liveness and capability flag inspection. Exposes no secrets or PII.
- **Response `200 OK`:** `{ "ok": true, "service": "EduYield Revenue Desk API", "environment": "development"|"production", "aiEnabled": boolean, "paymentWebhooksEnabled": boolean }`

### `POST /api/public/demo-request`
Public landing page institutional demo booking endpoint (IP rate-limited 5 req / 10 min, hidden honeypot anti-spam field, stores institutional contact enquiry without creating student records).

### `GET /api/admin/overview`, `GET /api/admin/demo-requests`, `GET/POST /api/admin/backups`, `PATCH /api/admin/institutes/:instituteId/status`
Platform Super Administrator endpoints requiring verified auth **plus** `mfaVerified: true` **plus** UID allowlist membership (`EDUYIELD_SUPER_ADMIN_UIDS`). Returns PII-free aggregate counts and logged demo enquiries, manages SHA-256 verified snapshot backups, and sets institute lifecycle status (`active` | `suspended` | `offboarding` — blocking operational mutations while keeping read & export portability open).

### `POST /api/webhooks/razorpay` (Disabled by Default)
- **Activation Requirements:** `ENABLE_PAYMENT_WEBHOOKS=true` and `RAZORPAY_WEBHOOK_SECRET` configured on server.
- **Verification:** Validates `x-razorpay-signature` using constant-time HMAC-SHA256 over raw request bytes (`401` on invalid signature, `503` when disabled).
- **Idempotency & Ledger Reconciliation:** Deduplicates by `x-razorpay-event-id` (`razorpay:<eventId>`). For `captured` events with valid `notes.instituteId` & `notes.accountId`, atomically credits the server ledger, marks `reconciliationStatus: 'Matched'`, writes an immutable receipt, and returns `duplicate: true` on replay without double-crediting.

---

## 2. Multi-Tenant RBAC, Onboarding & Privacy Routes (`/api/tenants/*`)

All routes require a verified Bearer ID token (`Authorization: Bearer <token>`, `401` if missing/invalid, `403` if unverified or lacking tenant role permission via `authorizeTenantAction`).

| Method & Path | Permission | Purpose |
| --- | --- | --- |
| `GET /api/tenants` | Verified User | Lists active institute memberships for the signed-in user only. |
| `POST /api/tenants` | Verified User | Creates an institute, default branch, active academic session, and `Institution Owner` membership (`201`). |
| `POST /api/invites/accept` | Verified User | Accepts a pending staff invitation token (`email` must match verified token email; IP rate-limited `10 req / 15 min`). |
| `GET /api/tenants/:instituteId/workspace` | `tenant:view` or `parent:self_view` | Role-scoped workspace hydration returning only records permitted for the signed-in role (`Admission Counsellor` sees leads/admissions tasks only; `Accountant` sees fee accounts/receipts; `Parent` sees linked student fee accounts, receipts, and interactions only). |
| `GET /api/tenants/:instituteId/members` | `tenant:view` | Lists tenant memberships and roles. |
| `POST /api/tenants/:instituteId/invites` | `staff:invite` | Creates a 7-day staff invitation (`201`, hashed token stored). |
| `POST /api/tenants/:instituteId/members/:userId/revoke` | `staff:revoke` | Revokes member access immediately (`403` on subsequent calls). |
| `PATCH /api/tenants/:instituteId/members/:userId` | `staff:invite` | Updates an active staff member's role and assigned `branchIds` (blocks Super Admin & non-Owner escalation). |
| `GET /api/tenants/:instituteId/branches` | `tenant:view` | Lists branches & academic sessions. |
| `POST /api/tenants/:instituteId/branches` | `tenant:manage` | Adds a branch (`201`). |
| `GET /api/tenants/:instituteId/sessions` | `tenant:view` | Lists configured academic sessions (`2026-27`, `2027-28`, etc.). |
| `POST /api/tenants/:instituteId/sessions` | `tenant:manage` | Adds an academic session (`201`) and optionally marks it active. |
| `GET /api/tenants/:instituteId/leads` | `leads:view` | Lists tenant leads (supports `?branchId=` RBAC scoping & `?limit=1..500&offset=0` pagination). |
| `POST /api/tenants/:instituteId/leads` | `leads:write` | Creates a lead in the tenant (`201`, enforcing `branchId` scope for branch-restricted staff). |
| `PATCH /api/tenants/:instituteId/leads/bulk-assign` | `leads:write` | Bulk-assigns open leads (up to 100) to an operator or counsellor. |
| `PATCH /api/tenants/:instituteId/leads/:leadId/stage` | `leads:write` | Advances pipeline stage (`Contacted`, `Demo Booked`, `Admitted`, `Lost` with required reason, etc.); blocks changes once `Admitted` or `Lost`. |
| `GET /api/tenants/:instituteId/fee-accounts` | `fees:view` | Lists fee accounts and server receipts (supports `?branchId=` & `?limit=1..500&offset=0`). |
| `POST /api/tenants/:instituteId/fee-accounts` | `fees:write` | Opens a fee account with paise validation (`201`, enforcing `branchId` membership scope). |
| `POST /api/tenants/:instituteId/fee-accounts/:accountId/payments` | `fees:write` | Records a manual payment receipt with duplicate-reference hash check (`201`). |
| `POST /api/tenants/:instituteId/fee-accounts/:accountId/concessions` | `fees:concession_approve` | Approves fee concession with paise bound checks and audit entry. |
| `POST /api/tenants/:instituteId/fee-accounts/:accountId/refunds` | `fees:refund_approve` | Records an approved refund/reversal within paid balance bounds without deleting historical payment receipts (`201`). |
| `GET /api/tenants/:instituteId/fee-accounts/:accountId/installments` | `fees:view` | Returns saved multi-part installment plan and chronological paise allocation status. |
| `POST /api/tenants/:instituteId/fee-accounts/:accountId/installments` | `fees:write` | Persists an installment schedule (`1..12` parts) on a tenant fee account (`201`). |
| `PATCH /api/tenants/:instituteId/fee-accounts/:accountId/hold` | `hold:enable` / `hold:release` | Enables Principal Hold (`hold:enable`) or releases it (`hold:release` — Owner/Principal/Branch Manager only). |
| `POST /api/tenants/:instituteId/fee-accounts/:accountId/promise` | `fees:write` | Logs a Promise-to-Pay commitment (blocks held accounts and past dates). |
| `PATCH /api/tenants/:instituteId/fee-accounts/:accountId/reconciliation` | `fees:reconcile` | Updates manual reconciliation status (`Matched`/`Pending`/`Mismatch`) with verification note. |
| `GET /api/tenants/:instituteId/imports` | `tenant:view` | Lists CSV batch import jobs. |
| `POST /api/tenants/:instituteId/imports` | `leads:write` / `fees:write` | Validates & imports up to 100 deduplicated rows (`201`). |
| `POST /api/tenants/:instituteId/imports/:jobId/rollback` | `tenant:manage` | Safely rolls back an import batch (blocked if payment receipts exist on imported fee accounts). |
| `GET /api/tenants/:instituteId/tasks` | `tasks:work` | Lists operator queue tasks for the tenant. |
| `POST /api/tenants/:instituteId/tasks` | `tasks:work` | Schedules a manual operator callback/follow-up task (`201`, respecting Principal Hold review escalation). |
| `POST /api/tenants/:instituteId/tasks/generate-fee-reviews` | `tasks:work` | Generates daily fee review tasks for overdue/due-soon/held accounts. |
| `PATCH /api/tenants/:instituteId/tasks/:taskId/complete` | `tasks:work` | Completes or escalates an operator task (and flags `holdSensitive` when hardship reported). |
| `POST /api/tenants/:instituteId/handovers` | `tasks:work` | Records an isolated operator shift handover note visible to workspace task operators (`201`, hidden from Parent views and student timelines). |
| `GET /api/tenants/:instituteId/parent/summary?studentId=...` | `parent:self_view` | Parent portal endpoint; returns linked student balance, receipts, requests, saved installments, and consent preferences. |
| `GET /api/tenants/:instituteId/parent/preferences?studentId=...` | `parent:self_view` | Reads guardian's own WhatsApp/SMS/Voice opt-in & opt-out status for linked student only. |
| `PUT /api/tenants/:instituteId/parent/preferences` | `parent:dispute_request` | Allows guardian to grant or withdraw channel opt-in preferences with audit logging. |
| `POST /api/tenants/:instituteId/parent/requests` | `parent:dispute_request` | Parent submits callback, payment-plan, assistance, or dispute request (disputes auto-enable `holdSensitive`). |
| `GET /api/tenants/:instituteId/parent/requests` | `fees:view` | Staff view of submitted guardian requests and fee disputes. |
| `PATCH /api/tenants/:instituteId/parent/requests/:requestId` | `fees:write` | Staff resolution of a guardian portal request with resolution note. |
| `GET /api/tenants/:instituteId/consent` | `tenant:view` | Lists guardian consent/opt-out records. |
| `POST /api/tenants/:instituteId/consent` | `tenant:manage` | Upserts guardian channel opt-in/opt-out & minor guardian verification flag. |
| `GET /api/tenants/:instituteId/dsar/export?phone=...` | `dsar:export` | Exports guardian DSAR bundle (`leads`, `feeAccounts`, `consent`) and logs audit trail. |
| `POST /api/tenants/:instituteId/dsar/anonymize` | `dsar:delete` | Owner-only DSAR erasure: redacts unconverted lead PII & clears consent while preserving statutory financial ledgers. |
| `GET /api/tenants/:instituteId/export-archive` | `tenant:export` | Owner-only full institution portable JSON archive export (excludes invite token hashes). |
| `GET /api/tenants/:instituteId/payment-intents` | `fees:view` | Lists tracked payment gateway intents (`initiated`, `pending`, `failed`, `refunded`, `reconciled`). |
| `POST /api/tenants/:instituteId/fee-accounts/:accountId/payment-intents` | `fees:write` | Creates an unverified `initiated` payment intent (`201`; only verified Razorpay webhooks transition status to `reconciled`). |
| `GET /api/tenants/:instituteId/courses` | `tenant:view` | Lists configured institution courses, batch codes, and base fees. |
| `POST /api/tenants/:instituteId/courses` | `tenant:manage` | Adds a course catalog entry (`201`). |
| `POST /api/tenants/:instituteId/privacy/retention-sweep` | `dsar:export` / `dsar:delete` | Dry-run (`dsar:export`) or Owner execution (`dsar:delete`) anonymizing expired non-enrolled leads (`>= 30d`) while preserving statutory financial ledgers. |
| `POST /api/tenants/:instituteId/workflows/dry-run` | `workflows:run` | Evaluates unpaid fee accounts against IST quiet hours, holds, opt-outs, and daily caps without sending. |
| `GET /api/tenants/:instituteId/workflow-rules` | `tenant:view` | Lists configurable event-driven automation rules for the tenant. |
| `POST /api/tenants/:instituteId/workflow-rules` | `workflows:run` | Creates, updates, pauses, or resumes a tenant workflow rule (`dryRunOnly: true` enforced until BSP/DLT configured). |
| `GET /api/tenants/:instituteId/workflows/executions` | `tenant:view` | Lists persisted dry-run workflow execution records for audit inspection. |
| `POST /api/tenants/:instituteId/workflows/evaluate` | `workflows:run` | Evaluates all enabled workflow triggers (`lead.sla_breached`, `fee.overdue`, `fee.promise_missed`, `fee.dispute_opened`) with idempotency dedupe. |
| `GET /api/tenants/:instituteId/support-tickets` | `tenant:view` | Lists institution support tickets. |
| `POST /api/tenants/:instituteId/support-tickets` | `support:manage` | Opens a support ticket (`onboarding`, `billing`, `reconciliation`, `technical`, `compliance`) (`201`). |
| `PATCH /api/tenants/:instituteId/support-tickets/:ticketId` | `support:manage` | Updates support ticket status and resolution note. |
| `GET /api/tenants/:instituteId/subscription` | `tenant:view` | Returns EduYield commercial pilot/service plan record (strictly separated from tuition ledger). |
| `PUT /api/tenants/:instituteId/subscription` | `tenant:manage` | Updates commercial service plan configuration & retainer tier. |
| `GET /api/tenants/:instituteId/impact` | `tenant:view` | Returns associated outcomes & verified vs. manual collections with attribution boundary note. |
| `GET /api/tenants/:instituteId/audit-logs` | `audit:view` | Lists tenant audit trail entries (supports `?limit=1..500&offset=0`). |
| `POST /api/tenants/:instituteId/notes` | `leads:write` / `fees:write` | Logs a timeline interaction note on a tenant lead or fee account with audit trail (`201`). |

---

## 3. Opt-In AI Copilot Routes (`/api/ai/*` — Disabled by Default)

Requires `ENABLE_AI=true`, `GEMINI_API_KEY`, `GEMINI_MODEL`, verified Firebase ID token, `10 req/min` per-user rate limit, `deidentified: true`, and passes `screenTextForPii` (`400` if phone, email, or 12-digit identifier detected):
- `POST /api/ai/tone-check`
- `POST /api/ai/draft-reply`
- `POST /api/ai/call-summary`
- `POST /api/ai/weekly-digest`
