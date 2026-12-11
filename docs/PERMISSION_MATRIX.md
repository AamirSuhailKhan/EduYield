# EduYield — Role-Based Access Control (RBAC) & Permission Matrix

## Current Status
- **Implemented Today (`firestore.rules`):** Single-owner verification (`role == 'Owner'` and `ownerId == request.auth.uid`). The workspace sidebar role selector is explicitly labeled **"Demo role preview (not access control)"** and disabled when signed in.
- **Target Model (P0 Backend Sprint):** Server-enforced membership matrix keyed by `(userId, instituteId, branchScope[])`. Sensitive financial edits, bulk exports, and tenant deletion require explicit permission + audit logging + MFA for privileged accounts.

## Permission Matrix

Legend: **V** = View, **C** = Create, **U** = Update, **A** = Approve, **E** = Export, **D** = Delete/Archive (`-` = Denied)

| Role | Tenant & Staff Admin | Leads & Admissions | Fee Ledgers & Receipts | Concessions & Refunds | Principal Holds | Bulk CSV Exports | Parent Portal / Own Child | Audit Logs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **EduYield Super Admin** | V,C,U,A (time-boxed support only) | V (audited support) | V (audited support) | - | - | - | - | V |
| **EduYield Ops Manager** | V (assigned tenants) | V,C,U (assigned) | V,C (manual log) | - | V,C (enable only) | - | - | V |
| **EduYield Desk Exec** | - | V,C,U (assigned queue) | V (assigned queue) | - | C (escalate hold) | - | - | V (own entity) |
| **QA Manager** | - | V (assigned) | V (notes/audit) | - | V | - | - | V |
| **Institution Owner** | V,C,U,A,D | V,C,U,E | V,C,U,A,E | V,C,U,A | V,C,U,A | V,E | - | V,E |
| **Principal / Director** | V,U | V,C,U,E | V,U,E | V,C,U,A | V,C,U,A | V,E | - | V |
| **Branch Manager** | V (own branch) | V,C,U,E (branch) | V,U,E (branch) | V,C (branch) | V,C,U (branch) | V,E (branch) | - | V (branch) |
| **Admission Counsellor** | - | V,C,U (assigned/branch) | - | - | - | - | - | V (lead) |
| **Finance Manager** | - | V (Admitted handoff) | V,C,U,A,E | V,C,U,A | V | V,E | - | V |
| **Accountant** | - | V (Admitted handoff) | V,C,U | V,C | V | E (ledger only) | - | V |
| **Institution Staff** | - | V,C (walk-in) | V (status only) | - | - | - | - | - |
| **Read-only Auditor** | V | V | V | V | V | E (signed audit) | - | V,E |
| **Parent / Guardian** | - | - | V (own child), C (dispute/pay) | - | - | - | V,C,U (prefs) | - |

### Mandatory Security Invariants
1. **No Self-Approval:** An operator or accountant requesting a concession/refund cannot approve their own request if dual-approval is enabled by the institution.
2. **Release Hold Protection:** Only `Principal`, `Finance Manager` (if delegated), or `Institution Owner` may release an active `Principal Hold`.
3. **Support Access Impersonation/View:** EduYield platform staff never obtain silent unrestricted access; support sessions require explicit tenant approval or logged ticket justification + expiry.
