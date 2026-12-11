# EduYield — Automated Test & Cross-Module Scenario Evidence

## 1. Automated Command Matrix (All Run Post-Code-Edits)

| Gate / Script | Command | Exit Code | Result Summary |
| --- | --- | --- | --- |
| Dependency Security | `npm audit --omit=dev` & `npm audit` | `0` | `found 0 vulnerabilities` across prod & dev trees |
| TypeScript & Rules Lint | `npm run lint` (`tsc --noEmit && eslint firestore.rules`) | `0` | `0` errors across all files |
| Unit, PGlite Postgres & HTTP API | `npm test` (`node --experimental-strip-types --test src/utils/*.test.ts`) | `0` | **`94/94` passed (`0` failed, `0` skipped)** |
| Production Bundle & Budget | `npm run build` | `0` | `30` chunks `< 490 kB`, `0` Vite warnings |
| Syntax, Migrations & Smoke | `npm run verify:prod` | `0` | `68` TS/TSX files typechecked, backup/restore & `001`–`003` migrations + HTTP smoke OK |
| Load & Timed Restore Drill | `npm run benchmark` | `0` | `10k` records (`8.13 MB` restore `60ms`), `1,000` reqs (`p50 32.75ms`, `p95 66.56ms`, `0` fail) |
| Headless Chrome CDP E2E | `EDUYIELD_REQUIRE_BROWSER=true npm run test:browser` | `0` | `13` landing viewports, `32` workspace tab checks, `404`/`/privacy`/Escape, `7` workflows (`0` errors) |
| Firebase Auth + Firestore Emulator | `npx --yes firebase-tools@13.35.1 emulators:exec --only auth,firestore --project demo-eduyield "node scripts/emulator-smoke.mjs && npx tsx scripts/emulator-express-smoke.ts"` | `0` | Unverified denial, owner isolation, immutable receipt, terminal lead lock + Express Auth `403`/`201` round-trip |

## 2. Cross-Module Scenario Coverage (§44)

| Scenario | Evidence File(s) & Test Verification | Status |
| --- | --- | --- |
| **A — New Institution & Onboarding** | `serverHttp.test.ts` (`/api/tenants`, invites, branches, onboarding CAS `409`), `emulator-express-smoke.ts` | **PASS** |
| **B — Admissions Pipeline & Stage Approval** | `leadDedupe.test.ts` (`409` dup & override), `phase3Implementations.test.ts` (Epic `05` manager approval), Chrome E2E | **PASS** |
| **C — Fee Lifecycle, Installments & UTR** | `pilotSafety.test.ts`, `auditRegressions.test.ts` (`409 DUPLICATE_FEE_ACCOUNT`), `phase3Implementations.test.ts`, Chrome E2E | **PASS** |
| **D — Parent Self-Service & Isolation** | `serverHttp.test.ts`, `phase3Implementations.test.ts` (PDF receipts `404` other student), Chrome E2E (`Parent Portal`) | **PASS** |
| **E — Communication Guard & Inbound Opt-Out** | `commsEngine.test.ts`, `workflowEngine.test.ts`, `phase3Implementations.test.ts` (`X-Hub-Signature-256` `STOP` opt-out) | **PASS** |
| **F — Multi-Tenant & Branch Isolation** | `rbac.test.ts`, `serverHttp.test.ts`, `auditRegressions.test.ts` (single-record cross-branch `403`), `emulator-smoke.mjs` | **PASS** |
| **G — Failure Recovery & Postgres CAS** | `tenantPersistence.test.ts`, `postgresLive.test.ts` (PGlite `409` CAS, queue recovery), `phase3Implementations.test.ts` (Neon retry, DLQ) | **PASS** |
| **H — Governance, Revocation & Super Admin Grants** | `serverHttp.test.ts` (role reassignment, revocation), `phase3Implementations.test.ts` (Epic `08` MFA diagnostic grants) | **PASS** |
| **I — CSV / `.xlsx` Import, Fixer & Rollback** | `revenueLogic.test.ts`, `xlsxImport.test.ts`, `serverHttp.test.ts`, Chrome E2E (`inlineCsvThreeBadRows` & `xlsxUploadImport`) | **PASS** |
