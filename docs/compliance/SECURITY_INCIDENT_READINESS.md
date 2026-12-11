# EduYield Security, Backup & Incident Readiness (`LB-02`)

> **OPERATIONAL HONESTY:** Software safeguards (PII scrubbing, optional AES-256-GCM snapshot encryption, SHA-256 verification, HTTPS alert webhooks, and Sentry DSN support) are implemented in code. However, provisioning off-site India-region cloud storage, designating a Grievance Officer, executing live staging restore timing drills, and verifying legal CERT-In / DPDP breach reporting obligations remain open under `LB-02`.

## 1. Technical Safeguards Implemented

| Control Area | Implementation Evidence | Current Mode / Requirement |
|---|---|---|
| **Privacy-Safe Logging** | `redactLogText()` in `src/utils/telemetry.ts` and `src/utils/serverSecurity.ts` strips 10-digit Indian phone numbers (`[PHONE_REDACTED]`), emails (`[EMAIL_REDACTED]`), and tokens before logging or reporting | Active unconditionally |
| **Error Monitoring Configuration** | `TelemetryTracker` in `src/utils/telemetry.ts` pushes error metadata to `SENTRY_DSN` with `request_id` and `trace_id` tags when configured | Dormant until `SENTRY_DSN` set in host env |
| **Security Alerting** | `TelemetryTracker.dispatchSecurityAlert()` posts zero-PII JSON alerts to `ERROR_ALERT_WEBHOOK_URL` (auto-dispatched when any `LB-*` launch gate is rejected or expired) | Dormant until HTTPS `ERROR_ALERT_WEBHOOK_URL` set |
| **Encrypted Backups** | `JsonFileTenantPersistence.createBackupSnapshot()` & `restoreFromBackupFile()` in `src/utils/tenantPersistence.ts` encrypt snapshots using `AES-256-GCM` + `scryptSync` key derivation + 12-byte random IV + GCM auth tag when `EDUYIELD_BACKUP_ENCRYPTION_KEY` (>=16 chars) is set | Verified in unit tests; key must be provisioned via Cloud Secret Manager in production |
| **Backup Integrity Verification** | Every backup embeds a SHA-256 digest of the canonical snapshot JSON and rejects any corrupted or tampered payload prior to restore | Active unconditionally |
| **Off-Site Backup Hooks** | `TelemetryTracker.getTelemetryConfigSummary()` surfaces `offsiteBackupConfigured` from `EDUYIELD_OFFSITE_BACKUP_DIR` / `EDUYIELD_BACKUP_BUCKET_URI` | Requires external Mumbai (`asia-south1` / `ap-south-1`) immutable object storage bucket + automated cron upload |
| **Tracing & Request Correlation** | `attachTelemetryMiddleware()` generates/propagates `X-Request-Id` and W3C `traceparent` headers and aggregates route p50/p95 latencies | Active unconditionally |

---

## 2. Recovery Objectives (Targets Pending Production Timing Drill)

- **Target RPO (Recovery Point Objective):** `<= 15 minutes` via managed Postgres continuous PITR (Neon) + daily encrypted off-site snapshot exports. *(Unverified on live load until Neon clone restore timing drill executes.)*
- **Target RTO (Recovery Time Objective):** `<= 2 hours` for full schema migration (`001_initial_schema.sql`) + verified encrypted snapshot restore on fresh compute instance.

---

## 3. Isolated Backup Restore Drill Procedure

1. Never overwrite a running database directly during a restore drill. Provision an isolated Neon branch or temporary PostgreSQL database.
2. Export `EDUYIELD_BACKUP_ENCRYPTION_KEY` securely in the isolated shell session (never commit or log).
3. Run integrity & decryption check (`restoreFromBackupFile` + `SHA-256` match check) against the latest off-site encrypted archive.
4. Apply idempotent schema migrations (`docs/migrations/001_initial_schema.sql`), replay/restore snapshot rows, start Express server with health probe `GET /api/health`, and verify record counts & PA-receipt hashes match.
5. Apply any DSAR erasure requests recorded since the backup timestamp before promoting a restored replica.
6. Record measured start time, completion time, row counts, and engineer sign-off in `EXTERNAL_APPROVAL_REGISTER.md` under `LB-02`.

---

## 4. Incident Response Runbook & Escalation Matrix

### Severity Classification
- **SEV-1 (Critical):** Suspected unauthorized cross-tenant read/write, credential compromise, payment webhook key leak, or unencrypted PII exposure.
- **SEV-2 (High):** Unplanned API outage `> 15 min`, database corruption, rate-limit store failure on auth routes, or backup job failure `> 24h`.
- **SEV-3 (Medium/Low):** Non-PII UI defect, latency spike without errors, failed single synthetic import.

### Security Responsibility Matrix

| Phase | Action Owner | Backup Owner | Verification / Escalation |
|---|---|---|---|
| **Detection & Triage (0–15m)** | On-Call Engineer / CTO | DevOps Lead | Inspect `/api/admin/telemetry`, `ERROR_ALERT_WEBHOOK_URL` payload, Postgres audit logs |
| **Containment (15–60m)** | CTO / Security Lead | Platform Admin | Revoke affected sessions/tokens (`revoke`), toggle failing feature flags to `false`, mark affected `LB-*` gate `REJECTED` via `PUT /api/admin/launch-gates/:blockerId` |
| **Forensics & Eradication** | Security Lead | Backend Lead | Rotate Firebase/Webhook/Backup keys; verify SHA-256 backup chain; inspect `X-Request-Id` & `traceparent` logs |
| **External Notification Assessment** | Designated Grievance Officer *(Unassigned)* + Privacy Counsel | Founder | Assess statutory triggers (requires external legal confirmation below) |

### Incident Reporting Template

```markdown
- Incident ID: INC-YYYYMMDD-XX
- Severity: [SEV-1 | SEV-2 | SEV-3]
- Detected At (IST):
- Contained At (IST):
- Affected Tenants / Record Counts (Zero Raw PII):
- Root Cause Summary:
- Actions Taken (Keys Rotated, Flags Disabled, Launch Gates Updated):
- Legal Counsel Notification Assessment: [Pending Counsel Review]
```

### Statutory Notification Obligations Requiring External Legal Verification
> **[REQUIRES QUALIFIED COUNSEL VERIFICATION]:** Under Indian law, cyber incidents listed in CERT-In Directions (28 April 2022) carry a **6-hour** reporting obligation from detection/notice, and personal data breaches under the **DPDP Act, 2023 (Section 8(6))** carry statutory notification obligations to the Data Protection Board of India and affected Data Principals (and Customer Data Fiduciaries under the DPA). Legal counsel must ratify exact triggers, thresholds, and authorized signatories before onboarding real students (`LB-01` & `LB-02`).
