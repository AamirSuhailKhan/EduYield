# EduYield — Incident Response & Breach Runbook

**Status:** Draft Operational Procedure (must be paired with legal escalation contacts before live pilot activation).

---

## 1. Incident Severity Levels
- **SEV-1 (Critical):** Cross-tenant data exposure, unauthorized financial ledger modification, active credential/secret leak, or data loss.
- **SEV-2 (High):** Production outage, broken authentication, payment webhook signature failure / missed reconciliation, or accidental outbound message during quiet hours / to Hold accounts.
- **SEV-3 (Medium):** Non-critical UI bug, degraded AI copilot availability, single-row CSV import failure.

## 2. Immediate Containment Playbook
1. **Isolate & Disable:**
   - Secret leak: Revoke compromised API/webhook keys immediately; rotate in secret manager.
   - AI or webhook issue: Set `ENABLE_AI=false` or `ENABLE_PAYMENT_WEBHOOKS=false` and restart service.
   - Tenant breach / compromised account: Disable Firebase Auth user (`disabled: true`) and revoke refresh tokens immediately; lock affected tenant if needed.
   - Bad rule deployment: Roll back `firestore.rules` to last known-good Git commit.
2. **Preserve Evidence:** Capture PII-redacted server logs, Firestore audit entries, and exact UTC/IST timestamps without modifying `interactions` or `payments`.
3. **Assess Scope:** Identify exact affected `instituteId` tenants, record types, and whether minor/children PII or financial data was impacted.
4. **Notify & Remediate:**
   - Follow signed institution DPA notification timelines and applicable Indian statutory breach-reporting timelines (DPDP Act / CERT-In as advised by legal counsel).
   - Communicate honestly with affected institution Owners/Principals—never minimize or conceal confirmed impact.
5. **Post-Incident Review:** Write root-cause analysis within 48 hours, add regression tests preventing recurrence, and record closure.
