# EduYield — Environments, CI/CD & Deployment Runbook

## 1. Environments

| Environment | Purpose | Data Rules | Flag Defaults |
| --- | --- | --- | --- |
| **Local Dev** | Engineering & synthetic UI preview (`npm run dev`) | Synthetic sample data only; no real student PII | `ENABLE_AI=false`, `ENABLE_PAYMENT_WEBHOOKS=false` |
| **Automated Test / CI** | `.github/workflows/verify.yml` (`npm ci --legacy-peer-deps`, `lint`, `test`, `build`, smoke, browser E2E) | Synthetic test fixtures only | Same as local |
| **Staging (Required Next)** | Dedicated non-prod Firebase project (`asia-south1` Mumbai) + staging Express host | De-identified/synthetic test tenants; team UAT & emulator validation | `ENABLE_AI=false` until DPA; sandbox gateway keys only |
| **Production (Blocked)** | Live pilot & commercial institutions | Explicit P0 gate sign-off required before creation | Least-privilege IAM + secret manager + alerts |

---

## 2. Build & Run Commands

### Local Development (Node 22/24+ & npm)
```sh
npm ci --legacy-peer-deps
npm run check
npm run dev
```

### Production Server Start
```sh
# Cross-platform (Windows, macOS, Linux, non-Docker --omit=dev):
npm ci --omit=dev --legacy-peer-deps
npm run build
npm run start

# Full build + production smoke verification:
npm run verify:prod

# Local PostgreSQL 16 + live two-process CAS / rate-limit test:
docker compose up -d postgres
DATABASE_URL=postgresql://eduyield:eduyield_dev_only@127.0.0.1:5432/eduyield node --experimental-strip-types scripts/test-postgres-integration.mjs

# 10,000-record SHA-256 backup/restore drill & 1,000-request load benchmark:
npm run benchmark

# Cloud Run India staging deployment manifest (asia-south1 / Mumbai):
# See deploy/cloud-run-asia-south1.yaml

# Docker Container (non-root Node 22 image):
docker build -t eduyield-app .
docker run -p 3000:3000 -e NODE_ENV=production -e DATABASE_URL=postgresql://... eduyield-app
```

---

## 3. Environment Variables (`.env.example`)
- **Public Browser (`VITE_*`, bundled into JS — NEVER put secrets here):**
  - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_APP_ID`
  - `VITE_FIRESTORE_DATABASE_ID` (defaults to `(default)`)
  - `VITE_BUSINESS_EMAIL` (optional public contact link)
- **Server-Only:**
  - `PORT` (default `3000`)
  - `DATABASE_URL` (PostgreSQL connection URL; `DATABASE_SSL=true` & `PG_POOL_MAX=10` for managed TLS pools)
  - `ALLOW_FILE_PERSISTENCE=false` (never enable in multi-instance production)
  - `TRUST_PROXY` (`0`, `'loopback'`, or `1..10`; wildcard `'true'` rejected)
  - `EDUYIELD_DATA_FILE` (default `.data/eduyield-tenants.json` for single-node local dev)
  - `EDUYIELD_SUPER_ADMIN_UIDS` (comma-separated MFA-verified Firebase UIDs authorized for `/api/admin/*`)
  - `SENTRY_DSN` (optional HTTPS DSN for PII-scrubbed error forwarding; W3C `traceparent` + `X-Request-Id` telemetry active on all `/api/*` routes)
  - `ENABLE_AI` (`false` by default), `GEMINI_API_KEY`, `GEMINI_MODEL`
  - `ENABLE_PAYMENT_WEBHOOKS` (`false` by default), `RAZORPAY_WEBHOOK_SECRET`

---

## 4. Deployment & Rollback Checklist (Staging / Future Production)
1. **Pre-deploy:** Verify `.github/workflows/verify.yml` passes (including `verify-backup-and-migration.mjs` and `smoke-production-server.mjs`), confirm zero secrets in `git diff`, verify Firestore rules via emulator smoke (`scripts/emulator-smoke.mjs`).
2. **Data Region:** Provision Firestore and hosting in India (`asia-south1`, Mumbai) for data residency and low latency.
3. **Database Rules & Indexes:** Deploy rules intentionally (`firebase deploy --only firestore:rules,firestore:indexes --project <STAGING_PROJECT>`). Never deploy untested rules directly to a database holding customer data.
4. **Health Verification:** Verify `GET /api/health` returns `200 { "ok": true }` and confirms `aiEnabled` / `paymentWebhooksEnabled` match intended flags.
5. **Rollback:** Keep immutable container/release tags and previous `firestore.rules` revision in Git so server rollback takes < 2 minutes and rules rollback uses `git checkout <prev-commit> -- firestore.rules`.
