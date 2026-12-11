# EduYield ₹0 Infrastructure Guide — Neon Postgres + Free Backend Hosting

Because **Neon** hosts PostgreSQL (not Node.js/Express servers), you run **Neon Free** for your database alongside a free or ultra-low-cost Node host for `server.ts`. Total monthly infrastructure spend: **₹0/month** (saving your entire ₹2,000 budget for domain registration and early customer pilots).

---

## Step 1 — Provision Neon Free Postgres (AWS Mumbai `ap-south-1`) — ₹0/month

1. Sign up on Neon (`https://neon.tech`) — no credit card required on the Free tier.
2. Click **Create Project** and select **Region: AWS Asia Pacific (Mumbai) (`ap-south-1`)** *(important: region cannot be changed after project creation)*.
3. In Neon's **Connection Details**:
   - Copy the **Pooled connection string** (`ep-...-pooler.ap-south-1.aws.neon.tech/...?sslmode=require`) -> set this as `DATABASE_URL`.
   - Copy the **Direct connection string** (`ep-....ap-south-1.aws.neon.tech/...?sslmode=require`) -> optionally set this as `DIRECT_DATABASE_URL` (`server.ts` uses this cleanly at boot to apply `001`–`003` migrations idempotently).
4. **Stay inside Free Limits cleanly (`1 GB` storage / `100 CU-hr/mo` / `5 GB` egress):**
   - Keep `PG_POOL_MAX=5` and `idleTimeoutMillis=20000` (already default in `resolvePgPoolConfig`).
   - Do **not** ping DB routes on timers; Neon auto-suspends compute after 5 minutes of idle traffic so your 100 CU-hours last all month easily.

---

## Step 2 — Configure Firebase Auth (Spark Free Tier) — ₹0/month

1. Create a Firebase project (`Spark` / free plan) and enable **Authentication -> Sign-in method -> Email/Password + Google**.
2. Leave **Phone OTP (`ENABLE_PHONE_AUTH=false`) disabled** initially so you never trigger Blaze SMS billing before first customer revenue.
3. Add your live backend hostname (e.g., `eduyield.onrender.com` or your custom `.in` domain) under **Firebase Console -> Authentication -> Settings -> Authorized domains** (otherwise Google Sign-In popup fails).
4. Copy `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_AUTH_DOMAIN`, and `VITE_FIREBASE_APP_ID`.

---

## Step 3 — Deploy Express + React Backend Free (Choose One)

### Option A: Render Free Web Service (Easiest — 1-Click `render.yaml` Blueprint) — ₹0/month
1. In Render Dashboard (`https://dashboard.render.com`), click **New -> Blueprint** and connect your GitHub repository (`fix/audit-remediation` or `main`).
2. Render automatically reads [`render.yaml`](../render.yaml) (`plan: free`, `region: singapore`, `healthCheckPath: /api/health`).
3. Fill in the `sync: false` secrets when prompted (`DATABASE_URL`, `DIRECT_DATABASE_URL`, `VITE_FIREBASE_*`, `EDUYIELD_SUPER_ADMIN_UIDS`), then deploy. *(Note: Vite compiles `VITE_FIREBASE_*` into client assets during `npm run build`, so ensure those 4 keys are filled before the initial build — or click **Manual Deploy -> Clear build cache & deploy** after changing any `VITE_*` variable.)*
4. *(Optional Warmth Tip)* Render Free instances spin down after ~15m idle (~20–40s wake). Because every tenant/lead/fee record lives in Neon Postgres, **nothing is lost when the container restarts**. If you use free `cron-job.org` to ping `/api/health` every 10 minutes during school hours (9 AM–7 PM IST), `/api/health` does **not** touch Neon, keeping Render responsive while Neon still sleeps cleanly after 5m idle!

### Option B: Koyeb Free / Docker Container — ₹0/month
1. Point Koyeb to your GitHub repo using [`Dockerfile`](../Dockerfile) (`PORT=3000`, `healthCheck=/api/health`).
2. Paste the same env variables from `.env.example` (`NODE_ENV=production`, `TRUST_PROXY=1`, `DATABASE_URL`, `VITE_FIREBASE_*`).

### Option C: Google Cloud Run Always-Free (`us-central1`) OR Paid/Trial Mumbai (`asia-south1`)
- **₹0 Always-Free forever (GCP card required):** Deploy [`deploy/cloud-run-free-tier.yaml`](../deploy/cloud-run-free-tier.yaml) in `us-central1` (eligible for Google's 2M free requests + 180k vCPU-s/month Always-Free tier; delete old Artifact Registry image tags to stay under `0.5 GiB`).
- **Mumbai `<5ms` to Neon (`asia-south1`):** Deploy [`deploy/cloud-run-asia-south1.yaml`](../deploy/cloud-run-asia-south1.yaml) (uses pay-per-use Mumbai pricing or GCP $300 90-day trial credit; kept at `minScale: "0"` & `maxScale: "1"`).
- **Or Railway Hobby ($5/mo ≈ ₹430/mo):** Always-on Singapore container with zero cold-start sleep.

---

## Step 4 — Verify After Deploy (Read-Only Checklist)
1. Open `https://<your-app>/api/health` -> verify `{"ok":true,"environment":"production","persistenceMode":"configured"}`.
2. Open `/` and `/workspace` in Chrome -> test Google Sign-In + Staff Email Sign-Up -> verify zero console CSP errors.
3. Keep all paid flags (`ENABLE_PAYMENT_WEBHOOKS`, `ENABLE_MESSAGING_ADAPTER`, `ENABLE_TELEPHONY_WEBHOOKS`, `ENABLE_B2B_BILLING`, `ENABLE_AI`) set to `false` until external KYC/DLT/CA blockers in [`LAUNCH_BLOCKERS.md`](./LAUNCH_BLOCKERS.md) are cleared.
