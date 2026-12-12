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

  // Migration 004 normalized ERP tables (synced only when 004 has been applied).
  const hasErpRes = await client.query<{ tbl: string | null }>(
    "SELECT to_regclass('public.erp_students')::text AS tbl",
  );
  if (hasErpRes.rows[0]?.tbl) {
    const setTenantScope = async (instituteId: string) => {
      await client.query("SELECT set_config('app.current_institute_id', $1, true)", [
        externalIdToUuid(instituteId),
      ]);
    };

    try {
      for (const [instId, entitlements] of snapshot.moduleEntitlements ?? []) {
        await client.query(
          `UPDATE tenants SET enabled_modules_json = $2::jsonb, updated_at = NOW() WHERE id = $1::uuid`,
          [externalIdToUuid(instId), JSON.stringify(entitlements)],
        );
      }

      for (const cls of snapshot.classesBatches ?? []) {
        await setTenantScope(cls.instituteId);
        await client.query(
          `INSERT INTO erp_classes_batches (
             id, institute_id, branch_id, session_label, mode, name, code, capacity, annual_fee_paise, homeroom_teacher, created_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (id) DO UPDATE SET
             mode = EXCLUDED.mode,
             name = EXCLUDED.name,
             code = EXCLUDED.code,
             capacity = EXCLUDED.capacity,
             annual_fee_paise = EXCLUDED.annual_fee_paise,
             homeroom_teacher = EXCLUDED.homeroom_teacher`,
          [
            externalIdToUuid(cls.id),
            externalIdToUuid(cls.instituteId),
            cls.branchId ? externalIdToUuid(cls.branchId) : null,
            cls.sessionLabel.slice(0, 40),
            cls.mode,
            cls.name.slice(0, 120),
            cls.code.slice(0, 40),
            Math.max(1, Math.trunc(cls.capacity || 40)),
            asPaise(Math.max(0, cls.annualFeeInr || 0)),
            cls.homeroomTeacher ? cls.homeroomTeacher.slice(0, 120) : null,
            cls.createdAt,
          ],
        );
      }

      const validLeadIds = new Set(snapshot.leads.map((l) => l.id));
      for (const stu of snapshot.erpStudents ?? []) {
        await setTenantScope(stu.instituteId);
        await client.query(
          `INSERT INTO erp_students (
             id, institute_id, branch_id, class_batch_id, origin_lead_id, admission_no,
             student_name, guardian_name, guardian_phone, guardian_email, session_label,
             class_batch_name, roll_no, status, enrolled_at, updated_at
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6,
             $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW()
           )
           ON CONFLICT (id) DO UPDATE SET
             branch_id = EXCLUDED.branch_id,
             class_batch_id = EXCLUDED.class_batch_id,
             class_batch_name = EXCLUDED.class_batch_name,
             session_label = EXCLUDED.session_label,
             roll_no = EXCLUDED.roll_no,
             status = EXCLUDED.status,
             guardian_name = EXCLUDED.guardian_name,
             guardian_phone = EXCLUDED.guardian_phone,
             guardian_email = EXCLUDED.guardian_email,
             updated_at = NOW()`,
          [
            externalIdToUuid(stu.id),
            externalIdToUuid(stu.instituteId),
            stu.branchId ? externalIdToUuid(stu.branchId) : null,
            stu.classBatchId ? externalIdToUuid(stu.classBatchId) : null,
            stu.originLeadId && validLeadIds.has(stu.originLeadId) ? externalIdToUuid(stu.originLeadId) : null,
            stu.admissionNo.slice(0, 48),
            stu.studentName.slice(0, 120),
            stu.guardianName.slice(0, 120),
            stu.guardianPhone.slice(0, 24),
            stu.guardianEmail ? stu.guardianEmail.slice(0, 200) : null,
            stu.sessionLabel.slice(0, 40),
            stu.classBatchName.slice(0, 120),
            stu.rollNo ? stu.rollNo.slice(0, 32) : null,
            stu.status,
            stu.enrolledAt,
          ],
        );
      }

      for (const att of snapshot.attendanceSessions ?? []) {
        await setTenantScope(att.instituteId);
        const sessUuid = externalIdToUuid(att.id);
        await client.query(
          `INSERT INTO erp_attendance_sessions (
             id, institute_id, branch_id, class_batch_id, school_date, session_label, status, marked_by, last_correction_reason, updated_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::date, $6, $7, $8, $9, NOW())
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             marked_by = EXCLUDED.marked_by,
             last_correction_reason = EXCLUDED.last_correction_reason,
             updated_at = NOW()`,
          [
            sessUuid,
            externalIdToUuid(att.instituteId),
            att.branchId ? externalIdToUuid(att.branchId) : null,
            externalIdToUuid(att.classBatchId),
            att.schoolDate,
            att.sessionLabel.slice(0, 40),
            att.status,
            att.markedBy.slice(0, 120),
            att.lastCorrectionReason ? att.lastCorrectionReason.slice(0, 240) : null,
          ],
        );
        for (const entry of att.entries) {
          await client.query(
            `INSERT INTO erp_attendance_entries (
               id, institute_id, attendance_session_id, student_id, status, note
             ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6)
             ON CONFLICT (attendance_session_id, student_id) DO UPDATE SET
               status = EXCLUDED.status,
               note = EXCLUDED.note`,
            [
              externalIdToUuid(`${att.id}:${entry.studentId}`),
              externalIdToUuid(att.instituteId),
              sessUuid,
              externalIdToUuid(entry.studentId),
              entry.status,
              (entry.note || '').slice(0, 200),
            ],
          );
        }
      }

      for (const slot of snapshot.timetableSlots ?? []) {
        await setTenantScope(slot.instituteId);
        await client.query(
          `INSERT INTO erp_timetable_slots (
             id, institute_id, branch_id, session_label, class_batch_id, day_of_week, period_no, start_time, end_time, subject_name, teacher_name, room
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (id) DO UPDATE SET
             subject_name = EXCLUDED.subject_name,
             teacher_name = EXCLUDED.teacher_name,
             room = EXCLUDED.room`,
          [
            externalIdToUuid(slot.id),
            externalIdToUuid(slot.instituteId),
            slot.branchId ? externalIdToUuid(slot.branchId) : null,
            slot.sessionLabel.slice(0, 40),
            externalIdToUuid(slot.classBatchId),
            slot.dayOfWeek,
            slot.periodNo,
            slot.startTime.slice(0, 16),
            slot.endTime.slice(0, 16),
            slot.subjectName.slice(0, 80),
            slot.teacherName.slice(0, 120),
            slot.room.slice(0, 48),
          ],
        );
      }

      for (const sub of snapshot.substitutions ?? []) {
        await setTenantScope(sub.instituteId);
        await client.query(
          `INSERT INTO erp_substitutions (
             id, institute_id, slot_id, substitute_date, original_teacher, substitute_teacher, reason, created_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::date, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING`,
          [
            externalIdToUuid(sub.id),
            externalIdToUuid(sub.instituteId),
            externalIdToUuid(sub.slotId),
            sub.substituteDate,
            sub.originalTeacher.slice(0, 120),
            sub.substituteTeacher.slice(0, 120),
            sub.reason.slice(0, 200),
            sub.createdAt,
          ],
        );
      }

      for (const hw of snapshot.homeworkAssignments ?? []) {
        await setTenantScope(hw.instituteId);
        await client.query(
          `INSERT INTO erp_homework_assignments (
             id, institute_id, branch_id, session_label, class_batch_id, subject_name, title, description, due_date, assigned_by, created_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6, $7, $8, $9::date, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            externalIdToUuid(hw.id),
            externalIdToUuid(hw.instituteId),
            hw.branchId ? externalIdToUuid(hw.branchId) : null,
            hw.sessionLabel.slice(0, 40),
            externalIdToUuid(hw.classBatchId),
            hw.subjectName.slice(0, 80),
            hw.title.slice(0, 160),
            hw.description,
            hw.dueDate,
            hw.assignedBy.slice(0, 120),
            hw.createdAt,
          ],
        );
      }

      for (const term of snapshot.examTerms ?? []) {
        await setTenantScope(term.instituteId);
        await client.query(
          `INSERT INTO erp_exam_terms (
             id, institute_id, branch_id, session_label, class_batch_id, title, subject_name, exam_date, max_marks, pass_marks, status, published_by, published_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6, $7, $8::date, $9, $10, $11, $12, $13)
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             published_by = EXCLUDED.published_by,
             published_at = EXCLUDED.published_at`,
          [
            externalIdToUuid(term.id),
            externalIdToUuid(term.instituteId),
            term.branchId ? externalIdToUuid(term.branchId) : null,
            term.sessionLabel.slice(0, 40),
            externalIdToUuid(term.classBatchId),
            term.title.slice(0, 120),
            term.subjectName.slice(0, 80),
            term.examDate,
            term.maxMarks,
            term.passMarks,
            term.status,
            term.publishedBy ? term.publishedBy.slice(0, 120) : null,
            term.publishedAt ?? null,
          ],
        );
      }

      for (const mark of snapshot.examMarks ?? []) {
        await setTenantScope(mark.instituteId);
        await client.query(
          `INSERT INTO erp_exam_marks (
             id, institute_id, exam_term_id, student_id, marks_obtained, is_absent, grade, remarks, updated_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, NOW())
           ON CONFLICT (exam_term_id, student_id) DO UPDATE SET
             marks_obtained = EXCLUDED.marks_obtained,
             is_absent = EXCLUDED.is_absent,
             grade = EXCLUDED.grade,
             remarks = EXCLUDED.remarks,
             updated_at = NOW()`,
          [
            externalIdToUuid(mark.id),
            externalIdToUuid(mark.instituteId),
            externalIdToUuid(mark.examTermId),
            externalIdToUuid(mark.studentId),
            mark.marksObtained,
            mark.isAbsent,
            mark.grade.slice(0, 8),
            mark.remarks.slice(0, 240),
          ],
        );
      }

      for (const lv of snapshot.staffLeaves ?? []) {
        await setTenantScope(lv.instituteId);
        await client.query(
          `INSERT INTO erp_staff_leaves (
             id, institute_id, branch_id, staff_name, staff_email, leave_type, start_date, end_date, reason, status, reviewed_by, reviewed_at, created_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::date, $8::date, $9, $10, $11, $12, $13)
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             reviewed_by = EXCLUDED.reviewed_by,
             reviewed_at = EXCLUDED.reviewed_at`,
          [
            externalIdToUuid(lv.id),
            externalIdToUuid(lv.instituteId),
            lv.branchId ? externalIdToUuid(lv.branchId) : null,
            lv.staffName.slice(0, 120),
            lv.staffEmail.slice(0, 200),
            lv.leaveType,
            lv.startDate,
            lv.endDate,
            lv.reason.slice(0, 240),
            lv.status,
            lv.reviewedBy ? lv.reviewedBy.slice(0, 120) : null,
            lv.reviewedAt ?? null,
            lv.createdAt,
          ],
        );
      }

      for (const bk of snapshot.libraryBooks ?? []) {
        await setTenantScope(bk.instituteId);
        await client.query(
          `INSERT INTO erp_library_books (
             id, institute_id, isbn, title, author, category, total_copies, available_copies
           ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE SET
             total_copies = EXCLUDED.total_copies,
             available_copies = EXCLUDED.available_copies`,
          [
            externalIdToUuid(bk.id),
            externalIdToUuid(bk.instituteId),
            bk.isbn.slice(0, 40),
            bk.title.slice(0, 180),
            bk.author.slice(0, 120),
            bk.category.slice(0, 60),
            bk.totalCopies,
            bk.availableCopies,
          ],
        );
      }

      for (const ln of snapshot.libraryLoans ?? []) {
        await setTenantScope(ln.instituteId);
        await client.query(
          `INSERT INTO erp_library_loans (
             id, institute_id, book_id, borrower_student_id, borrower_name, issued_date, due_date, returned_date, status
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::date, $7::date, $8::date, $9)
           ON CONFLICT (id) DO UPDATE SET
             returned_date = EXCLUDED.returned_date,
             status = EXCLUDED.status`,
          [
            externalIdToUuid(ln.id),
            externalIdToUuid(ln.instituteId),
            externalIdToUuid(ln.bookId),
            externalIdToUuid(ln.borrowerStudentId),
            ln.borrowerName.slice(0, 120),
            ln.issuedDate,
            ln.dueDate,
            ln.returnedDate ?? null,
            ln.status,
          ],
        );
      }

      for (const rt of snapshot.transportRoutes ?? []) {
        await setTenantScope(rt.instituteId);
        await client.query(
          `INSERT INTO erp_transport_routes (
             id, institute_id, route_code, route_name, vehicle_no, driver_name, driver_phone, capacity, monthly_fee_paise
           ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (id) DO UPDATE SET
             capacity = EXCLUDED.capacity,
             monthly_fee_paise = EXCLUDED.monthly_fee_paise`,
          [
            externalIdToUuid(rt.id),
            externalIdToUuid(rt.instituteId),
            rt.routeCode.slice(0, 40),
            rt.routeName.slice(0, 140),
            rt.vehicleNo.slice(0, 40),
            rt.driverName.slice(0, 120),
            rt.driverPhone.slice(0, 24),
            rt.capacity,
            asPaise(Math.max(0, rt.monthlyFeeInr || 0)),
          ],
        );
      }

      for (const alloc of snapshot.transportAllocations ?? []) {
        await setTenantScope(alloc.instituteId);
        await client.query(
          `INSERT INTO erp_transport_allocations (
             id, institute_id, route_id, student_id, stop_name, status, assigned_at
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET
             stop_name = EXCLUDED.stop_name,
             status = EXCLUDED.status`,
          [
            externalIdToUuid(alloc.id),
            externalIdToUuid(alloc.instituteId),
            externalIdToUuid(alloc.routeId),
            externalIdToUuid(alloc.studentId),
            alloc.stopName.slice(0, 120),
            alloc.status,
            alloc.assignedAt,
          ],
        );
      }

      // Migration 005 normalized Academic Calendar, Accounting Expenses, Period Locks & HR Payroll tables.
      const m005TableCheck = await client.query<{ tbl: string | null }>(
        "SELECT to_regclass('public.erp_payroll_runs')::text AS tbl",
      );
      if (m005TableCheck.rows[0]?.tbl) {
        for (const ev of snapshot.academicEvents ?? []) {
          await setTenantScope(ev.instituteId);
          await client.query(
            `INSERT INTO erp_academic_events (
               id, institute_id, branch_id, session_label, title, event_type, event_date, end_date, affects_attendance, description, created_by, created_at
             ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::date, $8::date, $9, $10, $11, $12)
             ON CONFLICT (id) DO UPDATE SET
               title = EXCLUDED.title,
               event_type = EXCLUDED.event_type,
               event_date = EXCLUDED.event_date,
               end_date = EXCLUDED.end_date,
               affects_attendance = EXCLUDED.affects_attendance`,
            [
              externalIdToUuid(ev.id),
              externalIdToUuid(ev.instituteId),
              ev.branchId ? externalIdToUuid(ev.branchId) : null,
              ev.sessionLabel.slice(0, 40),
              ev.title.slice(0, 160),
              ev.eventType,
              ev.eventDate,
              ev.endDate,
              ev.affectsAttendance,
              ev.description.slice(0, 300),
              ev.createdBy.slice(0, 120),
              ev.createdAt,
            ],
          );
        }

        for (const exp of snapshot.expenses ?? []) {
          await setTenantScope(exp.instituteId);
          await client.query(
            `INSERT INTO erp_expenses (
               id, institute_id, branch_id, session_label, voucher_no, expense_date, category, vendor_name, description, amount_paise, payment_mode, account_code, status, recorded_by, approved_by, created_at, approved_at
             ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::date, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
             ON CONFLICT (id) DO UPDATE SET
               status = EXCLUDED.status,
               approved_by = EXCLUDED.approved_by,
               approved_at = EXCLUDED.approved_at`,
            [
              externalIdToUuid(exp.id),
              externalIdToUuid(exp.instituteId),
              exp.branchId ? externalIdToUuid(exp.branchId) : null,
              exp.sessionLabel.slice(0, 40),
              exp.voucherNo.slice(0, 48),
              exp.expenseDate,
              exp.category,
              exp.vendorName.slice(0, 120),
              exp.description.slice(0, 240),
              Math.max(1, Math.round(exp.amountPaise)),
              exp.paymentMode,
              exp.accountCode.slice(0, 16),
              exp.status,
              exp.recordedBy.slice(0, 120),
              exp.approvedBy ? exp.approvedBy.slice(0, 120) : null,
              exp.createdAt,
              exp.approvedAt ?? null,
            ],
          );
        }

        for (const lk of snapshot.accountingPeriodLocks ?? []) {
          await setTenantScope(lk.instituteId);
          await client.query(
            `INSERT INTO erp_accounting_period_locks (
               id, institute_id, period_key, locked_by, locked_at, note
             ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
             ON CONFLICT (institute_id, period_key) DO NOTHING`,
            [
              externalIdToUuid(lk.id),
              externalIdToUuid(lk.instituteId),
              lk.periodKey.slice(0, 7),
              lk.lockedBy.slice(0, 120),
              lk.lockedAt,
              lk.note.slice(0, 240),
            ],
          );
        }

        for (const prof of snapshot.payrollProfiles ?? []) {
          await setTenantScope(prof.instituteId);
          await client.query(
            `INSERT INTO erp_payroll_profiles (
               id, institute_id, branch_id, staff_name, staff_email, designation, department, bank_account_masked, pan_masked, basic_paise, hra_paise, allowances_paise, pf_deduction_paise, pt_deduction_paise, tds_deduction_paise, active, updated_at
             ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
             ON CONFLICT (institute_id, staff_email) DO UPDATE SET
               staff_name = EXCLUDED.staff_name,
               designation = EXCLUDED.designation,
               basic_paise = EXCLUDED.basic_paise,
               hra_paise = EXCLUDED.hra_paise,
               allowances_paise = EXCLUDED.allowances_paise,
               pf_deduction_paise = EXCLUDED.pf_deduction_paise,
               pt_deduction_paise = EXCLUDED.pt_deduction_paise,
               tds_deduction_paise = EXCLUDED.tds_deduction_paise,
               active = EXCLUDED.active,
               updated_at = EXCLUDED.updated_at`,
            [
              externalIdToUuid(prof.id),
              externalIdToUuid(prof.instituteId),
              prof.branchId ? externalIdToUuid(prof.branchId) : null,
              prof.staffName.slice(0, 120),
              prof.staffEmail.slice(0, 200),
              prof.designation.slice(0, 80),
              prof.department.slice(0, 64),
              prof.bankAccountMasked.slice(0, 32),
              prof.panMasked.slice(0, 16),
              Math.max(0, Math.round(prof.basicPaise)),
              Math.max(0, Math.round(prof.hraPaise)),
              Math.max(0, Math.round(prof.allowancesPaise)),
              Math.max(0, Math.round(prof.pfDeductionPaise)),
              Math.max(0, Math.round(prof.ptDeductionPaise)),
              Math.max(0, Math.round(prof.tdsDeductionPaise)),
              prof.active,
              prof.updatedAt,
            ],
          );
        }

        for (const run of snapshot.payrollRuns ?? []) {
          await setTenantScope(run.instituteId);
          await client.query(
            `INSERT INTO erp_payroll_runs (
               id, institute_id, month_key, session_label, status, staff_count, total_gross_paise, total_deductions_paise, total_net_paise, generated_by, locked_by, created_at, locked_at, note
             ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             ON CONFLICT (institute_id, month_key) DO UPDATE SET
               status = EXCLUDED.status,
               staff_count = EXCLUDED.staff_count,
               total_gross_paise = EXCLUDED.total_gross_paise,
               total_deductions_paise = EXCLUDED.total_deductions_paise,
               total_net_paise = EXCLUDED.total_net_paise,
               locked_by = EXCLUDED.locked_by,
               locked_at = EXCLUDED.locked_at`,
            [
              externalIdToUuid(run.id),
              externalIdToUuid(run.instituteId),
              run.monthKey.slice(0, 7),
              run.sessionLabel.slice(0, 40),
              run.status,
              run.staffCount,
              Math.max(0, Math.round(run.totalGrossPaise)),
              Math.max(0, Math.round(run.totalDeductionsPaise)),
              Math.max(0, Math.round(run.totalNetPaise)),
              run.generatedBy.slice(0, 120),
              run.lockedBy ? run.lockedBy.slice(0, 120) : null,
              run.createdAt,
              run.lockedAt ?? null,
              run.note.slice(0, 240),
            ],
          );
          for (const item of run.items ?? []) {
            await setTenantScope(item.instituteId);
            await client.query(
              `INSERT INTO erp_payroll_items (
                 id, institute_id, run_id, profile_id, staff_name, designation, basic_paise, hra_paise, allowances_paise, gross_paise, pf_deduction_paise, pt_deduction_paise, tds_deduction_paise, leave_deduction_paise, net_pay_paise, payout_status
               ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
               ON CONFLICT (id) DO UPDATE SET
                 payout_status = EXCLUDED.payout_status`,
              [
                externalIdToUuid(item.id),
                externalIdToUuid(item.instituteId),
                externalIdToUuid(run.id),
                externalIdToUuid(item.profileId),
                item.staffName.slice(0, 120),
                item.designation.slice(0, 80),
                Math.max(0, Math.round(item.basicPaise)),
                Math.max(0, Math.round(item.hraPaise)),
                Math.max(0, Math.round(item.allowancesPaise)),
                Math.max(0, Math.round(item.grossPaise)),
                Math.max(0, Math.round(item.pfDeductionPaise)),
                Math.max(0, Math.round(item.ptDeductionPaise)),
                Math.max(0, Math.round(item.tdsDeductionPaise)),
                Math.max(0, Math.round(item.leaveDeductionPaise)),
                Math.max(0, Math.round(item.netPayPaise)),
                item.payoutStatus,
              ],
            );
          }
        }
      }
    } finally {
      await client.query("SELECT set_config('app.current_institute_id', '', true)");
    }
  }
}
