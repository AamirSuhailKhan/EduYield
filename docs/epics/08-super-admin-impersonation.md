# Epic 08 — Super Admin Time-Limited Approved Support Impersonation

**Feature Flag:** `ENABLE_SUPPORT_IMPERSONATION=false`  
**Contract Stub:** `SupportImpersonationGrant` in `src/integrations/contracts.ts`  
**Mandatory Gate:** Do **NOT** implement unrestricted impersonation or bypass tenant isolation. Requires customer-signed approval record + immutable append-only audit logging.

## Design Specification
1. **Explicit Customer Approval Workflow:**
   - An institution owner/authorized administrator must explicitly issue a **time-limited support grant** (max TTL e.g. 60 minutes, narrowed scope such as `read_only_diagnostics`, linked to a specific support ticket ID).
2. **MFA-Verified Super Admin Session & Revocability:**
   - Only `EDUYIELD_SUPER_ADMIN_UIDS` accounts with verified MFA (`mfaVerified === true`) can activate an approved support grant, producing a short-lived scoped grant record (never mutating underlying user credentials or bypassing tenant ownership checks).
   - The institution owner can revoke an active support grant instantaneously (`POST /api/tenants/:id/support-grants/:grantId/revoke`).
3. **Immutable Append-Only Audit Trail:**
   - Log grant creation, impersonation session start, every route accessed while operating under the grant (`actorRole: 'EduYield Support Grant'`, original `superAdminUid`, `grantId`, `ticketId`), and grant expiration/revocation into an append-only audit log table (`audit_logs` + DB trigger blocking `UPDATE`/`DELETE`).
