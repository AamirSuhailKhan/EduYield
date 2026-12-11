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
- **PII-Redacted Logging**: `redactLogText` strips Bearer tokens, email addresses, and phone numbers from Express error logs.
- **Dependency Vulnerability Scan**: `npm audit` reported `0` vulnerabilities.

## 2. Known Security Gaps Blocking Production
1. **No Authoritative Backend API for Writes**: Financial and operational state currently mutates via browser Firestore SDK under owner-only rules; an owner with direct SDK credentials could bypass client UI checks that aren't mirrored in rules. Move sensitive mutations and RBAC to server-side Firebase Admin SDK endpoints.
2. **No Multi-User Staff RBAC / MFA / Session Revocation**: Only single-owner login exists today. Privileged accounts (`Owner`, `Principal`, `Finance Manager`, `EduYield Admin`) require MFA enforcement and session revocation before live launch.
3. **No Firebase App Check / Captcha**: Public login/enquiry endpoints need App Check / anti-bot protection before exposing unauthenticated lead forms.
4. **No Automated Emulator CI Gate Execution Yet**: `scripts/emulator-smoke.mjs` requires Firebase CLI + Java execution in CI/local.
5. **No Independent Penetration Test or Secret Rotation Runbook Executed**.
