# EduYield OS 2027 — Neon PostgreSQL Architecture & Deployment Assessment

**Verified Against Neon Docs:** 2026-12-12  
**Preference Evaluated:** Neon PostgreSQL primary database + Neon backend evaluation.

## 1. Verified Neon Platform Quotas (December 2026)
- **Neon Free Tier:** Up to 100 projects, 10 branches/project, **1 GB storage per project**, **100 CU-hours/month** compute (autoscales up to 2 CU), **5 GB public egress/month**, auto-suspends compute after **5 minutes of inactivity**, and blocks writes cleanly at storage cap without surprise charges.
- **Neon Launch Tier (Next Step on Pilot Revenue):** Pay-as-you-go with no monthly base fee (`$0.106` / active CU-hour neighborhood up to 16 CU, `$0.35/GB-mo` storage, 500 GB egress included).

## 2. Backend Hosting Reality Check (Neon Functions vs Express)
- Neon now supports **Neon Functions** (Node.js 24 long-running serverless runtime, cron/storage triggers, `neon deploy`) alongside **Managed Better Auth** and S3-compatible **Object Storage**.
- **Architectural Assessment for Current EduYield Express Monolith:**
  - `server.ts` combines HTTP Express APIs (`src/server/app.ts`), background durable job queue polling (`startDurableJobWorker`), and static/Vite middleware.
  - While **Neon Functions** supports custom Node.js HTTP routes, moving a stateful Express + background worker daemon onto Neon Functions requires splitting background interval timers onto Neon Cron triggers and replacing Firebase token verification/Better Auth mapping cleanly.
  - Therefore, for **Milestone 1–2 reliability without rewriting working authentication**, EduYield uses:
    1. **Neon PostgreSQL (`ap-south-1` Mumbai)** as the primary durable ACID database (`DATABASE_URL` pooled via `-pooler` PgBouncer in transaction mode; `DIRECT_DATABASE_URL` only at boot/CLI for migrations).
    2. **Portable Node API (`server.ts` / `Dockerfile` / `render.yaml`)** deployable on Render Free, Koyeb Free, or Cloud Run Always-Free (`us-central1` / Mumbai `asia-south1`).
  - **Neon Auth & Object Storage Compatibility Path:** Documented as future opt-in adapters behind explicit migration checks (`docs/NEON_DEPLOYMENT.md`); no unrequested auth rewrite in M1.

## 3. Pooled Connections & Transaction-Local Tenant RLS Rules
- Under Neon `-pooler` (PgBouncer **transaction mode**), session-wide `SET app.current_institute_id` **must never be used** because connections are multiplexed across tenants/requests.
- Instead, `withTenantTransaction(executor, instituteId, fn)` in `src/utils/tenantPersistence.ts` executes:
  1. `BEGIN`
  2. `SELECT set_config('app.current_institute_id', $1, true)` (`is_local = true`, scoped strictly to the current transaction)
  3. Runs tenant-scoped queries / DML protected by PostgreSQL **Row-Level Security (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`)** in `004_erp_os_modules.sql`
  4. `COMMIT` (or `ROLLBACK` on error), leaving zero leaked tenant state on pooled connections.
- Application DB runtime user should NOT own tables or have `BYPASSRLS` in production Neon deployments; schema migrations run using the `DIRECT_DATABASE_URL` owner/migrator role (`npm run db:migrate`).
- Idle budget discipline: `PG_POOL_MAX=5` (default), `GET /api/health` never wakes Neon compute (`GET /api/ready` runs `SELECT 1` on probe), and UI avoids polling loops when idle so Free Tier `100 CU-hours/mo` lasts cleanly across pilot demos.
