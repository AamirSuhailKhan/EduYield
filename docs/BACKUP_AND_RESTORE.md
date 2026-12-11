# EduYield — Backup & Restore Runbook

**Status:** **NOT VERIFIED / BLOCKED** (no live staging/production Firebase database provisioned yet).

---

## 1. Backup Policy (Required Before First Real Pilot Data)
- **Scheduled Firestore Exports:** Daily automated `gcloud firestore export` to a versioned, encrypted GCS bucket in `asia-south1` (Mumbai) with uniform bucket-level access and retention lock.
- **Point-in-Time Recovery (PITR):** Enable Firestore PITR on staging/production databases to recover from accidental logical corruption within the retention window.
- **Pre-Migration Snapshots:** Always trigger a manual export before deploying schema changes, rule updates, or bulk administrative scripts.

## 2. Target Recovery Objectives (Pilot Targets)
- **RPO (Recovery Point Objective):** <= 24 hours (daily export) or <= 1 hour (with PITR enabled).
- **RTO (Recovery Time Objective):** <= 2 hours to restore into an isolated verification database and cut over.

## 3. Restore Verification Drill (Mandatory Monthly / Pre-Pilot)
1. Provision an isolated scratch/staging Firestore database (never overwrite production directly during a drill).
2. Import the latest scheduled GCS export (`gcloud firestore import gs://<backup-bucket>/<timestamp>`).
3. Verify document counts across `institutes`, `leads`, `feeAccounts`, `payments`, `tasks`, and `interactions`.
4. Spot-check financial totals (`totalFee`, `paidAmount`, `concessionAmount`) and confirm `payments` receipt hashes match ledger totals.
## 4. Automated Local Persistence & Migration Verification
Run `node --experimental-strip-types scripts/verify-backup-and-migration.mjs` (included in `.github/workflows/verify.yml`) to verify:
1. Full `JsonFileTenantPersistence` write -> restore -> tamper-version rejection round-trip in an isolated temp directory.
2. Transaction boundaries (`BEGIN`/`COMMIT`) and non-destructive DDL checks on `docs/migrations/001_initial_schema.sql`.
3. JSON schema validity on `firestore.indexes.json` and 42-file source credential leak scan (`src/`, `server.ts`, `.env.example`).

Note: Managed cloud backup/PITR verification against live `asia-south1` Firestore/Cloud SQL instances still requires staging project provisioning.
