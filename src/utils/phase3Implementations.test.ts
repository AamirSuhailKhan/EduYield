import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  ConfiguredMessagingAdapter,
  ConfiguredPaymentGatewayAdapter,
} from '../integrations/adapters.ts';
import { createApp } from '../server/app.ts';
import { InMemoryDurableJobQueue, PostgresDurableJobQueue, startDurableJobWorker } from './durableJobQueue.ts';
import { buildOfficialReceiptPdfBuffer, computeB2bGstQuoteDesignOnly, OfficialReceiptPdfRenderer } from './pdfReceipt.ts';
import { resolvePgPoolConfig, verifyPublicTurnstileToken } from './serverSecurity.ts';
import { TenantDataStore } from './tenantEngine.ts';
import {
  PostgresTenantPersistence,
  SnapshotVersionConflictError,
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
  return {
    query: client.query.bind(client),
    async connect() {
      return client;
    },
  };
}

async function bootTempServer(store: TenantDataStore, jobQueue = new InMemoryDurableJobQueue()) {
  const app = createApp({
    store,
    durableJobQueue: jobQueue,
    superAdminUserIds: ['super-admin-1'],
    verifyToken: async (bearer) => {
      if (bearer === 'owner-tok') {
        return { userId: 'owner-1', email: 'owner@school.in', emailVerified: true, mfaVerified: true };
      }
      if (bearer === 'counsellor-tok') {
        return { userId: 'counsellor-1', email: 'counsellor@school.in', emailVerified: true, mfaVerified: false };
      }
      if (bearer === 'parent-tok') {
        return { userId: 'parent-1', email: 'parent@home.in', emailVerified: true, mfaVerified: false };
      }
      if (bearer === 'super-tok') {
        return { userId: 'super-admin-1', email: 'ops@eduyield.in', emailVerified: true, mfaVerified: true };
      }
      throw Object.assign(new Error('Unknown test token'), { statusCode: 401 });
    },
  });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as import('node:net').AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res()))),
  };
}

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  return async () => {
    const prev: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(vars)) {
      prev[k] = process.env[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
}

test('PGlite relational sync (Option B) + 003 durable job queue retries and DLQ', async () => {
  const db = new PGlite();
  const executor = wrapPgliteExecutor(db);
  try {
    const migrations = ['001_initial_schema.sql', '002_remediation_tables.sql', '003_durable_ops_and_epics.sql'].map(
      (name) => ({
        version: name,
        sql: fs.readFileSync(path.resolve(process.cwd(), 'docs', 'migrations', name), 'utf8'),
      }),
    );
    const pgPersistence = new PostgresTenantPersistence({
      executor,
      instanceKey: 'phase3-test',
      relationalSync: true,
    });
    await pgPersistence.applyMigrations(migrations);

    const store = new TenantDataStore();
    const { institute } = store.createInstitute({
      ownerUserId: 'owner-1',
      ownerEmail: 'owner@school.in',
      ownerName: 'Owner One',
      name: 'RelSync Academy',
      city: 'Pune',
      segment: 'School',
    });
    store.addLead(
      {
        instituteId: institute.id,
        studentName: 'Aarav Rao',
        guardianName: 'Meera Rao',
        phone: '+91 9823011223',
        courseInterest: 'Class 9 CBSE',
        source: 'Meta Ads',
        campaign: 'Winter 2026',
        stage: 'New',
        temperature: 'Warm',
        decisionMaker: 'Parent',
        assignedTo: 'Counselor',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 65000,
        lostReason: null,
        preferredLanguage: 'Hindi',
        lastNote: 'Test intake',
      },
      'owner-1',
      'Institution Owner',
    );
    const feeAcc = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Aarav Rao',
        guardianName: 'Meera Rao',
        phone: '9823011223',
        classBatch: 'IX-A',
        termLabel: 'Term 1',
        totalFee: 65000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 0,
        dueDate: '2026-12-20',
        daysOverdue: 0,
        paymentMode: 'UPI',
        reconciliationStatus: 'Pending',
        autoPayEnrolled: false,
        holdSensitive: false,
        holdReason: null,
        promiseStatus: 'None',
        promiseDate: null,
        promiseAmount: null,
        preferredLanguage: 'Hindi',
        cadenceStage: 'Manual review',
        lastOutboundAt: null,
      },
      'owner-1',
      'Institution Owner',
    );
    store.recordPayment({
      instituteId: institute.id,
      accountId: feeAcc.id,
      amount: 25000,
      mode: 'UPI',
      reference: 'UTRREL25000',
      source: 'manual',
      actorUserId: 'owner-1',
      actorRole: 'Institution Owner',
    });

    await pgPersistence.saveAsync(store.exportSnapshot());
    await pgPersistence.saveAsync(store.exportSnapshot()); // idempotent re-sync of immutable payment_transactions

    const relTenants = await db.query<{ name: string }>('SELECT name FROM tenants');
    assert.equal(relTenants.rows.length, 1);
    assert.equal(relTenants.rows[0].name, 'RelSync Academy');

    const relPayments = await db.query<{ amount_paise: string | number; reference: string }>(
      'SELECT amount_paise, reference FROM payment_transactions',
    );
    assert.equal(relPayments.rows.length, 1);
    assert.equal(Number(relPayments.rows[0].amount_paise), 2500000);
    assert.equal(relPayments.rows[0].reference, 'UTRREL25000');

    // Epic 04: Durable job queue fail-closed & PGlite retry + dead-letter
    const disabledQueue = new PostgresDurableJobQueue(executor, { enabled: false });
    await assert.rejects(
      disabledQueue.enqueue('fees.reminder.sweep', { instituteId: institute.id }, { singletonKey: 'k1' }),
      /ENABLE_PG_BOSS_QUEUE=false/,
    );

    const queue = new PostgresDurableJobQueue(executor, { enabled: true });
    const q1 = await queue.enqueue(
      'fees.reminder.sweep',
      { instituteId: institute.id },
      { singletonKey: 'sweep-daily-1', retryLimit: 2 },
    );
    const q2 = await queue.enqueue(
      'fees.reminder.sweep',
      { instituteId: institute.id },
      { singletonKey: 'sweep-daily-1', retryLimit: 2 },
    );
    assert.equal(q1.deduplicated, false);
    assert.equal(q2.deduplicated, true);
    assert.equal(q2.jobId, q1.jobId);

    const firstTry = await queue.claimAndRunNext('fees.reminder.sweep', async () => {
      throw new Error('Transient BSP timeout');
    });
    assert.equal(firstTry.status, 'queued');
    await db.query(`UPDATE eduyield_job_queue SET available_at = NOW() - INTERVAL '1 second' WHERE id = $1::uuid`, [
      q1.jobId,
    ]);
    const secondTry = await queue.claimAndRunNext('fees.reminder.sweep', async () => {
      throw new Error('Permanent template rejection');
    });
    assert.equal(secondTry.status, 'dead_letter');

    const jobs = await queue.listJobs(institute.id);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, 'dead_letter');
    assert.equal(jobs[0].attempts, 2);
  } finally {
    await db.close();
  }
});

test('startDurableJobWorker stays dormant when disabled and drains queues cleanly when enabled', async () => {
  const queue = new InMemoryDurableJobQueue({ enabled: true });
  await queue.enqueue(
    'workflows.rule.evaluate',
    { instituteId: 'inst-worker-1' },
    { singletonKey: 'manual:workflow:inst-worker-1', retryLimit: 2 },
  );

  const dormant = startDurableJobWorker({
    jobQueue: queue,
    enabled: false,
    onRunSweep: async () => {
      throw new Error('Must not execute while dormant');
    },
  });
  assert.equal(dormant.enabled, false);
  assert.equal(await dormant.tick(), 0);
  dormant.stop();

  const seen: Array<{ queue: string; instituteId: string | null }> = [];
  const active = startDurableJobWorker({
    jobQueue: queue,
    enabled: true,
    intervalMs: 60_000,
    getInstituteIds: () => ['inst-worker-1'],
    onRunSweep: async (job) => {
      seen.push({ queue: job.queueName, instituteId: job.instituteId });
    },
  });
  try {
    assert.equal(active.enabled, true);
    const firstCount = await active.tick();
    assert.equal(firstCount, 2);
    assert.deepEqual(
      seen.map((s) => s.queue).sort(),
      ['fees.reminder.sweep', 'workflows.rule.evaluate'],
    );
    // Second tick inside same hour stays idempotent via lastScheduledHour + singletonKey
    const secondCount = await active.tick();
    assert.equal(secondCount, 0);
  } finally {
    active.stop();
  }
});

test(
  'Epics 01, 02, 03, 05, 06, 07, 08 fail-closed & end-to-end HTTP workflows',
  withEnv(
    {
      ENABLE_PAYMENT_WEBHOOKS: undefined,
      ENABLE_MESSAGING_ADAPTER: undefined,
      ENABLE_TELEPHONY_WEBHOOKS: undefined,
      ENABLE_META_LEAD_ADS: undefined,
      ENABLE_PDF_RECEIPTS: undefined,
      ENABLE_B2B_BILLING: undefined,
      ENABLE_SUPPORT_IMPERSONATION: undefined,
      ENABLE_EXTENDED_STAGES: 'true',
      ENABLE_PG_BOSS_QUEUE: undefined,
      ENABLE_PUBLIC_CAPTCHA: undefined,
    },
    async () => {
      const store = new TenantDataStore();
      const { institute } = store.createInstitute({
        ownerUserId: 'owner-1',
        ownerEmail: 'owner@school.in',
        ownerName: 'Principal Owner',
        name: 'Vidya Mandir',
        city: 'Jaipur',
        segment: 'School',
      });
      const counsellorInv = store.createInvitation({
        instituteId: institute.id,
        email: 'counsellor@school.in',
        role: 'Admission Counsellor',
        branchIds: [],
        invitedBy: 'owner-1',
        actorRole: 'Institution Owner',
      });
      store.acceptInvitation({
        rawToken: counsellorInv.rawToken,
        userId: 'counsellor-1',
        userEmail: 'counsellor@school.in',
        displayName: 'Counselor Maya',
      });

      const feeAcc = store.addFeeAccount(
        {
          instituteId: institute.id,
          studentName: 'Kabir Verma',
          guardianName: 'Suresh Verma',
          phone: '9811122233',
          classBatch: 'X-B',
          termLabel: 'Term 2',
          totalFee: 40000,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: 0,
          dueDate: '2026-12-22',
          daysOverdue: 0,
          paymentMode: 'UPI',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: false,
          holdSensitive: false,
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: 'Hindi',
          cadenceStage: 'Manual review',
          lastOutboundAt: null,
        },
        'owner-1',
        'Institution Owner',
      );
      const otherAcc = store.addFeeAccount(
        {
          instituteId: institute.id,
          studentName: 'Riya Gupta',
          guardianName: 'Anita Gupta',
          phone: '9811122244',
          classBatch: 'X-B',
          termLabel: 'Term 2',
          totalFee: 40000,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: 0,
          dueDate: '2026-12-22',
          daysOverdue: 0,
          paymentMode: 'UPI',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: false,
          holdSensitive: false,
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: 'Hindi',
          cadenceStage: 'Manual review',
          lastOutboundAt: null,
        },
        'owner-1',
        'Institution Owner',
      );

      const parentInv = store.createInvitation({
        instituteId: institute.id,
        email: 'parent@home.in',
        role: 'Parent',
        branchIds: [],
        linkedStudentIds: [feeAcc.id],
        invitedBy: 'owner-1',
        actorRole: 'Institution Owner',
      });
      store.acceptInvitation({
        rawToken: parentInv.rawToken,
        userId: 'parent-1',
        userEmail: 'parent@home.in',
        displayName: 'Suresh Verma',
      });

      const { receipt } = store.recordPayment({
        instituteId: institute.id,
        accountId: feeAcc.id,
        amount: 15000,
        mode: 'UPI',
        reference: 'UTRKABIR15000',
        source: 'manual',
        actorUserId: 'owner-1',
        actorRole: 'Institution Owner',
      });
      const { receipt: otherReceipt } = store.recordPayment({
        instituteId: institute.id,
        accountId: otherAcc.id,
        amount: 12000,
        mode: 'UPI',
        reference: 'UTRRIYA12000',
        source: 'manual',
        actorUserId: 'owner-1',
        actorRole: 'Institution Owner',
      });

      const lead = store.addLead(
        {
          instituteId: institute.id,
          studentName: 'Ishaan Sharma',
          guardianName: 'Vikram Sharma',
          phone: '9876500001',
          courseInterest: 'Class 11 JEE',
          source: 'Referral',
          campaign: 'Alumni',
          stage: 'New',
          temperature: 'Hot',
          decisionMaker: 'Parent',
          assignedTo: 'Counselor Maya',
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: 90000,
          lostReason: null,
          preferredLanguage: 'English',
          lastNote: 'Referred by senior',
        },
        'counsellor-1',
        'Admission Counsellor',
      );

      const { baseUrl, close } = await bootTempServer(store);
      try {
        // Epic 05: Advance to Demo Booked, then block backward step without approval
        const adv1 = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer counsellor-tok' },
          body: JSON.stringify({ nextStage: 'Demo Booked', note: 'Parent booked campus demo.' }),
        });
        assert.equal(adv1.status, 200);

        const backwardBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer counsellor-tok' },
          body: JSON.stringify({ nextStage: 'Contacted', note: 'Need rescheduling' }),
        });
        assert.equal(backwardBlocked.status, 409);
        const blockBody = (await backwardBlocked.json()) as { code?: string };
        assert.equal(blockBody.code, 'STAGE_APPROVAL_REQUIRED');

        const reqApproval = await fetch(
          `${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage-approval-request`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer counsellor-tok' },
            body: JSON.stringify({ toStage: 'Contacted', reason: 'Parent asked to reschedule campus visit' }),
          },
        );
        assert.equal(reqApproval.status, 201);
        const { request: stgReq } = (await reqApproval.json()) as { request: { id: string } };

        const counsellorCannotApprove = await fetch(
          `${baseUrl}/api/tenants/${institute.id}/stage-approval-requests/${stgReq.id}/decide`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer counsellor-tok' },
            body: JSON.stringify({ decision: 'approved' }),
          },
        );
        assert.equal(counsellorCannotApprove.status, 403);

        const ownerApproves = await fetch(
          `${baseUrl}/api/tenants/${institute.id}/stage-approval-requests/${stgReq.id}/decide`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
            body: JSON.stringify({ decision: 'approved', decisionNote: 'Approved for rescheduling' }),
          },
        );
        assert.equal(ownerApproves.status, 200);
        const approvedPayload = (await ownerApproves.json()) as { lead?: { stage: string } };
        assert.equal(approvedPayload.lead?.stage, 'Contacted');

        // Epic 01, 02, 03, 04, 06, 07 fail-closed when flags false
        const pdfDisabled = await fetch(`${baseUrl}/api/tenants/${institute.id}/receipts/${receipt.id}/pdf`, {
          headers: { Authorization: 'Bearer parent-tok' },
        });
        assert.equal(pdfDisabled.status, 503);

        const linkDisabled = await fetch(
          `${baseUrl}/api/tenants/${institute.id}/fee-accounts/${feeAcc.id}/payment-links`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
            body: JSON.stringify({ amount: 5000 }),
          },
        );
        assert.equal(linkDisabled.status, 503);

        const quoteDisabled = await fetch(`${baseUrl}/api/tenants/${institute.id}/subscription/quote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
          body: JSON.stringify({ monthlyRetainerInr: 20000, daysUsed: 15, daysInPeriod: 30, sameStateSupply: true }),
        });
        assert.equal(quoteDisabled.status, 503);

        // Epic 06 enabled + Parent strict isolation
        process.env.ENABLE_PDF_RECEIPTS = 'true';
        const pdfParentOwn = await fetch(`${baseUrl}/api/tenants/${institute.id}/receipts/${receipt.id}/pdf`, {
          headers: { Authorization: 'Bearer parent-tok' },
        });
        assert.equal(pdfParentOwn.status, 200);
        assert.equal(pdfParentOwn.headers.get('content-type'), 'application/pdf');
        assert.equal(pdfParentOwn.headers.get('cache-control'), 'no-store');
        const pdfBytes = Buffer.from(await pdfParentOwn.arrayBuffer());
        assert.ok(pdfBytes.toString('utf8').startsWith('%PDF-1.4'));
        assert.ok(pdfBytes.toString('utf8').includes('%%EOF'));
        assert.ok(pdfBytes.byteLength < 4096);

        const pdfParentOther = await fetch(`${baseUrl}/api/tenants/${institute.id}/receipts/${otherReceipt.id}/pdf`, {
          headers: { Authorization: 'Bearer parent-tok' },
        });
        assert.equal(pdfParentOther.status, 404);

        // Epic 01 Bank UTR Settlement Batch Reconciliation (paise exact)
        const stlRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/reconciliation/settlement-batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
          body: JSON.stringify({
            utrNumber: 'HDFCSETTLE9901',
            settlementAmountPaise: 1500000,
            receiptIds: [receipt.id],
          }),
        });
        assert.equal(stlRes.status, 201);
        const { settlement } = (await stlRes.json()) as { settlement: { status: string; matchedReceiptsPaise: number } };
        assert.equal(settlement.status, 'matched');
        assert.equal(settlement.matchedReceiptsPaise, 1500000);

        // Epic 08 Customer-Approved Support Impersonation Grant lifecycle
        process.env.ENABLE_SUPPORT_IMPERSONATION = 'true';
        const diagDenied = await fetch(`${baseUrl}/api/admin/tenants/${institute.id}/diagnostics`, {
          headers: { Authorization: 'Bearer super-tok' },
        });
        assert.equal(diagDenied.status, 403);

        const tktRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/support-tickets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
          body: JSON.stringify({
            category: 'reconciliation',
            priority: 'High',
            subject: 'Check settlement mismatch',
            description: 'Need temporary diagnostic check',
          }),
        });
        assert.equal(tktRes.status, 201);
        const { ticket } = (await tktRes.json()) as { ticket: { id: string } };

        const grantRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/support-grants`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
          body: JSON.stringify({
            supportTicketId: ticket.id,
            grantedToSuperAdminUid: 'super-admin-1',
            ttlMinutes: 60,
          }),
        });
        assert.equal(grantRes.status, 201);
        const { grant } = (await grantRes.json()) as { grant: { grantId: string } };

        const diagOk = await fetch(`${baseUrl}/api/admin/tenants/${institute.id}/diagnostics`, {
          headers: { Authorization: 'Bearer super-tok' },
        });
        assert.equal(diagOk.status, 200);
        const diagJson = (await diagOk.json()) as { scope: string; counts: { feeAccounts: number } };
        assert.equal(diagJson.scope, 'read_only_diagnostics');
        assert.equal(diagJson.counts.feeAccounts, 2);

        const revokeRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/support-grants/${grant.grantId}/revoke`, {
          method: 'POST',
          headers: { Authorization: 'Bearer owner-tok' },
        });
        assert.equal(revokeRes.status, 200);

        const diagAfterRevoke = await fetch(`${baseUrl}/api/admin/tenants/${institute.id}/diagnostics`, {
          headers: { Authorization: 'Bearer super-tok' },
        });
        assert.equal(diagAfterRevoke.status, 403);

        // Epic 02 Signed Inbound Opt-Out Webhook + Idempotent Replay
        process.env.ENABLE_MESSAGING_ADAPTER = 'true';
        process.env.META_APP_SECRET = 'test_meta_app_secret_999';
        const inboundBody = JSON.stringify({
          instituteId: institute.id,
          phone: '+91 9811122233',
          channel: 'WhatsApp',
          text: 'STOP sending reminders',
          messageId: 'wamid.test.001',
        });
        const badInbound = await fetch(`${baseUrl}/api/webhooks/messaging/inbound`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
          body: inboundBody,
        });
        assert.equal(badInbound.status, 401);

        const validHubSig =
          'sha256=' + createHmac('sha256', process.env.META_APP_SECRET).update(inboundBody).digest('hex');
        const goodInbound = await fetch(`${baseUrl}/api/webhooks/messaging/inbound`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': validHubSig },
          body: inboundBody,
        });
        assert.equal(goodInbound.status, 202);
        const inboundJson = (await goodInbound.json()) as { optedOut: boolean; duplicate: boolean };
        assert.equal(inboundJson.optedOut, true);
        assert.equal(inboundJson.duplicate, false);

        const replayInbound = await fetch(`${baseUrl}/api/webhooks/messaging/inbound`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': validHubSig },
          body: inboundBody,
        });
        const replayJson = (await replayInbound.json()) as { duplicate: boolean };
        assert.equal(replayJson.duplicate, true);

        // Epic 03 Telephony + Meta Lead Ads verification & deduplication
        process.env.ENABLE_TELEPHONY_WEBHOOKS = 'true';
        process.env.TELEPHONY_WEBHOOK_SECRET = 'tel_secret_123';
        const telPayload = JSON.stringify({
          instituteId: institute.id,
          From: '09876500001', // same phone as Ishaan Sharma -> should dedupe cleanly!
          CallSid: 'CA_TEST_1',
          Status: 'missed',
          callerName: 'Vikram Sharma',
        });
        const telSig = createHmac('sha256', process.env.TELEPHONY_WEBHOOK_SECRET).update(telPayload).digest('hex');
        const telRes = await fetch(`${baseUrl}/api/webhooks/telephony`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-telephony-signature': telSig },
          body: telPayload,
        });
        assert.equal(telRes.status, 202);
        const telJson = (await telRes.json()) as { deduped: boolean; leadId: string };
        assert.equal(telJson.deduped, true);
        assert.equal(telJson.leadId, lead.id);

        process.env.ENABLE_META_LEAD_ADS = 'true';
        process.env.META_VERIFY_TOKEN = 'meta_verify_tok_123';
        const challengeRes = await fetch(
          `${baseUrl}/api/webhooks/meta-leads?hub.mode=subscribe&hub.verify_token=meta_verify_tok_123&hub.challenge=CHALLENGE99`,
        );
        assert.equal(challengeRes.status, 200);
        assert.equal(await challengeRes.text(), 'CHALLENGE99');
      } finally {
        await close();
      }
    },
  ),
);

test('Direct unit checks for PDF renderer, B2B GST quote, Payment/Messaging adapters & Turnstile', async () => {
  // PDF fail closed & direct buffer validation
  const disabledPdf = new OfficialReceiptPdfRenderer({ enabled: false });
  await assert.rejects(
    disabledPdf.renderOfficialReceiptPdf({
      instituteName: 'X',
      receiptId: 'r1',
      studentName: 'S',
      guardianName: 'G',
      amountPaise: 10000,
      reference: 'REF1',
      verifiedGateway: false,
      issuedAtIso: '2026-12-11T00:00:00Z',
    }),
    /ENABLE_PDF_RECEIPTS=false/,
  );
  const directPdf = buildOfficialReceiptPdfBuffer({
    instituteName: 'Test Academy',
    receiptId: 'rec-1',
    studentName: 'Aarav',
    guardianName: 'Meera',
    amountPaise: 420000,
    reference: 'UTR1234',
    verifiedGateway: true,
    issuedAtIso: '2026-12-11T00:00:00Z',
  });
  assert.ok(directPdf.toString('utf8').includes('Rs. 4,200.00'));

  // B2B GST quote design-only
  assert.throws(() =>
    computeB2bGstQuoteDesignOnly(
      { monthlyRetainerInr: 20000, daysUsed: 15, daysInPeriod: 30, sameStateSupply: true },
      { enabled: false },
    ),
  );
  const quote = computeB2bGstQuoteDesignOnly(
    {
      monthlyRetainerInr: 20000,
      daysUsed: 15,
      daysInPeriod: 30,
      sameStateSupply: true,
      includeTdsSection194JEstimate: true,
    },
    { enabled: true },
  );
  assert.equal(quote.subtotalPaise, 1000000);
  assert.equal(quote.cgstPaise, 90000);
  assert.equal(quote.sgstPaise, 90000);
  assert.equal(quote.igstPaise, 0);
  assert.equal(quote.grossInvoicePaise, 1180000);
  assert.equal(quote.estimatedTdsCreditPaise, 100000);

  // Payment adapter with mock fetch
  await withEnv({ ENABLE_PAYMENT_WEBHOOKS: 'true' }, async () => {
    const rzp = new ConfiguredPaymentGatewayAdapter({
      provider: 'razorpay',
      keyId: 'rzp_test_1',
      keySecret: 'secret_1',
      fetchFn: (async () =>
        new Response(JSON.stringify({ id: 'plink_123', short_url: 'https://rzp.io/i/plink_123' }), {
          status: 200,
        })) as typeof fetch,
    });
    const link = await rzp.createHostedPaymentLink({
      instituteId: 'i1',
      accountId: 'a1',
      intentId: 'pi-1',
      amountPaise: 500000,
      guardianName: 'Parent',
      guardianPhone: '+91 9811111111',
      receiptReference: 'REF-1',
    });
    assert.equal(link.provider, 'razorpay');
    assert.equal(link.hostedUrl, 'https://rzp.io/i/plink_123');
  })();

  // Messaging adapter blocks unapproved template or disabled state
  await withEnv({ ENABLE_MESSAGING_ADAPTER: 'true' }, async () => {
    const msgAdapter = new ConfiguredMessagingAdapter({
      endpointUrl: 'https://bsp.example.in/v1/send',
      apiKey: 'bsp_live_test_1',
      fetchFn: (async () => new Response(JSON.stringify({ messageId: 'm-1' }), { status: 200 })) as typeof fetch,
    });
    await assert.rejects(
      msgAdapter.dispatchApprovedTemplate({
        instituteId: 'i1',
        recipientPhone: '9811122233',
        approvedTemplateId: '',
        evaluationInput: {
          template: {
            id: 't1',
            desk: 'admissions',
            name: 'Followup',
            cadenceStep: 'Day 1',
            channel: 'WhatsApp',
            language: 'English',
            tone: 'Respectful',
            approvalStatus: 'Approved',
            body: 'Hello {guardian_name}',
          },
          channel: 'WhatsApp',
          holdSensitive: false,
          outboundCountTodayOnChannel: 0,
          localHour: 11,
          consent: {
            whatsappOptIn: true,
            smsOptIn: false,
            voiceOptIn: false,
            guardianVerifiedForMinor: true,
            optOutChannels: [],
          },
          variables: { guardian_name: 'Suresh' },
          providerConfigured: true,
        },
      }),
      /UNAPPROVED_TEMPLATE/,
    );

    const dispatched = await msgAdapter.dispatchApprovedTemplate({
      instituteId: 'i1',
      recipientPhone: '9811122233',
      approvedTemplateId: 'meta_tpl_fee_due_01',
      evaluationInput: {
        template: {
          id: 't1',
          desk: 'admissions',
          name: 'Followup',
          cadenceStep: 'Day 1',
          channel: 'WhatsApp',
          language: 'English',
          tone: 'Respectful',
          approvalStatus: 'Approved',
          body: 'Hello {guardian_name}',
        },
        channel: 'WhatsApp',
        holdSensitive: false,
        outboundCountTodayOnChannel: 0,
        localHour: 11,
        consent: {
          whatsappOptIn: true,
          smsOptIn: false,
          voiceOptIn: false,
          guardianVerifiedForMinor: true,
          optOutChannels: [],
        },
        variables: { guardian_name: 'Suresh' },
        providerConfigured: true,
      },
    });
    assert.equal(dispatched.accepted, true);
    assert.equal(dispatched.providerMessageId, 'm-1');
  })();

  // Turnstile fail-closed check
  const failClosed = await verifyPublicTurnstileToken({
    enabled: true,
    secretKey: 'turnstile_secret_123',
    token: '',
    remoteIp: '127.0.0.1',
  });
  assert.equal(failClosed.ok, false);

  const verifiedOk = await verifyPublicTurnstileToken({
    enabled: true,
    secretKey: 'turnstile_secret_123',
    token: 'tok-ok',
    remoteIp: '127.0.0.1',
    fetchFn: (async () => new Response(JSON.stringify({ success: true }), { status: 200 })) as typeof fetch,
  });
  assert.equal(verifiedOk.ok, true);
});

test('Neon PgPool defaults & single transient disconnect retry never bypass 409 CAS', async () => {
  const neonPool = resolvePgPoolConfig(
    'postgresql://eduyield_owner:secret@ep-demo-123-pooler.ap-south-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require',
    {},
  );
  assert.equal(neonPool.max, 5);
  assert.equal(neonPool.idleTimeoutMillis, 20_000);
  assert.equal(neonPool.connectionTimeoutMillis, 15_000);
  assert.deepEqual(neonPool.ssl, { rejectUnauthorized: true });

  const db = new PGlite();
  const baseExecutor = wrapPgliteExecutor(db);
  try {
    const persistence = new PostgresTenantPersistence({ executor: baseExecutor, instanceKey: 'neon-retry' });
    await persistence.ensureSnapshotTable();
    const store = new TenantDataStore();

    let dropOnce = true;
    const flakyExecutor: SqlQueryExecutor = {
      query: baseExecutor.query,
      async connect() {
        const inner = await baseExecutor.connect!();
        return {
          async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
            if (dropOnce && /SELECT version FROM eduyield_state_snapshots/i.test(sql)) {
              dropOnce = false;
              throw new Error('Connection terminated unexpectedly');
            }
            return inner.query<T>(sql, params);
          },
          release() {
            inner.release?.();
          },
        };
      },
    };

    const flakyPersistence = new PostgresTenantPersistence({ executor: flakyExecutor, instanceKey: 'neon-retry' });
    const saved = await flakyPersistence.saveAsync(store.exportSnapshot());
    assert.equal(saved.version, 1);

    await assert.rejects(
      flakyPersistence.saveAsync(store.exportSnapshot(), { expectedVersion: 99 }),
      SnapshotVersionConflictError,
    );
  } finally {
    await db.close();
  }
});

test('startDurableJobWorker stays dormant when disabled and drains queues cleanly when enabled', async () => {
  const queue = new InMemoryDurableJobQueue({ enabled: true });
  await queue.enqueue(
    'workflows.rule.evaluate',
    { instituteId: 'inst-worker-1' },
    { singletonKey: 'manual:workflow:inst-worker-1', retryLimit: 2 },
  );

  const dormant = startDurableJobWorker({
    jobQueue: queue,
    enabled: false,
    onRunSweep: async () => {
      throw new Error('Must not execute while dormant');
    },
  });
  assert.equal(dormant.enabled, false);
  assert.equal(await dormant.tick(), 0);
  dormant.stop();

  const seen: Array<{ queue: string; instituteId: string | null }> = [];
  const active = startDurableJobWorker({
    jobQueue: queue,
    enabled: true,
    intervalMs: 60_000,
    getInstituteIds: () => ['inst-worker-1'],
    onRunSweep: async (job) => {
      seen.push({ queue: job.queueName, instituteId: job.instituteId });
    },
  });
  try {
    assert.equal(active.enabled, true);
    const firstCount = await active.tick();
    assert.equal(firstCount, 2);
    assert.deepEqual(
      seen.map((s) => s.queue).sort(),
      ['fees.reminder.sweep', 'workflows.rule.evaluate'],
    );
    // Second tick inside same hour stays idempotent via lastScheduledHour + singletonKey
    const secondCount = await active.tick();
    assert.equal(secondCount, 0);
  } finally {
    active.stop();
  }
});
