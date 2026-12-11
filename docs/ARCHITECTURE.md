# EduYield — System Architecture

## 1. Current Architecture (Implemented Pilot & RBAC Server Candidate)

```text
+------------------------------------------------------------------------+
| Browser Client (React 19 + TypeScript + Vite 8 + Tailwind CSS 4)       |
| - / & /welcome : LandingPage + Anti-spam Demo Intake + ROI Worksheet   |
| - /workspace   : Code-split 8-module Workspace (RBAC Server / Firestore|
|                  Owner fallback / Offline Sample Demo)                 |
| - Pure Logic   : revenueLogic, pilotSafety, rbac, commsEngine,         |
|                  workflowEngine, installmentEngine, impactEngine,      |
|                  lifecycleEngine                                       |
+---------------------------+--------------------------+-----------------+
                            |                          |
            Firebase Auth + | HTTPS                    | HTTPS (Bearer ID Token)
            Firestore SDK   | (Owner Fallback)         |
                            v                          v
+---------------------------+--------+    +------------+-----------------------------+
| Google Firebase                    |    | Express 4 Server (server.ts + app.ts)    |
| - Firebase Auth (Verified Token)   |    | - Serves Vite (dev) / dist/ (prod)       |
| - Firestore (firestore.rules +     |    | - Security headers + CSP + graceful stop |
|   firestore.indexes.json)          |    | - GET /api/health & /api/admin/* (MFA)   |
|   * /users, /institutes, /payments |    | - /api/tenants/* (13-role RBAC, /notes,  |
|   * /leads, /feeAccounts, /tasks   |    |   /workspace, /installments, /refunds,   |
|   * /interactions (append-only)    |    |   /payment-intents, /courses, /archive,  |
|                                    |    |   /privacy/retention-sweep, /dsar/*)     |
|                                    |    | - JsonFileTenantPersistence (SHA-256     |
|                                    |    |   verified backups) & PostgresTenant-    |
|                                    |    |   Persistence async snapshot adapter     |
|                                    |    | - POST /api/webhooks/razorpay (disabled) |
|                                    |    | - POST /api/ai/* (ENABLE_AI=false)       |
+------------------------------------+    +------------------------------------------+
```

### Architectural Strengths Preserved
- **Clean client/server secret separation**: Server credentials (`GEMINI_API_KEY`, `RAZORPAY_WEBHOOK_SECRET`) stay strictly server-side in Express (`server.ts`); browser holds only public Firebase config.
- **Deterministic pure business domain**: Financial calculations, SLA timing, IST quiet hours, and CSV parsing/export live in framework-free TypeScript (`src/utils/`) verified by Node's native test runner.
- **Strict fail-closed Firestore security rules**: Default deny (`/{document=**}`), verified email check, owner match (`ownsInstitute`), immutable receipts and audit logs, atomic payment receipt requirement (`getAfter`), and terminal lead lock.

### Architectural Limitations (Pilot -> Commercial Gap)
1. **Owner-Only Client Writes vs. Authoritative Backend**:
   - Currently, `firestoreStore.ts` writes directly from the browser SDK under owner-only Firestore rules. Multi-role staff (`Counsellor`, `Accountant`, `EduYield Ops Executive`), webhook reconciliation, scheduled reminders, and cross-branch permissions **cannot** rely safely on client SDK rules alone.
2. **Full-Collection Client Reads**:
   - `fetchWorkspaceData(uid)` loads entire collections (`institutes`, `leads`, `feeAccounts`, `tasks`, `interactions`, `payments`) into React memory. Beyond ~1,000–2,000 records per tenant, pagination, server filtering, and composite indexes are mandatory.
3. **Database Engine Choice (Firestore vs. PostgreSQL)**:
   - Playbook §5 originally proposed PostgreSQL + Row-Level Security. Source uses Firestore.
   - **Decision**: Retain Firestore for the controlled 1–3 pilot validation phase (avoiding an unvalidated rewrite before proving GTM). Plan a clean **Backend API Abstraction Layer** (`Express` + Firebase Admin SDK for P0 multi-role/webhooks, evaluating PostgreSQL migration at P1 only if relational reporting, multi-installment allocations, and complex joins justify it).

---

## 2. Target Modular Production Architecture (17-System Blueprint)

To grow cleanly without microservices bloat, organize the Express backend into **domain modules** sharing a single deployable server + background worker process:

| Domain Module | Responsibility | Isolation & Boundary |
| --- | --- | --- |
| `auth-rbac` | Session validation, tenant membership lookup, role permission enforcement (`PERMISSION_MATRIX.md`), audit logging | Middleware resolves `(userId, tenantId, role)` from server DB; ignores client tenant claims |
| `tenants-onboarding` | Institutions, branches, academic sessions, settings, guided setup, CSV/XLSX import jobs | All records keyed by `instituteId` (+ optional `branchId`) |
| `admissions-desk` | Leads, sources, SLA engine, stage transitions, demo scheduling, lost reasons, Lead->Enrollment conversion | Enforces stage machine & lead-to-student linkage |
| `fee-desk` | Fee plans, installments, integer-paise ledgers, concessions, promises, holds, disputes, adjustments | Financial mutations only via atomic DB transactions |
| `payments-reconciliation` | Razorpay/Cashfree hosted links, webhook HMAC verification, idempotency store, bank CSV matching, receipts | Zero card/UPI storage; direct settlement to school MID |
| `comms-centre` | Official WhatsApp BSP, SMS DLT, Email, Telephony adapters, template registry, consent & opt-out checks | Mandatory pre-send policy gate (`hold`, `optOut`, `quietHours`, `dailyCap`) |
| `workflow-worker` | BullMQ / Cloud Tasks durable jobs: Minute-0, SLA alerts, T-7..T+30 cadences, daily digest | Idempotency keys per `(entityId, trigger, calendarDay)` + dead-letter queue |
| `ops-centre` | Cross-tenant EduYield operator queues, shift handovers, QA scorecards, supervisor escalations | Explicit time-limited `operatorAssignments` per institution |
| `analytics-impact` | Verified KPIs, ageing, attribution baselines separating accelerated vs. incremental revenue | Read-only analytical queries with data-freshness timestamps |
| `parent-portal` | Mobile-first parent auth (OTP/magic link), balances, hosted pay links, receipts, callback/dispute requests | Scoped strictly to `guardianId` + linked `studentIds` |
| `privacy-compliance` | Consent ledger, DSAR export/correction/deletion requests, retention sweeper, breach register | No Aadhaar/biometrics; PII redacted in logs |
| `ai-copilot` | Opt-in Gemini adapter with PII screening, prompt templates, human-review queue, token/cost budget | Never mutates ledgers, stages, or auto-sends messages |
| `platform-admin-billing` | Super-admin tenant lifecycle, feature flags, EduYield B2B retainer/usage invoicing | Strictly isolated from school fee funds |
