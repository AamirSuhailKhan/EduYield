# EduYield — Database Schema & Data Model

## 1. Currently Implemented Firestore Collections (`firestore.rules`)

All active collections enforce owner-level tenant isolation (`ownerId == request.auth.uid && isVerifiedUser()`) and `ownsInstitute(instituteId)` validation on child records.

```text
users/{userId}
  - uid, email, displayName, role ('Owner'), createdAt, updatedAt

institutes/{instituteId}
  - id, ownerId, name, city, segment, deskMode, monthlyAdSpend,
    avgAdmissionValue, activeStudents, retainerFee, performanceRate,
    createdAt, updatedAt
  └── payments/{paymentId}  (SHA-256 of uid|instituteId|NORMALIZED_REF)
        - id, ownerId, instituteId, accountId, amount, mode,
          reference, source ('manual'), createdAt   [IMMUTABLE]

leads/{leadId}
  - id, ownerId, instituteId, studentName, guardianName, phone,
    courseInterest, source, campaign, stage, temperature,
    decisionMaker, assignedTo, firstContactedAt, responseMinutes,
    demoSlot, feeValue, lostReason, preferredLanguage, lastNote,
    createdAt, updatedAt  [Locked once stage in ['Admitted', 'Lost']]

feeAccounts/{accountId}
  - id, ownerId, instituteId, studentName, guardianName, phone,
    classBatch, termLabel, totalFee, concessionAmount,
    concessionReason, concessionApprover, paidAmount, dueDate,
    daysOverdue, paymentMode, reconciliationStatus, autoPayEnrolled,
    holdSensitive, holdReason, promiseStatus, promiseDate,
    promiseAmount, preferredLanguage, cadenceStage, lastOutboundAt,
    lastPaymentId, createdAt, updatedAt  [Delete forbidden]

tasks/{taskId}
  - id, ownerId, instituteId, desk, entityId, contactName,
    studentName, phone, channel, title, assignee, dueAt,
    slaMinutes, elapsedMinutes, status, priority, outcome, notes,
    preferredLanguage, createdAt, updatedAt

interactions/{interactionId}
  - id, ownerId, instituteId, entityId, entityType ('lead'|'fee'),
    channel, actor, outcome, summary, timestamp, createdAt  [APPEND-ONLY]
```

### Financial Integrity Rules
- `payments/{paymentId}` creation **must** happen in the same Firestore transaction as `feeAccounts/{accountId}` `paidAmount` increment (`getAfter` verification).
- Duplicate `reference` per `(uid, instituteId)` deterministically hashes to the same `paymentId`, preventing race-condition duplicate entries.
- `interactions` and `payments` disallow `update` and `delete` by normal clients.

---

## 2. Planned P0/P1 Multi-Role & PostgreSQL Production Schema

Version-controlled SQL migration baseline added at [`docs/migrations/001_initial_schema.sql`](./migrations/001_initial_schema.sql) (PostgreSQL 15+) covering all entities (`tenants`, `branches`, `academic_sessions`, `courses`, `users`, `roles`, `role_permissions`, `memberships`, `staff_invitations`, `guardians`, `leads`, `lead_activities`, `students`, `enrollments`, `fee_plans`, `fee_accounts`, `fee_installments`, `payment_transactions`, `ledger_entries`, `payment_allocations`, `refunds`, `adjustments`, `settlements`, `payment_commitments`, `disputes`, `consent_records`, `communication_templates`, `conversations`, `messages`, `tasks`, `workflow_definitions`, `workflow_executions`, `integration_configs`, `webhook_events`, `import_jobs`, `support_tickets`, `subscriptions`, `audit_logs`, `impact_reports`) with `BIGINT *_paise` financial columns, `ON DELETE RESTRICT` accounting safeguards, unique idempotency indexes, and zero Aadhaar/biometric fields.

Active runtime store (`TenantDataStore` + `JsonFileTenantPersistence`) currently implements core collections above in `.data/eduyield-tenants.json`; migrating `TenantPersistenceAdapter` to execute against PostgreSQL using `001_initial_schema.sql` is the horizontal scaling target.

```text
tenants/{instituteId}
  ├── branches/{branchId} (name, city, address, workingHoursIST)
  ├── academicSessions/{sessionId} (label, startDate, endDate, active)
  ├── memberships/{userId} (role, branchIds[], status: 'active'|'suspended', invitedBy)
  ├── guardians/{guardianId} (name, phone, email, preferredLanguage, consentStatus, optOutChannels[])
  ├── students/{studentId} (guardianId, name, dobOptional, leadId, enrollmentStatus)
  ├── feePlans/{planId} (sessionId, courseId, installments[])
  ├── ledgerEntries/{entryId} (accountId, type: 'charge'|'payment'|'concession'|'refund'|'adjustment', amountPaise, idempotencyKey, createdBy)
  ├── webhookEvents/{provider_eventId} (provider, signatureVerified, status, processedAt)
  ├── importJobs/{jobId} (type, totalRows, importedRows, duplicateRows, errorRows, createdBy)
  ├── workflows/{workflowId} & workflowExecutions/{execId}
  ├── supportTickets/{ticketId} & impactReports/{reportId}
  └── auditLogs/{logId} (actorUid, role, action, targetPath, beforeHash, afterHash, ipHash, createdAt)
```

### Indexing & Retention Targets
- Required composite indexes before production volume: `(instituteId, stage, createdAt DESC)` on `leads`, `(instituteId, reconciliationStatus, dueDate ASC)` on `feeAccounts`, `(instituteId, status, dueAt ASC)` on `tasks`, `(instituteId, entityId, createdAt DESC)` on `interactions`.
- Financial `ledgerEntries`, `payments`, and `auditLogs`: retain per Indian tax/accounting statutory timelines (minimum 8 years, subject to legal/CA sign-off).
- Unconverted/opted-out marketing leads: configure automatic purge/anonymization per signed institution DPA.
