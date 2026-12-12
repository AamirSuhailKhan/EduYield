import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../server/app.ts';
import {
  buildDoubleEntryTrialBalance,
  computePayrollItemAmounts,
  exportExpensesCsv,
  exportPayrollRunCsv,
  exportTrialBalanceCsv,
  findHolidayOnDate,
  inrToPaise,
} from './accountingPayrollEngine.ts';
import type { AccessContext } from './rbac.ts';
import { externalIdToUuid } from './postgresRelationalSync.ts';
import {
  PostgresTenantPersistence,
  withTenantTransaction,
  type SqlPoolClient,
  type SqlQueryExecutor,
} from './tenantPersistence.ts';
import { TenantDataStore } from './tenantEngine.ts';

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

async function startTestServer(
  store: TenantDataStore,
  tokenMap: Record<string, AccessContext>,
  extra?: { readinessCheck?: () => Promise<void> },
) {
  const app = createApp({
    store,
    verifyToken: async (token) => {
      const ctx = tokenMap[token];
      if (!ctx) throw new Error('Invalid test token');
      return ctx;
    },
    isProduction: false,
    readinessCheck: extra?.readinessCheck,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function reqJson(baseUrl: string, route: string, token?: string, init?: RequestInit) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test('Accounting & Payroll Engine: Integer-paise Trial Balance balances Dr == Cr and neutralizes CSV formulas', () => {
  const trial = buildDoubleEntryTrialBalance({
    feeAccounts: [
      {
        id: 'f1',
        instituteId: 'inst-1',
        studentName: 'Aarav',
        guardianName: 'Rajesh',
        phone: '+91 9811111111',
        classBatch: 'Batch A',
        termLabel: 'Annual',
        totalFee: 50000,
        concessionAmount: 5000,
        concessionReason: 'Merit',
        concessionApprover: 'Owner',
        paidAmount: 30000,
        dueDate: '2026-12-20',
        daysOverdue: 0,
        paymentMode: 'UPI',
        reconciliationStatus: 'Matched',
        autoPayEnrolled: false,
        holdSensitive: false,
        holdReason: null,
        promiseStatus: 'None',
        promiseDate: null,
        promiseAmount: null,
        preferredLanguage: 'English',
        cadenceStage: 'Manual review',
        lastOutboundAt: null,
      },
    ],
    expenses: [
      {
        id: 'e1',
        instituteId: 'inst-1',
        sessionLabel: '2026-27',
        voucherNo: 'VCH-1',
        expenseDate: '2026-12-05',
        category: 'Utilities & Rent',
        vendorName: '=CMD()',
        description: '+malicious',
        amountPaise: inrToPaise(8000),
        paymentMode: 'Bank Transfer',
        accountCode: '5020',
        status: 'posted',
        recordedBy: 'uid-acc',
        createdAt: '2026-12-05T10:00:00Z',
      },
    ],
    payrollRuns: [
      {
        id: 'pr1',
        instituteId: 'inst-1',
        monthKey: '2026-11',
        sessionLabel: '2026-27',
        status: 'paid_recorded',
        staffCount: 1,
        totalGrossPaise: 5000000,
        totalDeductionsPaise: 200000,
        totalNetPaise: 4800000,
        generatedBy: 'uid-acc',
        createdAt: '2026-11-30T10:00:00Z',
        note: '',
        items: [
          {
            id: 'pi1',
            instituteId: 'inst-1',
            runId: 'pr1',
            profileId: 'pp1',
            staffName: '@attacker',
            designation: 'Faculty',
            basicPaise: 3000000,
            hraPaise: 1500000,
            allowancesPaise: 500000,
            grossPaise: 5000000,
            pfDeductionPaise: 180000,
            ptDeductionPaise: 20000,
            tdsDeductionPaise: 0,
            leaveDeductionPaise: 0,
            netPayPaise: 4800000,
            payoutStatus: 'paid_recorded',
          },
        ],
      },
    ],
  });

  assert.equal(trial.balanced, true);
  assert.equal(trial.totalDebitsPaise, trial.totalCreditsPaise);
  assert.equal(trial.feeReceivablePaise, inrToPaise(15000));
  assert.equal(trial.cashAndBankNetPaise, inrToPaise(30000) - inrToPaise(8000) - 4800000);
  assert.equal(trial.caSignOffRequired, true);

  const expCsv = exportExpensesCsv([
    {
      id: 'e1',
      instituteId: 'inst-1',
      sessionLabel: '2026-27',
      voucherNo: 'VCH-1',
      expenseDate: '2026-12-05',
      category: 'General Admin',
      vendorName: '=SUM(A1:A2)',
      description: '-danger',
      amountPaise: 10000,
      paymentMode: 'UPI',
      accountCode: '5020',
      status: 'posted',
      recordedBy: 'u1',
      createdAt: '2026-12-05T10:00:00Z',
    },
  ]);
  assert.ok(expCsv.includes("'=SUM(A1:A2)"));
  assert.ok(expCsv.includes("'-danger"));

  const tbCsv = exportTrialBalanceCsv(trial);
  assert.ok(tbCsv.includes('1010,Cash & Institutional Bank Control'));

  const payrollCalc = computePayrollItemAmounts({
    profile: {
      id: 'p1',
      instituteId: 'i1',
      staffName: 'Teacher 1',
      staffEmail: 't1@school.test',
      designation: 'TGT',
      department: 'Math',
      bankAccountMasked: '',
      panMasked: '',
      basicPaise: 3000000,
      hraPaise: 1000000,
      allowancesPaise: 500000,
      pfDeductionPaise: 180000,
      ptDeductionPaise: 20000,
      tdsDeductionPaise: 0,
      active: true,
      updatedAt: '',
    },
    unpaidLeaveDays: 2,
    workingDaysInMonth: 25,
  });
  assert.equal(payrollCalc.grossPaise, 4500000);
  assert.equal(payrollCalc.leaveDeductionPaise, 360000);
  assert.equal(payrollCalc.netPayPaise, 4500000 - 180000 - 20000 - 360000);

  const payCsv = exportPayrollRunCsv({
    id: 'pr1',
    instituteId: 'i1',
    monthKey: '2026-12',
    sessionLabel: '2026-27',
    status: 'locked',
    staffCount: 1,
    totalGrossPaise: 4500000,
    totalDeductionsPaise: 200000,
    totalNetPaise: 4300000,
    generatedBy: 'acc',
    createdAt: '',
    note: '',
    items: [
      {
        id: 'pi1',
        instituteId: 'i1',
        runId: 'pr1',
        profileId: 'p1',
        staffName: '+FormulaName',
        designation: 'TGT',
        basicPaise: 3000000,
        hraPaise: 1000000,
        allowancesPaise: 500000,
        grossPaise: 4500000,
        pfDeductionPaise: 180000,
        ptDeductionPaise: 20000,
        tdsDeductionPaise: 0,
        leaveDeductionPaise: 0,
        netPayPaise: 4300000,
        payoutStatus: 'pending',
      },
    ],
  });
  assert.ok(payCsv.includes("'+FormulaName"));

  const holiday = findHolidayOnDate(
    [
      {
        id: 'ev1',
        instituteId: 'i1',
        sessionLabel: '2026-27',
        title: 'Founders Day',
        eventType: 'Holiday',
        eventDate: '2026-12-15',
        endDate: '2026-12-16',
        affectsAttendance: true,
        description: '',
        createdBy: 'u1',
        createdAt: '',
      },
    ],
    '2026-12-16',
    '2026-27',
  );
  assert.equal(holiday?.title, 'Founders Day');
});

test('HTTP M2 Launch Controls: /api/ready, session switching, bulk promote, calendar, period lock & Teacher/Parent 403 payroll isolation', async () => {
  let dbHealthy = true;
  const store = new TenantDataStore();
  const { institute, branch: defaultBranch } = store.createInstitute({
    ownerUserId: 'uid-owner',
    ownerEmail: 'owner@m2.test',
    ownerName: 'Principal Deshmukh',
    name: 'Saraswati Public Academy',
    city: 'Nagpur',
    segment: 'School',
  });

  // Invite Accountant, Teacher, and Parent
  const accInv = store.createInvitation({
    instituteId: institute.id,
    email: 'acc@m2.test',
    role: 'Accountant',
    invitedBy: 'uid-owner',
    actorRole: 'Institution Owner',
  });
  store.acceptInvitation({
    rawToken: accInv.rawToken,
    userId: 'uid-acc',
    userEmail: 'acc@m2.test',
    displayName: 'Rohan Kulkarni (Accountant)',
  });

  const teacherInv = store.createInvitation({
    instituteId: institute.id,
    email: 'teacher@m2.test',
    role: 'Teacher',
    branchIds: [defaultBranch.id],
    invitedBy: 'uid-owner',
    actorRole: 'Institution Owner',
  });
  store.acceptInvitation({
    rawToken: teacherInv.rawToken,
    userId: 'uid-teacher',
    userEmail: 'teacher@m2.test',
    displayName: 'Anjali Verma (Teacher)',
  });

  const feeAcc = store.addFeeAccount(
    {
      instituteId: institute.id,
      branchId: defaultBranch.id,
      studentName: 'Kabir Mehta',
      guardianName: 'Sunita Mehta',
      phone: '+91 9823012345',
      classBatch: 'Class 8-A',
      termLabel: 'Annual',
      totalFee: 45000,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: 20000,
      dueDate: '2026-12-25',
      daysOverdue: 0,
      paymentMode: 'UPI',
      reconciliationStatus: 'Matched',
      autoPayEnrolled: false,
      holdSensitive: false,
      holdReason: null,
      promiseStatus: 'None',
      promiseDate: null,
      promiseAmount: null,
      preferredLanguage: 'English',
      cadenceStage: 'Manual review',
      lastOutboundAt: null,
    },
    'uid-owner',
    'Institution Owner',
  );

  const parentInv = store.createInvitation({
    instituteId: institute.id,
    email: 'parent@m2.test',
    role: 'Parent',
    linkedStudentIds: [feeAcc.id],
    invitedBy: 'uid-owner',
    actorRole: 'Institution Owner',
  });
  store.acceptInvitation({
    rawToken: parentInv.rawToken,
    userId: 'uid-parent',
    userEmail: 'parent@m2.test',
    displayName: 'Sunita Mehta',
  });

  const srv = await startTestServer(
    store,
    {
      'tok-owner': { userId: 'uid-owner', email: 'owner@m2.test', emailVerified: true, mfaVerified: true },
      'tok-acc': { userId: 'uid-acc', email: 'acc@m2.test', emailVerified: true, mfaVerified: false },
      'tok-teacher': { userId: 'uid-teacher', email: 'teacher@m2.test', emailVerified: true, mfaVerified: false },
      'tok-parent': { userId: 'uid-parent', email: 'parent@m2.test', emailVerified: true, mfaVerified: false },
    },
    {
      readinessCheck: async () => {
        if (!dbHealthy) throw new Error('Simulated Neon outage');
      },
    },
  );

  try {
    // 1. /api/ready probe toggles 200 <-> 503 while /api/health remains 200
    const rOk = await reqJson(srv.baseUrl, '/api/ready');
    assert.equal(rOk.status, 200);
    assert.equal(rOk.json.ok, true);
    dbHealthy = false;
    const rFail = await reqJson(srv.baseUrl, '/api/ready');
    assert.equal(rFail.status, 503);
    const hStillOk = await reqJson(srv.baseUrl, '/api/health');
    assert.equal(hStillOk.status, 200);
    dbHealthy = true;

    // 2. Session creation & activation
    const sessAdd = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/sessions`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ label: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31', setActive: false }),
    });
    assert.equal(sessAdd.status, 201);
    const nextSessId = (sessAdd.json.session as { id: string }).id;
    const sessActivate = await reqJson(
      srv.baseUrl,
      `/api/tenants/${institute.id}/sessions/${nextSessId}/activate`,
      'tok-owner',
      { method: 'PATCH' },
    );
    assert.equal(sessActivate.status, 200);
    assert.equal((sessActivate.json.session as { active: boolean; label: string }).active, true);

    // 3. Bulk Promote Cohort (with capacity check and zero duplicate students)
    const c8 = store.createClassBatch({
      instituteId: institute.id,
      branchId: defaultBranch.id,
      sessionLabel: '2026-27',
      mode: 'School',
      name: 'Class 8-A',
      capacity: 30,
      annualFeeInr: 45000,
      actorUserId: 'uid-owner',
      actorRole: 'Institution Owner',
    });
    const c9 = store.createClassBatch({
      instituteId: institute.id,
      branchId: defaultBranch.id,
      sessionLabel: '2027-28',
      mode: 'School',
      name: 'Class 9-A',
      capacity: 1,
      annualFeeInr: 48000,
      actorUserId: 'uid-owner',
      actorRole: 'Institution Owner',
    });
    const st1 = store.createStudent({
      instituteId: institute.id,
      branchId: defaultBranch.id,
      classBatchId: c8.id,
      studentName: 'Kabir Mehta',
      guardianName: 'Sunita Mehta',
      guardianPhone: '9823012345',
      sessionLabel: '2026-27',
      actorUserId: 'uid-owner',
      actorRole: 'Institution Owner',
    });
    const st2 = store.createStudent({
      instituteId: institute.id,
      branchId: defaultBranch.id,
      classBatchId: c8.id,
      studentName: 'Nisha Rao',
      guardianName: 'Vikram Rao',
      guardianPhone: '9823054321',
      sessionLabel: '2026-27',
      actorUserId: 'uid-owner',
      actorRole: 'Institution Owner',
    });
    const promoOverflow = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/students/bulk-promote`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ studentIds: [st1.id, st2.id], targetClassBatchId: c9.id, targetSessionLabel: '2027-28' }),
    });
    assert.equal(promoOverflow.status, 409);

    const promoOk = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/students/bulk-promote`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ studentIds: [st1.id], targetClassBatchId: c9.id, targetSessionLabel: '2027-28', reason: 'Passed Class 8' }),
    });
    assert.equal(promoOk.status, 200);
    assert.equal(promoOk.json.promotedCount, 1);

    // 4. Academic Calendar Event surfaces on Parent summary cleanly
    const calPost = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/academics/calendar`, 'tok-teacher', {
      method: 'POST',
      body: JSON.stringify({
        sessionLabel: '2026-27',
        title: 'Winter Break Holiday',
        eventType: 'Holiday',
        eventDate: '2026-12-26',
        endDate: '2026-12-28',
        affectsAttendance: true,
      }),
    });
    assert.equal(calPost.status, 201);
    const parentSum = await reqJson(
      srv.baseUrl,
      `/api/tenants/${institute.id}/parent/summary?studentId=${encodeURIComponent(feeAcc.id)}`,
      'tok-parent',
    );
    assert.equal(parentSum.status, 200);
    const parentEvents = ((parentSum.json.academics as { academicEvents?: Array<{ title: string }> })?.academicEvents) || [];
    assert.ok(parentEvents.some((ev) => ev.title === 'Winter Break Holiday'));

    // 5. Expenses + Accounting Period Lock (Accountant cannot lock; Owner locks; locked month blocks retroactive voucher)
    const expOk = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/accounting/expenses`, 'tok-acc', {
      method: 'POST',
      body: JSON.stringify({
        sessionLabel: '2026-27',
        expenseDate: '2026-11-12',
        category: 'Utilities & Rent',
        vendorName: 'MSEDCL Electricity',
        amountInr: 12000,
        paymentMode: 'Bank Transfer',
        autoPost: true,
      }),
    });
    assert.equal(expOk.status, 201);
    assert.equal((expOk.json.trialBalance as { balanced: boolean }).balanced, true);

    const accLockDenied = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/accounting/period-locks`, 'tok-acc', {
      method: 'POST',
      body: JSON.stringify({ periodKey: '2026-11', note: 'Attempt by accountant' }),
    });
    assert.equal(accLockDenied.status, 403);

    const ownerLockOk = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/accounting/period-locks`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ periodKey: '2026-11', note: 'Month closed' }),
    });
    assert.equal(ownerLockOk.status, 201);

    const retroExpBlocked = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/accounting/expenses`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({
        sessionLabel: '2026-27',
        expenseDate: '2026-11-18',
        category: 'General Admin',
        vendorName: 'Late Stationery',
        amountInr: 1500,
        paymentMode: 'Cash',
        autoPost: true,
      }),
    });
    assert.equal(retroExpBlocked.status, 409);

    // 6. Staff Payroll Profiles & Run Transitions + 403 Isolation from Teacher/Parent
    const payProfOk = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll/profiles`, 'tok-acc', {
      method: 'POST',
      body: JSON.stringify({
        staffName: 'Anjali Verma',
        staffEmail: 'teacher@m2.test',
        designation: 'Senior Teacher',
        basicInr: 40000,
        hraInr: 12000,
        allowancesInr: 3000,
        pfDeductionInr: 1800,
        ptDeductionInr: 200,
        tdsDeductionInr: 1000,
      }),
    });
    assert.equal(payProfOk.status, 201);

    const payRunOk = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll/runs`, 'tok-acc', {
      method: 'POST',
      body: JSON.stringify({ monthKey: '2026-12', sessionLabel: '2026-27' }),
    });
    assert.equal(payRunOk.status, 201);
    const runId = (payRunOk.json.run as { id: string }).id;

    const lockRun = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll/runs/${runId}/status`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ nextStatus: 'locked' }),
    });
    assert.equal(lockRun.status, 200);

    const paidRun = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll/runs/${runId}/status`, 'tok-owner', {
      method: 'POST',
      body: JSON.stringify({ nextStatus: 'paid_recorded' }),
    });
    assert.equal(paidRun.status, 200);
    assert.equal((paidRun.json.trialBalance as { balanced: boolean }).balanced, true);

    const regenLockedRun = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll/runs`, 'tok-acc', {
      method: 'POST',
      body: JSON.stringify({ monthKey: '2026-12', sessionLabel: '2026-27' }),
    });
    assert.equal(regenLockedRun.status, 409);

    // Teacher & Parent MUST receive 403 on Payroll and Accounting endpoints & empty fields in /workspace
    const tPayDenied = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll`, 'tok-teacher');
    assert.equal(tPayDenied.status, 403);
    const tAccDenied = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/accounting/overview`, 'tok-teacher');
    assert.equal(tAccDenied.status, 403);
    const pPayDenied = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/payroll`, 'tok-parent');
    assert.equal(pPayDenied.status, 403);

    const tWs = await reqJson(srv.baseUrl, `/api/tenants/${institute.id}/workspace`, 'tok-teacher');
    assert.equal(tWs.status, 200);
    assert.deepEqual(tWs.json.payrollProfiles, []);
    assert.deepEqual(tWs.json.payrollRuns, []);
    assert.deepEqual(tWs.json.expenses, []);
    assert.equal(tWs.json.trialBalance, null);

    // 7. Public Institution Admission Enquiry Page API (GET + POST + Dedupe + Honeypot + 404 suspended/missing)
    const pubMissing = await reqJson(srv.baseUrl, '/api/public/enquire/nonexistent-id');
    assert.equal(pubMissing.status, 404);

    const pubMeta = await reqJson(srv.baseUrl, `/api/public/enquire/${institute.id}`);
    assert.equal(pubMeta.status, 200);
    assert.equal((pubMeta.json.institute as { name: string }).name, 'Saraswati Public Academy');

    const pubSpam = await reqJson(srv.baseUrl, `/api/public/enquire/${institute.id}`, undefined, {
      method: 'POST',
      body: JSON.stringify({
        studentName: 'Bot Student',
        guardianName: 'Bot Guardian',
        phone: '9823099999',
        websiteUrl: 'http://spam.invalid',
      }),
    });
    assert.equal(pubSpam.status, 400);

    const pubCreated = await reqJson(srv.baseUrl, `/api/public/enquire/${institute.id}`, undefined, {
      method: 'POST',
      body: JSON.stringify({
        studentName: 'Riya Deshpande',
        guardianName: 'Madhav Deshpande',
        phone: '+91 98230 99887',
        courseInterest: 'Class 8-A',
        preferredLanguage: 'English',
        notes: 'Interested in morning bus route.',
      }),
    });
    assert.equal(pubCreated.status, 201);
    assert.equal(pubCreated.json.duplicate, false);

    const pubDup = await reqJson(srv.baseUrl, `/api/public/enquire/${institute.id}`, undefined, {
      method: 'POST',
      body: JSON.stringify({
        studentName: 'Riya Deshpande',
        guardianName: 'Madhav Deshpande',
        phone: '09823099887',
        courseInterest: 'Class 8-A',
      }),
    });
    assert.equal(pubDup.status, 200);
    assert.equal(pubDup.json.duplicate, true);
    assert.equal(pubDup.json.reference, pubCreated.json.reference);
  } finally {
    await srv.close();
  }
});

test('Real PostgreSQL (PGlite) Migration 005 + Option B Sync + FORCE ROW LEVEL SECURITY isolates payroll/expenses across tenants', async () => {
  const db = new PGlite();
  await db.waitReady;
  try {
    const executor = wrapPgliteExecutor(db);
    const pg = new PostgresTenantPersistence({ executor, instanceKey: 'm2-rls-test', relationalSync: true });
    const migrationNames = [
      '001_initial_schema.sql',
      '002_remediation_tables.sql',
      '003_durable_ops_and_epics.sql',
      '004_erp_os_modules.sql',
      '005_accounting_hr_calendar.sql',
    ];
    const files = migrationNames.map((f) => ({
      version: f,
      sql: fs.readFileSync(path.resolve('docs/migrations', f), 'utf8'),
    }));
    const firstMig = await pg.applyMigrations(files);
    assert.equal(firstMig.applied.length, 5);
    const secondMig = await pg.applyMigrations(files);
    assert.equal(secondMig.skipped.length, 5);

    const store = new TenantDataStore();
    const tA = store.createInstitute({ ownerUserId: 'ua', ownerEmail: 'a@m2.test', ownerName: 'Owner A', name: 'Alpha School', city: 'Pune', segment: 'School' });
    const tB = store.createInstitute({ ownerUserId: 'ub', ownerEmail: 'b@m2.test', ownerName: 'Owner B', name: 'Beta Coaching', city: 'Kota', segment: 'Coaching' });

    store.createAcademicEvent({
      instituteId: tA.institute.id,
      sessionLabel: '2026-27',
      title: 'Alpha Republic Holiday',
      eventType: 'Holiday',
      eventDate: '2027-01-26',
      affectsAttendance: true,
      actorUserId: 'ua',
      actorRole: 'Institution Owner',
    });
    store.createExpense({
      instituteId: tA.institute.id,
      sessionLabel: '2026-27',
      expenseDate: '2026-12-08',
      category: 'Utilities & Rent',
      vendorName: 'Alpha Landlord',
      amountInr: 25000,
      paymentMode: 'Bank Transfer',
      autoPost: true,
      actorUserId: 'ua',
      actorRole: 'Institution Owner',
    });
    store.lockAccountingPeriod({
      instituteId: tA.institute.id,
      periodKey: '2026-11',
      actorUserId: 'ua',
      actorRole: 'Institution Owner',
    });
    store.upsertPayrollProfile({
      instituteId: tA.institute.id,
      staffName: 'Alpha Staff',
      staffEmail: 'staff-a@m2.test',
      designation: 'Physics HOD',
      basicInr: 60000,
      hraInr: 20000,
      allowancesInr: 5000,
      pfDeductionInr: 1800,
      ptDeductionInr: 200,
      tdsDeductionInr: 4000,
      actorUserId: 'ua',
      actorRole: 'Institution Owner',
    });
    store.generatePayrollRun({
      instituteId: tA.institute.id,
      monthKey: '2026-12',
      sessionLabel: '2026-27',
      actorUserId: 'ua',
      actorRole: 'Institution Owner',
    });
    store.upsertPayrollProfile({
      instituteId: tB.institute.id,
      staffName: 'Beta Faculty',
      staffEmail: 'staff-b@m2.test',
      designation: 'Chemistry HOD',
      basicInr: 70000,
      actorUserId: 'ub',
      actorRole: 'Institution Owner',
    });

    await pg.saveAsync(store.exportSnapshot());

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

    const countsA = await withTenantTransaction(executor, uuidA, async (c) => {
      const ev = await c.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM erp_academic_events');
      const ex = await c.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM erp_expenses');
      const pp = await c.query<{ staff_name: string }>('SELECT staff_name FROM erp_payroll_profiles');
      const pr = await c.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM erp_payroll_runs');
      const pi = await c.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM erp_payroll_items');
      return {
        events: Number(ev.rows[0].c),
        expenses: Number(ex.rows[0].c),
        profiles: pp.rows.map((r) => r.staff_name),
        runs: Number(pr.rows[0].c),
        items: Number(pi.rows[0].c),
      };
    }, { roleName: 'eduyield_app_rls' });

    assert.equal(countsA.events, 1);
    assert.equal(countsA.expenses, 1);
    assert.deepEqual(countsA.profiles, ['Alpha Staff']);
    assert.equal(countsA.runs, 1);
    assert.equal(countsA.items, 1);

    const seenByB = await withTenantTransaction(executor, uuidB, async (c) => {
      const ex = await c.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM erp_expenses');
      const pr = await c.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM erp_payroll_runs');
      const pp = await c.query<{ staff_name: string }>('SELECT staff_name FROM erp_payroll_profiles');
      return {
        expenses: Number(ex.rows[0].c),
        runs: Number(pr.rows[0].c),
        profiles: pp.rows.map((r) => r.staff_name),
      };
    }, { roleName: 'eduyield_app_rls' });

    assert.equal(seenByB.expenses, 0);
    assert.equal(seenByB.runs, 0);
    assert.deepEqual(seenByB.profiles, ['Beta Faculty']);
  } finally {
    await db.close();
  }
});
