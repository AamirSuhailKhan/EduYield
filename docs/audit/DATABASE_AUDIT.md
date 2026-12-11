# EduYield — Database Architecture & Persistence Audit

## 1. Storage Engines & Source of Truth

- **Authoritative Server Persistence (`server.ts` + `src/utils/tenantPersistence.ts`):**
  - **Production / Staging Mode (`DATABASE_URL` configured):** Boots via `pg.Pool` (`pg@^8.23.1`), runs idempotent SQL migrations (`001_initial_schema.sql`, `002_remediation_tables.sql`, `003_durable_ops_and_epics.sql`) using optional unpooled `DIRECT_DATABASE_URL` when supplied (for Neon PgBouncer compatibility), hydrates `eduyield_state_snapshots`, and persists updates transactionally with `SELECT version ... FOR UPDATE` compare-and-swap (`409 SnapshotVersionConflictError`) and SHA-256 verification (`canonicalJsonStringify`).
  - **Refuses Unsafe Production Boot:** Starting with `NODE_ENV=production` without `DATABASE_URL` fails closed unless `ALLOW_FILE_PERSISTENCE=true` is explicitly passed.
  - **Optional Normalized Row Sync (`ENABLE_RELATIONAL_SYNC=true`):** `src/utils/postgresRelationalSync.ts` upserts normalized `tenants`, `branches`, `leads`, `fee_accounts`, append-only `payment_transactions` (`ON CONFLICT DO NOTHING` + integer paise `CHECK` constraints), and append-only `audit_logs` within the same transaction.
  - **Neon Free Tier & Cold-Wake Hardening:** `resolvePgPoolConfig` defaults `PG_POOL_MAX=5`, `idleTimeoutMillis: 20_000`, `connectionTimeoutMillis: 15_000`, enforces TLS `rejectUnauthorized: true` when `sslmode=require`, and `PostgresTenantPersistence.saveAsync` retries once after `350ms` solely on transient pre-commit socket disconnects (`Connection terminated unexpectedly`, `57P01`, `ECONNRESET`), never bypassing `409` version checks.
  - **Development / Local Mode:** Atomic temp-file write + rename (`JsonFileTenantPersistence`), SHA-256 verified backup/restore.
  - **Legacy Client Firestore Path (`firestore.rules` + `firestore.indexes.json`):** Isolated behind `LEGACY_FIRESTORE_FALLBACK=false` (`VITE_LEGACY_FIRESTORE_FALLBACK=false`); verified with Firebase Firestore Emulator.

## 2. Monetary & Data Integrity Controls

- **Exact Money Math (`src/utils/pilotSafety.ts`):** All fee balances, concessions, installments, refunds, webhook receipts, settlement batches, and B2B quotes convert currency inputs through integer paise (`asPaise`) with bounds checks (`<= 10_000_000` INR per transaction) and `<= paid + concession` ledger invariants.
- **No Silent Deletion / Financial Preservation:** DSAR anonymization and retention sweeps redact only personal lead/consent fields for expired unconverted leads while leaving student fee accounts, receipts, and audit entries intact for statutory retention.
- **Duplication Prevention (`BUG-AUD-01` & `B5`):** Enforces canonical 10-digit Indian mobile normalization on both lead intake (`409 DUPLICATE_LEAD`) and fee account creation (`409 DUPLICATE_FEE_ACCOUNT`, sibling-safe via `(phone, studentName, classBatch)`), plus idempotency keys on receipts, webhooks, and queued jobs.

## 3. Verification Boundaries

- **Verified Locally on Real Postgres Engine (`PGlite` PostgreSQL 17 WASM):** `001`–`003` migrations apply cleanly without external extensions (`pgcrypto` removed), `409` CAS detects stale revisions without lost updates, `rate_limit_counters` SQL upsert enforces cross-instance quotas, `postgresRelationalSync` writes integer paise rows idempotently, and `eduyield_job_queue` transitions failed jobs cleanly to `dead_letter`.
- **Not Executed Locally (Runs in CI / Cloud):** Live networked two-process TCP PostgreSQL (`scripts/test-postgres-integration.mjs` targets `postgres:16-alpine` in GitHub Actions, unrun locally because Docker daemon was stopped) and timed restore drill against provisioned Neon `ap-south-1`.
