# ADR 0001 — PostgreSQL Persistence Strategy (B2 & B6 Rate-Limit Store Note)

**Status:** Accepted (`Option A` structural stopgap implemented for B2; live `pg` package install & real Postgres runtime execution await owner approval / running Postgres daemon)  
**Date:** 2026-12-11  
**Context:** Single-file JSON persistence (`.data/eduyield-tenants.json`) prevents safe horizontal scaling across multiple backend instances. `docs/migrations/001_initial_schema.sql` defines the target 38+ table normalized PostgreSQL schema, while `TenantDataStore` operates cleanly on versioned tenant store snapshots (`version = 1`). Local environment does not have PostgreSQL running (`docker info` exited `1`, `psql` absent) and extra runtime package installation (`pg`) remains unapproved (`A4` skipped under Rule 7).

---

## Decision

Adopt a phased two-stage persistence transition:

### Option A (Accepted Stopgap — Implemented Structurally in B2): Versioned JSONB Snapshots + Row-Level Locking
- Store tenant store state in `eduyield_state_snapshots (id, version, sha256, snapshot_json, saved_at)` defined in `docs/migrations/002_remediation_tables.sql`.
- Wrap writes inside a PostgreSQL transaction using `SELECT version FROM eduyield_state_snapshots WHERE id = $1 FOR UPDATE` on a dedicated pooled client connection (`connect()`).
- Enforce optimistic compare-and-swap versioning: mismatch between expected snapshot revision and row `version` rolls back the transaction and raises `SnapshotVersionConflictError` (`statusCode = 409`, `code = 'SNAPSHOT_VERSION_CONFLICT'`).
- Provide idempotent migration tracking in `eduyield_schema_migrations` (`applyMigrations` applies `001_initial_schema.sql` and `002_remediation_tables.sql` in-order inside transactions and skips already-applied files matching SHA-256).
- Wire `server.ts` so `DATABASE_URL` loads PostgreSQL persistence (dynamically loading `pg`), and **refuses to boot** in `NODE_ENV=production` without `DATABASE_URL` unless `ALLOW_FILE_PERSISTENCE=true` is explicitly provided (emitting a loud structured warning).

### Option B (Deferred Target Epic): Normalized Row-Level SQL Transactions on `001_initial_schema.sql`
- Migrate individual domain mutations (`addLead`, `recordPayment`, `applyWebhookPayment`, etc.) directly onto normalized relational tables (`leads`, `fee_accounts`, `payment_transactions`, `audit_logs`, etc.) after `pg` onboarding and staged pilot validation.

---

## Cross-Reference: B6 Rate Limiting (`rate_limit_counters`)
Per Owner Decision `A2`, `docs/migrations/002_remediation_tables.sql` includes `rate_limit_counters (bucket_key, window_start_ms, hit_count, expires_at)` for PostgreSQL-backed cross-instance rate limiting (`B6`).

## Remaining Runtime & Rule 7 Prerequisites
1. Explicitly approve and install `pg` (and `@types/pg` if desired) before running against live PostgreSQL (`Rule 7` checkpoint).
2. Run a real PostgreSQL instance (Docker Compose / managed staging Postgres) and execute the two-process concurrency integration test against live Postgres (`FIX_LOG.md`).
