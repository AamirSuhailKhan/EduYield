# EduYield — Repository Inventory

**Git Branch:** `fix/audit-remediation`  
**Baseline HEAD:** `db4ca41fb0589b18a51fed685e76b5f761807b73`  
**Runtime Observed:** Node `v24.14.1`, npm `11.11.0`, TypeScript `7.0.2` check (`tsc --noEmit`), Vite `v8.4.2`, React `19`, Tailwind CSS `4`, Express `4` (`package.json`), `pg@^8.23.1`, `@electric-sql/pglite@^0.6.3`.  
**Tracked Files:** `134` files across `src/`, `server.ts`, `scripts/`, `deploy/`, `docs/`, `public/`, and `reports/baseline/`.

## Layer Breakdown
- **Server Entry & Express API (`server.ts`, `src/server/app.ts`, `src/server/csp.ts`):** Graceful shutdown, Postgres + PGlite/JSON persistence wiring, TLS `resolvePgPoolConfig`, Firebase Bearer + Emulator lookup (`verifyFirebaseBearerToken`), 13-role RBAC middleware, rate limiter, W3C trace telemetry, Razorpay/Messaging/Telephony/Meta webhook handlers, B2B quote, PDF receipt stream, durable queue routes, and Gemini AI proxy (`ENABLE_AI=false`).
- **Domain Engines (`src/utils/*.ts`):**
  - `revenueLogic.ts`: INR formatting, Indian phone normalization, admissions & fee metrics, CSV mapper/validator/formula guard, inline CSV editor (`inspectCsvImportTable`, `applyCsvRowCellEdits`).
  - `pilotSafety.ts`: Integer-paise (`asPaise`), `computePaymentPatch`, `computeConcessionPatch`, IST quiet hours (`indiaHour`), `firstCallTask`, `feeReviewTask`.
  - `rbac.ts`: 13 roles, 27 permissions, `authorizeTenantAction` (tenant, branch, linked-student, MFA).
  - `tenantEngine.ts` & `tenantPersistence.ts` & `postgresRelationalSync.ts`: Multi-tenant state store, snapshot CAS (`409`), relational table sync (`ENABLE_RELATIONAL_SYNC`), DSAR export/anonymize, retention sweep, SHA-256 backups, stage approval workflow, support impersonation grants, settlement reconciliation.
  - `durableJobQueue.ts`, `commsEngine.ts`, `workflowEngine.ts`, `installmentEngine.ts`, `impactEngine.ts`, `lifecycleEngine.ts`, `leadIntake.ts`, `xlsxImport.ts`, `pdfReceipt.ts`, `rateLimiter.ts`, `telemetry.ts`, `serverSecurity.ts`.
- **Integrations (`src/integrations/contracts.ts`, `src/integrations/adapters.ts`):** Flag-gated Razorpay/Cashfree, Meta BSP/TRAI DLT, Exotel telephony, Meta Lead Ads, `pg-boss` queue, PDF receipts, B2B GST quote, support grants.
- **Database Migrations (`docs/migrations/`):** `001_initial_schema.sql`, `002_remediation_tables.sql`, `003_durable_ops_and_epics.sql` + Firestore (`firestore.rules`, `firestore.indexes.json`).
- **Frontend (`src/App.tsx`, `src/components/*.tsx`, `src/lib/*.ts`):** Lazy-loaded marketing + 8-module workspace (`OverviewView`, `AdmissionsDeskView`, `FeeDeskView`, `TaskQueueView`, `PlaybooksAiView`, `AuditImportView`, `ParentPortalView`, `GovernanceView`) + `LandingPage`, `AuthModal`, `TimelineDrawer`, `ErrorBoundary`, `Brand`, `useDialogFocus`.
- **Operations & Scripts (`scripts/*.mjs`, `scripts/*.ts`, `render.yaml`, `Dockerfile`, `deploy/cloud-run-asia-south1.yaml`, `.github/workflows/verify.yml`):** Full CI + Chrome CDP E2E + load benchmark + Firebase Emulator smoke + bundle budget gate.
