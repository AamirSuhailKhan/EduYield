# EduYield — Security Architecture & Controls

## 1. Controls Implemented & Verified in Code
- **Default-Deny Database Rules (`firestore.rules`)**: Global deny fallback (`allow read, write: if false`). Every allowed collection requires verified Firebase email (`request.auth.token.email_verified == true`), strict field allow-lists (`hasOnly`), string length bounds, numeric bounds, and server timestamps (`request.time`).
- **Tenant Isolation**: Every document stores `ownerId` and `instituteId`. Child creation enforces `ownsInstitute(incoming().instituteId)`; updates forbid changing `ownerId`, `instituteId`, or `createdAt`.
- **Financial & Audit Tamper Protection**:
  - Integer-paise calculations (`asPaise`) prevent float drift and reject negative/overpayment inputs.
  - `feeAccounts` `paidAmount` can only increase atomically alongside a brand-new immutable receipt at `institutes/{id}/payments/{sha256(uid|inst|ref)}` (`getAfter` verified in rules).
  - `interactions` cannot be updated or deleted by normal clients; `feeAccounts` cannot be deleted.
  - `leads` in terminal stages (`Admitted`, `Lost`) are locked against modification in `firestore.rules`.
- **Server Security Headers (`server.ts`)**: `x-powered-by` disabled; `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and production `Content-Security-Policy`.
- **AI Privacy & Auth Boundary (`server.ts`, `src/utils/serverSecurity.ts`)**:
  - `ENABLE_AI=false` by default.
  - Validates JWT format, verifies token via Google Identity Toolkit `accounts:lookup` + claims (`aud`, `iss`, `sub`, `exp`, `emailVerified`, `!disabled`), rate-limits per `localId` (`10/min`), requires `deidentified: true`, and screens payloads via `screenTextForPii` to reject phones, emails, and 12-digit numeric identifiers.
- **Webhook Signature Verification (`src/utils/serverSecurity.ts`)**: `verifyHmacSha256Signature` uses `crypto.timingSafeEqual` on raw request body bytes (`ENABLE_PAYMENT_WEBHOOKS=false` by default).
- **Spreadsheet Formula Injection Protection (`src/utils/revenueLogic.ts`)**: `escapeCsvCell` prefixes dangerous leading characters (`=`, `+`, `-`, `@`, `\t`, `\r`) before quoting CSV exports.
- **Rate Limiting & Reverse Proxy Client IP (`src/utils/rateLimiter.ts`, `src/server/app.ts`):**
  - `RateLimitStore` abstracts `InMemoryRateLimitStore` (local dev) and `PostgresRateLimitStore` (atomic `INSERT ... ON CONFLICT DO UPDATE` against `rate_limit_counters` in `002_remediation_tables.sql`).
  - `TRUST_PROXY` controls Express `trust proxy` so load-balanced environments read the originating client IP rather than collapsing all callers behind the proxy IP.
  - Auth-adjacent and AI routes (`/api/public/demo-request`, `/api/invites/accept`, `/api/ai/*`) **fail closed** with HTTP `503` if the rate-limit store is unreachable, whereas authenticated `/api/tenants/*` writes fail open with sanitized error logging.
- **PII-Redacted Logging**: `redactLogText` strips Bearer tokens, email addresses, and phone numbers from Express error logs.
- **Dependency Vulnerability Scan**: `npm audit` reported `0` vulnerabilities.

## 2. Architecture State & Remaining Security Gaps Blocking Production
1. **Production CSP vs. Popup OAuth & Single-Node JSON Persistence (`server.ts`, `src/server/app.ts`):** Express already implements an authoritative 13-role server RBAC API (`src/server/app.ts`, `src/utils/rbac.ts`), MFA admin gate checks, and atomic single-node persistence (`JsonFileTenantPersistence`), **but** production horizontal scale requires migrating runtime state onto `PostgresTenantPersistence` / row-level SQL (`001_initial_schema.sql`), moving rate-limit buckets off in-memory `Map`, widening production CSP safely for configured Firebase Auth popup `frame-src`, and deprecating the legacy browser `firestoreStore` owner fallback.
2. **In-App MFA Enrollment & Parent Auth Flow:** Staff Email/Password auth (`AuthModal.tsx`), optional Firebase App Check, and in-app TOTP/SMS MFA enrollment (`GovernanceView.tsx`) are implemented; Guardian Phone OTP stays gated behind `ENABLE_PHONE_AUTH=false` until staging Indian SMS/DLT verification and mandatory admin MFA end-to-end tests pass.
3. **Firebase App Check / Public CAPTCHA:** `POST /api/public/demo-request` enforces honeypot + rate limiting; live public rollout requires App Check / Cloudflare Turnstile / reCAPTCHA protection.
4. **Automated Emulator CI Execution:** `scripts/emulator-smoke.mjs` is authored cleanly, **but** execution requires Firebase CLI + Java (`firebase` CLI not present on local workstation).
5. **Independent Penetration Test & Secret Rotation Runbook Execution:** Still unexecuted prior to live production launch.
