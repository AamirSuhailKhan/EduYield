import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../server/app.ts';
import { TenantDataStore } from './tenantEngine.ts';
import { hasRolePermission, type AccessContext } from './rbac.ts';
import { externalIdToUuid } from './postgresRelationalSync.ts';
import {
  PostgresTenantPersistence,
  withTenantTransaction,
  type SqlPoolClient,
  type SqlQueryExecutor,
} from './tenantPersistence.ts';

function wrapPgliteExecutor(db: PGlite): SqlQueryExecutor {
  const client: SqlPoolClient = {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
      if (!params || params.length === 0) {
        const results = await db.exec(sql);
        const last = results.at(-1);
        return { rows: (last?.rows ?? []) as T[] };
      }
      const res = await db.query<T>(sql, params);
      return { rows: res.rows };
    },
    release() {},
  };
  return { query: client.query.bind(client), async connect() { return client; } };
}

const TOKENS: Record<string, AccessContext> = {
  'tok-owner': { userId: 'uid-owner', email: 'owner@school-a.test', emailVerified: true, mfaVerified: true },
  'tok-teacher': { userId: 'uid-teacher', email: 'teacher@school-a.test', emailVerified: true },
  'tok-parent': { userId: 'uid-parent', email: 'parent@school-a.test', emailVerified: true },
  'tok-other-owner': { userId: 'uid-other', email: 'owner@school-b.test', emailVerified: true, mfaVerified: true },
};

async function startTestServer(store: TenantDataStore) {
  const app = createApp({
    store,
    verifyToken: async (token) => {
      const actor = TOKENS[token];
      if (!actor) throw new Error('Invalid token');
      return actor;
    },
  });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res()))),
  };
}

async function reqJson(baseUrl: string, pathUrl: string, token: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { rawText: text };
  }
  return { status: res.status, headers: res.headers, json, rawText: text };
}

test('RBAC & ERP OS E2E HTTP: Teacher bounds, atomic Lead->Student conversion, Attendance audit, Timetable conflict, Exam Publish & Parent isolation, Library/Transport capacity', async () => {
  const store = new TenantDataStore();
  const { institute: instA, branch: branchA } = store.createInstitute({
    ownerUserId: 'uid-owner',
    ownerEmail: 'owner@school-a.test',
    ownerName: 'Principal Deshmukh',
    name: 'Sahyadri Public School',
    city: 'Pune',
    segment: 'School',
  });
  const { institute: instB } = store.createInstitute({
    ownerUserId: 'uid-other',
    ownerEmail: 'owner@school-b.test',
    ownerName: 'Other Owner',
    name: 'School B',
    city: 'Nashik',
    segment: 'Coaching',
  });

  // Invite and accept Teacher + Parent cleanly using real invite flow
  const teacherInvite = store.createInvitation({
    instituteId: instA.id,
    email: 'teacher@school-a.test',
    role: 'Teacher',
    branchIds: [branchA.id],
    invitedBy: 'uid-owner',
    actorRole: 'Institution Owner',
  });
  store.acceptInvitation({
    rawToken: teacherInvite.rawToken,
    userId: 'uid-teacher',
    userEmail: 'teacher@school-a.test',
    displayName: 'Kavita Madam',
  });

  // Add lead in Institute A
  const lead = store.addLead(
    {
      instituteId: instA.id,
      branchId: branchA.id,
      studentName: 'Aarav Kulkarni',
      guardianName: 'Snehal Kulkarni',
      phone: '9820012345',
      courseInterest: 'Class 8 - A',
      source: 'Walk-in QR',
      campaign: 'Walk-in',
      stage: 'Fee Discussion',
      temperature: 'Hot',
      decisionMaker: 'Parent',
      assignedTo: 'Principal Deshmukh',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 45000,
      lostReason: null,
      preferredLanguage: 'English',
      lastNote: 'Ready for admission.',
    },
    'uid-owner',
    'Institution Owner',
  );

  const srv = await startTestServer(store);
  try {
    assert.equal(hasRolePermission('Teacher', 'attendance:mark'), true);
    assert.equal(hasRolePermission('Teacher', 'exams:publish'), false);
    assert.equal(hasRolePermission('Teacher', 'fees:write'), false);

    // 1. Create Class with capacity 2
    const clsRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/classes-batches`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({
        branchId: branchA.id,
        sessionLabel: '2026-27',
        mode: 'School',
        name: 'Class 8 - A',
        capacity: 2,
        annualFeeInr: 45000,
        homeroomTeacher: 'Kavita Madam',
      }),
    });
    assert.equal(clsRes.status, 201);
    const clsId = (clsRes.json.classBatch as { id: string }).id;

    // 2. Atomic Lead -> Canonical Student + Fee Account (no duplication on repeat)
    const enroll1 = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/leads/${lead.id}/enroll`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ classBatchId: clsId }),
    });
    assert.equal(enroll1.status, 201);
    assert.equal(enroll1.json.alreadyEnrolled, false);
    const student = enroll1.json.student as { id: string; admissionNo: string };
    const feeAcc = enroll1.json.feeAccount as { id: string };
    assert.ok(student.admissionNo.startsWith('EY-'));
    assert.ok(feeAcc?.id);

    const enroll2 = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/leads/${lead.id}/enroll`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ classBatchId: clsId }),
    });
    assert.equal(enroll2.status, 200);
    assert.equal(enroll2.json.alreadyEnrolled, true);

    // Invite Parent linked strictly to feeAcc.id
    const parentInv = store.createInvitation({
      instituteId: instA.id,
      email: 'parent@school-a.test',
      role: 'Parent',
      linkedStudentIds: [feeAcc.id],
      invitedBy: 'uid-owner',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: parentInv.rawToken,
      userId: 'uid-parent',
      userEmail: 'parent@school-a.test',
      displayName: 'Snehal Kulkarni',
    });

    // 3. Attendance marking & post-submit correction reason audit
    const att1 = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/attendance`, 'tok-teacher', {
      method: 'PUT',
      body: JSON.stringify({
        classBatchId: clsId,
        schoolDate: '2026-12-12',
        status: 'submitted',
        entries: [{ studentId: student.id, status: 'present', note: '' }],
      }),
    });
    assert.equal(att1.status, 200);

    const attNoReason = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/attendance`, 'tok-teacher', {
      method: 'PUT',
      body: JSON.stringify({
        classBatchId: clsId,
        schoolDate: '2026-12-12',
        status: 'submitted',
        entries: [{ studentId: student.id, status: 'late', note: 'Bus delay' }],
      }),
    });
    assert.equal(attNoReason.status, 400);

    const attCorrected = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/attendance`, 'tok-teacher', {
      method: 'PUT',
      body: JSON.stringify({
        classBatchId: clsId,
        schoolDate: '2026-12-12',
        status: 'submitted',
        correctionReason: 'Updated arrival note from school gate register.',
        entries: [{ studentId: student.id, status: 'late', note: 'Bus delay' }],
      }),
    });
    assert.equal(attCorrected.status, 200);

    // 4. Timetable + Teacher Conflict Guard + Substitution
    const cls2Res = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/classes-batches`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ branchId: branchA.id, sessionLabel: '2026-27', mode: 'School', name: 'Class 9 - B', capacity: 30, annualFeeInr: 48000 }),
    });
    assert.equal(cls2Res.status, 201);
    const cls2Id = (cls2Res.json.classBatch as { id: string }).id;

    const tt1 = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/timetable`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({ classBatchId: clsId, dayOfWeek: 'Mon', periodNo: 1, startTime: '09:00', endTime: '09:45', subjectName: 'Science', teacherName: 'Kavita Madam', room: 'Lab-1' }),
    });
    assert.equal(tt1.status, 201);

    const ttConflict = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/timetable`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({ classBatchId: cls2Id, dayOfWeek: 'Mon', periodNo: 1, startTime: '09:00', endTime: '09:45', subjectName: 'Physics', teacherName: 'Kavita Madam', room: 'Room-2' }),
    });
    assert.equal(ttConflict.status, 409);
    assert.equal(ttConflict.json.code, 'TEACHER_SCHEDULE_CONFLICT');

    // 5. Exam Draft -> Teacher Marks -> Publish Gate -> Parent PDF Isolation
    const exmRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/exams`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({ classBatchId: clsId, title: 'Mid-Term Unit Test', subjectName: 'Science', examDate: '2026-12-10', maxMarks: 100, passMarks: 35 }),
    });
    assert.equal(exmRes.status, 201);
    const examId = (exmRes.json.exam as { id: string }).id;

    // Out-of-bounds marks rejected
    const badMark = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/exams/${examId}/marks`, 'tok-teacher', {
      method: 'PUT',
      body: JSON.stringify({ entries: [{ studentId: student.id, marksObtained: 150, isAbsent: false }] }),
    });
    assert.equal(badMark.status, 400);

    const okMark = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/exams/${examId}/marks`, 'tok-teacher', {
      method: 'PUT',
      body: JSON.stringify({ entries: [{ studentId: student.id, marksObtained: 88, isAbsent: false, remarks: 'Consistent practical work' }] }),
    });
    assert.equal(okMark.status, 200);

    // Teacher CANNOT publish exam results
    const teacherPub = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/exams/${examId}/publish`, 'tok-teacher', { method: 'POST' });
    assert.equal(teacherPub.status, 403);

    // Parent CANNOT fetch unpublished draft report card PDF or see it in summary
    const draftPdfRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/students/${student.id}/report-cards/${examId}/pdf`, 'tok-parent');
    assert.equal(draftPdfRes.status, 403);

    const preParentSummary = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/parent/summary?studentId=${feeAcc.id}`, 'tok-parent');
    assert.equal(preParentSummary.status, 200);
    const preAcad = preParentSummary.json.academics as { publishedReports: unknown[]; attendanceByStudent: Record<string, { late: number }> };
    assert.equal(preAcad.publishedReports.length, 0);
    assert.equal(preAcad.attendanceByStudent[student.id].late, 1);

    // Principal publishes -> Parent receives PDF!
    const pubRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/exams/${examId}/publish`, 'tok-owner', { method: 'POST' });
    assert.equal(pubRes.status, 200);

    const pubPdfRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/students/${student.id}/report-cards/${examId}/pdf`, 'tok-parent');
    assert.equal(pubPdfRes.status, 200);
    assert.match(pubPdfRes.rawText, /^%PDF-1\.4/);
    assert.match(pubPdfRes.rawText, /PROVISIONAL ACADEMIC ASSESSMENT STATEMENT/);

    // Cross-tenant isolation check (School B owner rejected cleanly on School A student PDF & roster)
    const crossTenant = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/students`, 'tok-other-owner');
    assert.equal(crossTenant.status, 403);
    assert.ok(instB.id);

    // 6. Library 1-copy lock + return & Transport 1-seat lock
    const bkRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/operations/library/books`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({ isbn: '978-81', title: 'NCERT Science Std 8', author: 'NCERT', category: 'Textbook', totalCopies: 1 }),
    });
    assert.equal(bkRes.status, 201);
    const bookId = (bkRes.json.book as { id: string }).id;

    const loan1 = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/operations/library/loans`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({ bookId, studentId: student.id, dueDate: '2026-12-26' }),
    });
    assert.equal(loan1.status, 201);

    const loanOutOfStock = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/operations/library/loans`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({ bookId, studentId: student.id, dueDate: '2026-12-26' }),
    });
    assert.equal(loanOutOfStock.status, 409);

    const rtRes = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/operations/transport/routes`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ routeCode: 'RT-01', routeName: 'Kothrud Express', vehicleNo: 'MH12AB1001', driverName: 'Ramesh', driverPhone: '9822001100', capacity: 1, monthlyFeeInr: 1800 }),
    });
    assert.equal(rtRes.status, 201);
    const routeId = (rtRes.json.route as { id: string }).id;

    const trAlloc1 = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/operations/transport/allocations`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ routeId, studentId: student.id, stopName: 'Karve Statue' }),
    });
    assert.equal(trAlloc1.status, 201);

    // Second student against same route hits capacity 409 & module entitlement disables academics cleanly
    const stu2 = store.createStudent({
      instituteId: instA.id,
      branchId: branchA.id,
      classBatchId: cls2Id,
      studentName: 'Meera Joshi',
      guardianName: 'Vikas Joshi',
      guardianPhone: '9820099988',
      actorUserId: 'uid-owner',
      actorRole: 'Institution Owner',
    });
    const trFull = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/operations/transport/allocations`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ routeId, studentId: stu2.id, stopName: 'Paud Rd' }),
    });
    assert.equal(trFull.status, 409);

    const disableAcad = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/settings`, 'tok-owner', {
      method: 'PATCH',
      body: JSON.stringify({ entitlements: { academics: false } }),
    });
    assert.equal(disableAcad.status, 200);
    const deniedAcad = await reqJson(srv.baseUrl, `/api/tenants/${instA.id}/homework`, 'tok-teacher');
    assert.equal(deniedAcad.status, 403);
  } finally {
    await srv.close();
  }
});

test('Real PostgreSQL (PGlite) Migration 004 + FORCE ROW LEVEL SECURITY denies cross-tenant reads & writes', async () => {
  const db = new PGlite();
  await db.waitReady;
  try {
    const executor = wrapPgliteExecutor(db);
    const pg = new PostgresTenantPersistence({ executor, instanceKey: 'rls-test', relationalSync: true });
    const files = ['001_initial_schema.sql', '002_remediation_tables.sql', '003_durable_ops_and_epics.sql', '004_erp_os_modules.sql'].map(
      (f) => ({ version: f, sql: fs.readFileSync(path.resolve('docs/migrations', f), 'utf8') }),
    );
    const mig = await pg.applyMigrations(files);
    assert.equal(mig.applied.length, 4);

    // Sync two tenants + canonical students through relationalSync (which sets per-tenant app.current_institute_id)
    const store = new TenantDataStore();
    const tA = store.createInstitute({ ownerUserId: 'u1', ownerEmail: 'a@t.test', ownerName: 'A', name: 'Tenant Alpha', city: 'Pune', segment: 'School' });
    const tB = store.createInstitute({ ownerUserId: 'u2', ownerEmail: 'b@t.test', ownerName: 'B', name: 'Tenant Beta', city: 'Surat', segment: 'Coaching' });
    store.createStudent({ instituteId: tA.institute.id, studentName: 'Alpha Kid', guardianName: 'Alpha Mom', guardianPhone: '9811111111', actorUserId: 'u1', actorRole: 'Institution Owner' });
    store.createStudent({ instituteId: tB.institute.id, studentName: 'Beta Kid', guardianName: 'Beta Dad', guardianPhone: '9822222222', actorUserId: 'u2', actorRole: 'Institution Owner' });

    const snap = store.exportSnapshot();
    const res = await pg.saveAsync(snap);
    assert.equal(res.version, 1);

    // Create non-superuser role without BYPASSRLS so PostgreSQL RLS policies execute actively
    await executor.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduyield_app_rls') THEN
          CREATE ROLE eduyield_app_rls NOSUPERUSER NOBYPASSRLS NOLOGIN;
        END IF;
      END $$;
      GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO eduyield_app_rls;
    `);

    const uuidA = externalIdToUuid(tA.institute.id);
    const uuidB = externalIdToUuid(tB.institute.id);

    // With Tenant A context: sees ONLY Alpha Kid (1 row), never Beta Kid
    const seenA = await withTenantTransaction(executor, uuidA, async (c) => {
      const r = await c.query<{ student_name: string }>('SELECT student_name FROM erp_students');
      return r.rows.map((x) => x.student_name);
    }, { roleName: 'eduyield_app_rls' });
    assert.deepEqual(seenA, ['Alpha Kid']);

    // With empty context: sees ZERO rows
    const seenEmpty = await withTenantTransaction(executor, '', async (c) => {
      const r = await c.query<{ student_name: string }>('SELECT student_name FROM erp_students');
      return r.rows;
    }, { roleName: 'eduyield_app_rls' });
    assert.equal(seenEmpty.length, 0);

    // Attempting cross-tenant INSERT for Tenant B while scoped to Tenant A MUST FAIL via WITH CHECK RLS policy!
    await assert.rejects(
      withTenantTransaction(executor, uuidA, async (c) => {
        await c.query(
          `INSERT INTO erp_students (institute_id, admission_no, student_name, guardian_name, guardian_phone, class_batch_name)
           VALUES ($1::uuid, 'BAD-1', 'Injected', 'Bad', '+91 9000000000', 'X')`,
          [uuidB],
        );
      }, { roleName: 'eduyield_app_rls' }),
      /row-level security policy/i,
    );
  } finally {
    await db.close();
  }
});
