# EduYield — Environments, CI/CD & Deployment Runbook

## 1. Environments

| Environment | Purpose | Data Rules | Flag Defaults |
| --- | --- | --- | --- |
| **Local Dev** | Engineering & synthetic UI preview (`npm run dev`) | Synthetic sample data only; no real student PII | `ENABLE_AI=false`, `ENABLE_PAYMENT_WEBHOOKS=false` |
| **Automated Test / CI** | `.github/workflows/verify.yml` (`bun install --frozen-lockfile`, `lint`, `test`, `build`) | Synthetic test fixtures only | Same as local |
| **Staging (Required Next)** | Dedicated non-prod Firebase project (`asia-south1` Mumbai) + staging Express host | De-identified/synthetic test tenants; team UAT & emulator validation | `ENABLE_AI=false` until DPA; sandbox gateway keys only |
| **Production (Blocked)** | Live pilot & commercial institutions | Explicit P0 gate sign-off required before creation | Least-privilege IAM + secret manager + alerts |

---

## 2. Build & Run Commands

### Local Development (Bun or Node 22/24+)
```sh
# With Bun (matches bun.lock & GitHub CI):
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
bun run dev

# With Node/npm (note: recharts requires react-is peer dep if npm skips optional/peer resolution):
npm install --legacy-peer-deps
npm install react-is@19.3.1 --no-save --legacy-peer-deps
npm run check
npm run dev
```

### Production Server Start
```sh
# Cross-platform (Windows, macOS, Linux):
npm run build
npm run start

# Full build + production smoke verification:
npm run verify:prod

# Docker Container (non-root Node 22 image):
docker build -t eduyield-app .
docker run -p 3000:3000 -e NODE_ENV=production eduyield-app
```

---

## 3. Environment Variables (`.env.example`)
- **Public Browser (`VITE_*`, bundled into JS — NEVER put secrets here):**
  - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_APP_ID`
  - `VITE_FIRESTORE_DATABASE_ID` (defaults to `(default)`)
  - `VITE_BUSINESS_EMAIL` (optional public contact link)
- **Server-Only:**
  - `PORT` (default `3000`)
  - `EDUYIELD_DATA_FILE` (default `.data/eduyield-tenants.json`; single-node persistence path; inject `PostgresTenantPersistence` for multi-instance cloud deploys)
  - `EDUYIELD_SUPER_ADMIN_UIDS` (comma-separated MFA-verified Firebase UIDs authorized for `/api/admin/*`)
  - `ENABLE_AI` (`false` by default), `GEMINI_API_KEY`, `GEMINI_MODEL`
  - `ENABLE_PAYMENT_WEBHOOKS` (`false` by default), `RAZORPAY_WEBHOOK_SECRET`

---

## 4. Deployment & Rollback Checklist (Staging / Future Production)
1. **Pre-deploy:** Verify `.github/workflows/verify.yml` passes (including `verify-backup-and-migration.mjs` and `smoke-production-server.mjs`), confirm zero secrets in `git diff`, verify Firestore rules via emulator smoke (`scripts/emulator-smoke.mjs`).
2. **Data Region:** Provision Firestore and hosting in India (`asia-south1`, Mumbai) for data residency and low latency.
3. **Database Rules & Indexes:** Deploy rules intentionally (`firebase deploy --only firestore:rules,firestore:indexes --project <STAGING_PROJECT>`). Never deploy untested rules directly to a database holding customer data.
4. **Health Verification:** Verify `GET /api/health` returns `200 { "ok": true }` and confirms `aiEnabled` / `paymentWebhooksEnabled` match intended flags.
5. **Rollback:** Keep immutable container/release tags and previous `firestore.rules` revision in Git so server rollback takes < 2 minutes and rules rollback uses `git checkout <prev-commit> -- firestore.rules`.
