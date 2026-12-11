# EduYield — Performance, Bundle & Scalability Report

Measured directly against current `fix/audit-remediation` build on Node `v24.14.1`:

## 1. Frontend Build & Chunk Sizes (`npm run build` — `vite build && node scripts/check-bundle-size.mjs`)

- **Build Duration:** `1.44s` (`2301` modules transformed, `0` warnings)
- **CSS Bundle:** `dist/assets/index-*.css` (`60.44 kB`, gzip `13.51 kB`)
- **JS Budget Gate (`< 490 kB` max chunk):** **PASS (`30` chunks checked, `legacyFirestoreFallback: false`)**
  - Largest chunks:
    - `vendor-charts`: `427.68 kB` (`121.90 kB` gzip) — lazy loaded only for workspace analytics charts
    - `vendor-react`: `206.59 kB` (`64.83 kB` gzip)
    - `vendor-firebase`: `156.13 kB` (`46.01 kB` gzip)
    - `index` entry: `93.39 kB` (`27.02 kB` gzip)
    - Route modules (`LandingPage`, `OverviewView`, `AdmissionsDeskView`, `FeeDeskView`, `GovernanceView`, etc.): cleanly code-split between `6.60 kB` and `53.00 kB`.
  - Baseline vs Current improvement: Eliminated the prior `500.26 kB` `vendor-firestore` warning (`-100%` Firestore tenant bloat in default builds).

## 2. Backend Throughput & Timed Restore Benchmark (`npm run benchmark`)

Executed `scripts/benchmark-load-and-restore.mjs` cleanly:
- **Seeded Synthetic Records:** `10,000` records seeded in `26 ms`
- **SHA-256 Verified Snapshot Backup:** `8,131,330` bytes (`8.13 MB`) serialized & hashed in `41 ms`
- **Verified Snapshot Restore:** Full checksum validation & rehydration completed in `60 ms`
- **HTTP Concurrent Load Test (`/api/tenants` + `/api/health` + reads):**
  - `totalRequests`: `1,000`
  - `concurrency`: `50`
  - `failures`: `0`
  - `totalLoadMs`: `889 ms`
  - `p50Ms`: **`32.75 ms`**
  - `p95Ms`: **`66.56 ms`**

## 3. Scaling Assumptions & Bottlenecks Tracked Honest Limits

- **Single-Container Memory Cache:** Current runtime uses `TenantDataStore` hydrated in Node memory with CAS writes to Postgres (`maxScale: 1` configured safely in `cloud-run-asia-south1.yaml` and `render.yaml`). Scaling horizontally beyond 1 Node instance requires switching hot routes to direct transactional row queries (`ENABLE_RELATIONAL_SYNC` foundation is already in place via `postgresRelationalSync.ts`) rather than single-instance snapshot caching.
- **Database Cold Wake:** Neon Postgres Free suspends compute after 5 minutes of idle traffic; `resolvePgPoolConfig` sets `connectionTimeoutMillis: 15_000`, `idleTimeoutMillis: 20_000`, `max: 5`, and `saveAsync` retries once on transient cold-wake drops.
