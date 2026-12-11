import { createHash } from 'node:crypto';
import type { SqlPoolClient, TenantStoreSnapshot } from './tenantPersistence.ts';
import { asPaise } from './pilotSafety.ts';

/**
 * Deterministically maps string entity IDs (e.g. "inst-...", "lead-...", "fee-...")
 * into valid RFC-4122 UUIDs so normalized 001_initial_schema.sql PostgreSQL tables
 * stay cleanly synchronized alongside CAS snapshot rows with full integer-paise fidelity.
 */
export function externalIdToUuid(rawId: string): string {
  const clean = (rawId || '').trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return clean.toLowerCase();
  }
  const hash = createHash('sha256').update(`eduyield:uuid:v1:${clean}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Synchronizes normalized core PostgreSQL tables (Migration 001 Option B) atomically
 * inside the active persistence transaction without rewriting historical payment_transactions or audit_logs.
 */
export async function syncSnapshotToRelationalTables(
  client: SqlPoolClient,
  snapshot: TenantStoreSnapshot,
): Promise<void> {
  const statusMap = new Map(snapshot.instituteStatuses ?? []);

  for (const inst of snapshot.institutes) {
    const tenantUuid = externalIdToUuid(inst.id);
    const status = statusMap.get(inst.id) ?? 'active';
    const monthlySpendPaise = asPaise(Math.max(0, inst.monthlyAdSpend || 0));
    const avgAdmPaise = asPaise(Math.max(0, inst.avgAdmissionValue || 0));

    await client.query(
      `INSERT INTO tenants (
         id, name, city, segment, desk_mode, monthly_ad_spend_paise,
         avg_admission_value_paise, active_students, status, updated_at
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         city = EXCLUDED.city,
         segment = EXCLUDED.segment,
         desk_mode = EXCLUDED.desk_mode,
         monthly_ad_spend_paise = EXCLUDED.monthly_ad_spend_paise,
         avg_admission_value_paise = EXCLUDED.avg_admission_value_paise,
         active_students = EXCLUDED.active_students,
         status = EXCLUDED.status,
         updated_at = NOW()`,
      [
        tenantUuid,
        inst.name.slice(0, 140),
        inst.city.slice(0, 80),
        inst.segment,
        inst.deskMode,
        monthlySpendPaise,
        avgAdmPaise,
        Math.max(0, Math.trunc(inst.activeStudents || 0)),
        status,
      ],
    );
  }

  for (const branch of snapshot.branches ?? []) {
    await client.query(
      `INSERT INTO branches (
         id, institute_id, name, city, working_hours_start_ist, working_hours_end_ist
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         city = EXCLUDED.city,
         working_hours_start_ist = EXCLUDED.working_hours_start_ist,
         working_hours_end_ist = EXCLUDED.working_hours_end_ist`,
      [
        externalIdToUuid(branch.id),
        externalIdToUuid(branch.instituteId),
        branch.name.slice(0, 100),
        branch.city.slice(0, 80),
        branch.workingHoursStartIst,
        branch.workingHoursEndIst,
      ],
    );
  }

  for (const lead of snapshot.leads) {
    const branchUuid = lead.branchId ? externalIdToUuid(lead.branchId) : null;
    const feePaise = asPaise(Math.max(0, lead.feeValue || 0));
    await client.query(
      `INSERT INTO leads (
         id, institute_id, branch_id, student_name, guardian_name, phone, course_interest,
         source, campaign, stage, temperature, decision_maker, first_contacted_at,
         response_minutes, demo_slot, fee_value_paise, lost_reason, preferred_language,
         last_note, created_at, updated_at
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7,
         $8, $9, $10, $11, $12, $13,
         $14, $15, $16, $17, $18, $19, $20, NOW()
       )
       ON CONFLICT (id) DO UPDATE SET
         branch_id = EXCLUDED.branch_id,
         student_name = EXCLUDED.student_name,
         guardian_name = EXCLUDED.guardian_name,
         phone = EXCLUDED.phone,
         course_interest = EXCLUDED.course_interest,
         stage = EXCLUDED.stage,
         temperature = EXCLUDED.temperature,
         first_contacted_at = EXCLUDED.first_contacted_at,
         response_minutes = EXCLUDED.response_minutes,
         demo_slot = EXCLUDED.demo_slot,
         fee_value_paise = EXCLUDED.fee_value_paise,
         lost_reason = EXCLUDED.lost_reason,
         last_note = EXCLUDED.last_note,
         updated_at = NOW()`,
      [
        externalIdToUuid(lead.id),
        externalIdToUuid(lead.instituteId),
        branchUuid,
        lead.studentName.slice(0, 120),
        lead.guardianName.slice(0, 120),
        lead.phone.slice(0, 24),
        lead.courseInterest.slice(0, 100),
        lead.source.slice(0, 40),
        lead.campaign.slice(0, 120),
        lead.stage.slice(0, 32),
        lead.temperature.slice(0, 16),
        lead.decisionMaker.slice(0, 20),
        lead.firstContactedAt,
        lead.responseMinutes,
        lead.demoSlot ? lead.demoSlot.slice(0, 80) : null,
        feePaise,
        lead.lostReason ? lead.lostReason.slice(0, 120) : null,
        lead.preferredLanguage.slice(0, 20),
        (lead.lastNote || '').slice(0, 600),
        lead.createdAt,
      ],
    );
  }

  for (const acc of snapshot.feeAccounts) {
    await client.query(
      `INSERT INTO fee_accounts (
         id, institute_id, student_name, guardian_name, phone, class_batch, term_label,
         total_fee_paise, concession_amount_paise, concession_reason, concession_approver,
         paid_amount_paise, due_date, payment_mode, reconciliation_status, autopay_enrolled,
         hold_sensitive, hold_reason, preferred_language, cadence_stage, last_outbound_at, updated_at
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4, $5, $6, $7,
         $8, $9, $10, $11,
         $12, $13::date, $14, $15, $16,
         $17, $18, $19, $20, $21, NOW()
       )
       ON CONFLICT (id) DO UPDATE SET
         student_name = EXCLUDED.student_name,
         guardian_name = EXCLUDED.guardian_name,
         phone = EXCLUDED.phone,
         concession_amount_paise = EXCLUDED.concession_amount_paise,
         concession_reason = EXCLUDED.concession_reason,
         concession_approver = EXCLUDED.concession_approver,
         paid_amount_paise = EXCLUDED.paid_amount_paise,
         payment_mode = EXCLUDED.payment_mode,
         reconciliation_status = EXCLUDED.reconciliation_status,
         hold_sensitive = EXCLUDED.hold_sensitive,
         hold_reason = EXCLUDED.hold_reason,
         cadence_stage = EXCLUDED.cadence_stage,
         last_outbound_at = EXCLUDED.last_outbound_at,
         updated_at = NOW()`,
      [
        externalIdToUuid(acc.id),
        externalIdToUuid(acc.instituteId),
        acc.studentName.slice(0, 120),
        acc.guardianName.slice(0, 120),
        acc.phone.slice(0, 24),
        acc.classBatch.slice(0, 80),
        acc.termLabel.slice(0, 60),
        Math.max(1, asPaise(acc.totalFee)),
        asPaise(Math.max(0, acc.concessionAmount)),
        acc.concessionReason ? acc.concessionReason.slice(0, 160) : null,
        acc.concessionApprover ? acc.concessionApprover.slice(0, 80) : null,
        asPaise(Math.max(0, acc.paidAmount)),
        acc.dueDate,
        acc.paymentMode.slice(0, 32),
        acc.reconciliationStatus,
        Boolean(acc.autoPayEnrolled),
        Boolean(acc.holdSensitive),
        acc.holdReason ? acc.holdReason.slice(0, 240) : null,
        acc.preferredLanguage.slice(0, 20),
        acc.cadenceStage.slice(0, 40),
        acc.lastOutboundAt,
      ],
    );
  }

  const validAccountIds = new Set(snapshot.feeAccounts.map((a) => a.id));
  for (const receipt of snapshot.payments) {
    if (!validAccountIds.has(receipt.accountId)) continue;
    // Append-only receipt invariant: never overwrite an existing payment_transactions record.
    await client.query(
      `INSERT INTO payment_transactions (
         id, institute_id, fee_account_id, amount_paise, mode, reference, source, status, verified, created_at
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10
       )
       ON CONFLICT (institute_id, UPPER(reference)) DO NOTHING`,
      [
        externalIdToUuid(receipt.id),
        externalIdToUuid(receipt.instituteId),
        externalIdToUuid(receipt.accountId),
        asPaise(receipt.amount),
        receipt.mode.slice(0, 32),
        receipt.reference.slice(0, 100),
        receipt.source,
        receipt.verified ? 'verified' : 'pending',
        Boolean(receipt.verified),
        receipt.createdAt,
      ],
    );
  }

  for (const audit of snapshot.auditLogs) {
    // Append-only immutable audit log invariant.
    await client.query(
      `INSERT INTO audit_logs (
         id, institute_id, actor_role, action, target_type, target_id, summary, created_at
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        externalIdToUuid(audit.id),
        externalIdToUuid(audit.instituteId),
        audit.actorRole.slice(0, 48),
        audit.action.slice(0, 80),
        audit.targetType.slice(0, 48),
        audit.targetId.slice(0, 128),
        audit.summary.slice(0, 500),
        audit.createdAt,
      ],
    );
  }
}
