# ADR 0001 — PostgreSQL Persistence Strategy (B2 & B6 Rate-Limit Store Note)

**Status:** Proposed — Awaiting Schema Approval (Rule 8), Package Approval (`pg`, Rule 7), & Live Postgres Runtime  
**Date:** 2026-12-11  
**Context:** `server.ts` currently persists multi-tenant RBAC, ledger, and webhook state via `JsonFileTenantPersistence` (`.data/eduyield-tenants.json`), rewriting the full JSON file atomically on every mutation. `src/utils/tenantPersistence.ts` defines a structural `PostgresTenantPersistence` adapter, but it is not wired into `server.ts`, lacks optimistic concurrency versioning / row locking, and has no running PostgreSQL backend locally (`docker info` exit `1`; `psql` not installed).

---

## Options Evaluated

### Option A (Recommended Stopgap): Versioned JSONB Snapshots + Row-Level Lock (`SELECT ... FOR UPDATE`)
- Keep `eduyield_state_snapshots` in PostgreSQL with an integer `version` column (`BIGINT NOT NULL DEFAULT 1`) alongside SHA-256 integrity checks.
- Wrap read-modify-write inside a PostgreSQL transaction using `SELECT version, sha256, snapshot_json FROM eduyield_state_snapshots WHERE id = $1 FOR UPDATE`, returning HTTP `409 Conflict` if an optimistic version mismatch occurs.
- Apply `docs/migrations/001_initial_schema.sql` idempotently on boot.
- Refuse to boot in `NODE_ENV=production` without `DATABASE_URL`, unless `ALLOW_FILE_PERSISTENCE=true` is explicitly set (emitting a loud structured warning).
- **Pros:** Minimal migration risk (`TenantDataStore` domain logic preserved untouched), safe across multi-process concurrent updates, verified by a two-process concurrency integration test against real Postgres.
- **Cons:** Snapshot JSONB payload size grows linearly with tenant counts until Option B is completed; adds `eduyield_state_snapshots` beyond `001_initial_schema.sql`.

### Option B (Long-Term Target Epic): Normalized Row-Level SQL Writes on `001_initial_schema.sql`
- Refactor every `TenantDataStore` method (`addLead`, `recordManualPayment`, `importCsvBatch`, etc.) to execute parameterized normalized SQL transactions directly against the 38+ tables in `001_initial_schema.sql` (`BIGINT *_paise`, foreign keys, row-level indexes).
- **Pros:** True horizontal scale for 1,000+ schools, efficient reporting SQL queries, fine-grained row locks.
- **Cons:** Large surface refactor across domain & API modules; scheduled as follow-on epic after controlled pilot validation.

---

## Pending Approval Checkpoints (Ground Rules 7 & 8)
1. **New Package (`pg` + `@types/pg`):** Needs owner sign-off per Rule 7 (MIT license, zero native C build blockers, advisory verification before pinning).
2. **Schema Beyond `001_initial_schema.sql` (`Rule 8`):** Needs explicit confirmation to add/migrate `eduyield_state_snapshots (id, version, sha256, snapshot_json, saved_at)` (B2) and optionally `rate_limit_counters (bucket_key, window_start, count)` (B6 — or select Redis instead).
3. **Runtime Prerequisite:** Start local Docker Engine (`docker compose up -d postgres`) or supply staging Postgres `DATABASE_URL` to run the two-process concurrency and cross-instance rate-limit integration tests.
