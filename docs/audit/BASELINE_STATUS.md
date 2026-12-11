# EduYield — Baseline Status (Commit `db4ca41`)

Measured directly from repository inspection and command execution on **2026-12-11** prior to this final audit pass:

| Check | Baseline Command | Result at `db4ca41` | Notes |
| --- | --- | --- | --- |
| Dependency Audit | `npm audit --omit=dev` | **PASS (`0` vulnerabilities)** | `pg@^8.23.1`, `tsx@^4.21.0`, no vulnerable `exceljs` |
| Static Typecheck & Rules Lint | `npm run lint` | **PASS (`0` errors)** | `tsc --noEmit && eslint firestore.rules` |
| Unit / PGlite / HTTP Suite | `npm test` | **PASS (`92/92`)** | Zero skipped tests; PGlite 17 WASM + HTTP E2E |
| Production Bundle & Budget | `npm run build` | **PASS (`30` chunks, top `427.68 kB`)** | Zero Vite chunk warnings; `check-bundle-size.mjs` OK |
| Syntax, Migrations & Smoke | `npm run verify:prod` | **PASS (`67` TS/TSX files)** | `001`–`003` SQL migrations & production boot verified |
| Chrome CDP Interactive E2E | `EDUYIELD_REQUIRE_BROWSER=true npm run test:browser` | **PASS (`3` viewports, `7` flows)** | Verified `1440px`, `390px`, `320px`; remaining `10` widths from `§9` not yet tested at baseline |
| Firebase Auth + Firestore Emulator | `firebase-tools@13.35.1 emulators:exec` | **PASS (`code 0`)** | Firestore rules + Express token verification tested (`3b1a1dc` baseline) |
| Timed Load & Restore | `npm run benchmark` | **PASS (`0` fails)** | `10,000` records (`8.13 MB` restore `73ms`), `1,000` reqs (`p50 39.65ms`, `p95 81.84ms` recorded earlier at `3b1a1dc`) |

## Newly Confirmed Defects & Gaps Found During Deep Audit (vs Prompt Requirements)
1. **BUG-AUD-01 (`P1` Financial Integrity):** `TenantDataStore.addFeeAccount` and `handleConvertLeadToFee` allow creating duplicate `FeeAccountRecord` ledgers for the same `(instituteId, normalizedPhone, studentName, classBatch)` (e.g., double-clicking "Create Fee Account" on an admitted lead).
2. **BUG-AUD-02 (`P1` Security / Branch Isolation):** Branch-restricted `TenantMembership.branchIds` enforcement covers list queries and creations (`GET`/`POST /leads`, `GET`/`POST /fee-accounts`), **but** individual lead stage mutations and fee-account mutations/reads (`/:accountId/payments`, `concessions`, `hold`, `promise`, `reconciliation`, `refunds`, `installments`, `payment-intents`, `payment-links`, `leads/:leadId/stage`, `stage-approval-request`) do not verify that the existing record's `branchId` is within `membership.branchIds`.
3. **BUG-AUD-03 (`P2` Routing, 404 & Indexing):** Unknown frontend paths render `LandingPage` with HTTP `200`; `/workspace` lacks dynamic `<meta name="robots" content="noindex, nofollow" />`; `/robots.txt` (`Sitemap: /sitemap.xml`) and `/sitemap.xml` return relative `<loc>` paths rather than host-qualified canonical URLs.
4. **BUG-AUD-04 (`P2` Verification Gap):** Browser responsive testing covered `320`, `390`, `1440` (`3` of `13` viewports in §9) and did not explicitly exercise `/privacy`, `/terms`, `/trust`, `/security`, `/pricing`, `/demo`, and `404` unknown route UI + Escape-key modal focus restoration in Chrome.
5. **BUG-AUD-05 (`P2` Documentation Drift):** `docs/COMPLETE_BUGS_GAPS_AND_FIX_GUIDE.md` and `docs/LAUNCH_READINESS.md` still carry stale baseline metrics (`f8a9d40`, `51/51` tests, unfixed B1–B9 descriptions).
