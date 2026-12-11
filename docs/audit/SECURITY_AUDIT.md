# EduYield — Application Security & Privacy Audit

## 1. Verified Defensive Controls

- **Strict Multi-Tenant & Branch Isolation (`src/utils/rbac.ts`, `src/server/app.ts`):**
  - 13 roles with granular `Permission` matrix checked server-side on every `/api/tenants/:instituteId/*` call (`401` unauthenticated, `403` unverified/wrong tenant/suspended member).
  - Tenant identifier and role are derived strictly from server `TenantMembership` mappings keyed by Firebase `uid`, never from client-supplied headers or body roles.
  - **Fixed (`BUG-AUD-02`):** Added `ensureBranchAccess` (`403`) on single-record lead & fee endpoints so branch-restricted staff cannot mutate or read another branch's records even when supplying a valid ID directly via HTTP.
  - **Parent Scope:** Parents with `parent:self_view` can inspect/download receipts (`GET /receipts/:id/pdf`), schedules, and preferences **only** for `membership.linkedStudentIds` (`403`/`404` otherwise).
- **Content Security Policy & Transport Headers (`src/server/csp.ts`, `src/server/app.ts`):**
  - Production sets `Content-Security-Policy` scoped to `'self'`, optional `VITE_FIREBASE_AUTH_DOMAIN`, Google Auth/API endpoints, and optional App Check reCAPTCHA; injects `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and disables `x-powered-by`.
- **Authentication & Privileged MFA:**
  - Server `verifyFirebaseBearerToken` verifies JWT `aud`, `iss`, `exp`, `sub === user.localId`, `emailVerified` (or `ENABLE_PHONE_AUTH === 'true'` phone factor) via Google Identity Toolkit (`identitytoolkit.googleapis.com`) or explicitly configured `FIREBASE_AUTH_EMULATOR_HOST`.
  - `/api/admin/*` requires `actor.mfaVerified === true` + explicit Super Admin grant; tenant diagnostic access (`/api/admin/tenants/:id/diagnostics`) additionally requires an active, unrevoked, ticket-linked `SupportImpersonationGrant` (`ENABLE_SUPPORT_IMPERSONATION`).
- **Injection, Formula & Host Header Protection:**
  - CSV exports escape quotes and prefix spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'`.
  - Parameterized SQL queries (`$1`, `$2`, explicit type casts) throughout Postgres persistence, relational sync, job queue, and rate limiter.
  - `/robots.txt` and `/sitemap.xml` validate `Host` / `X-Forwarded-Host` strictly against `/^[a-zA-Z0-9.:-]+$/`.
- **Webhook Authenticity & PII Log Redaction (`src/utils/serverSecurity.ts`, `src/utils/telemetry.ts`):**
  - Constant-time `timingSafeEqual` HMAC-SHA256 verification on Razorpay, Meta (`x-hub-signature-256`), and telephony webhooks; raw bytes preserved before JSON parse.
  - `redactLogText` & `screenTextForPii` scrub Bearer tokens, phones, emails, and 12-digit numeric identifiers from server error logs, Sentry telemetry payloads, and AI prompts (`ENABLE_AI=false`).
  - Dependencies scanned cleanly: `npm audit --omit=dev` and `npm audit` report **0 vulnerabilities**.

## 2. Residual Security / Staging Verifications Required

- Live Google Sign-In popup & TOTP MFA enrollment against live Firebase Cloud staging credentials (`LB` staging verification step).
- Mandatory admin MFA remains deferred until TOTP/SMS enrollment completes end-to-end in staging (prevents owner lockout).
- Live Cloudflare Turnstile frontend `<script>` widget rendering & CSP `script-src` update (`https://challenges.cloudflare.com`) required prior to enabling `ENABLE_PUBLIC_CAPTCHA=true`.
- Legal compliance certification (`DPDP` Act `<18` verifiable consent, DPA, CERT-In SLA) remains open in `docs/LAUNCH_BLOCKERS.md` (`LB-01`, `LB-02`).
