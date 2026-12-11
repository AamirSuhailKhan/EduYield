import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import type { AccessContext } from './rbac.ts';
import { TenantDataStore } from './tenantEngine.ts';
import { PostgresRateLimitStore, parseTrustProxySetting, type RateLimitStore } from './rateLimiter.ts';
import type { SqlQueryExecutor } from './tenantPersistence.ts';

const TOKENS: Record<string, AccessContext> = {
  'tok-owner-a': { userId: 'uid-owner-a', email: 'owner-a@inst.test', emailVerified: true },
  'tok-owner-b': { userId: 'uid-owner-b', email: 'owner-b@inst.test', emailVerified: true },
  'tok-counsellor-a': { userId: 'uid-counsellor-a', email: 'counsellor@inst-a.test', emailVerified: true },
  'tok-accountant-a': { userId: 'uid-accountant-a', email: 'accountant@inst-a.test', emailVerified: true },
  'tok-parent-a': { userId: 'uid-parent-a', email: 'parent-a@home.test', emailVerified: true },
  'tok-super-no-mfa': { userId: 'uid-super', email: 'super@eduyield.in', emailVerified: true, mfaVerified: false },
  'tok-super-mfa': { userId: 'uid-super', email: 'super@eduyield.in', emailVerified: true, mfaVerified: true },
};

async function withServer(
  run: (baseUrl: string, store: TenantDataStore) => Promise<void>,
  opts: {
    enablePaymentWebhooks?: boolean;
    razorpayWebhookSecret?: string;
    superAdminUserIds?: string[];
    isProduction?: boolean;
    firebaseAuthDomain?: string;
  } = {},
) {
  const store = new TenantDataStore();
  const app = createApp({
    store,
    enableAi: false,
    enablePaymentWebhooks: opts.enablePaymentWebhooks ?? false,
    razorpayWebhookSecret: opts.razorpayWebhookSecret,
    superAdminUserIds: opts.superAdminUserIds,
    isProduction: opts.isProduction,
    firebaseAuthDomain: opts.firebaseAuthDomain,
    verifyToken: async (token) => {
      const actor = TOKENS[token];
      if (!actor) throw Object.assign(new Error('Invalid session.'), { statusCode: 401 });
      return actor;
    },
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await run(baseUrl, store);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('HTTP security headers, disabled AI/webhooks default, and unauthenticated rejection', async () => {
  await withServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('x-powered-by'), null);
    const body = (await health.json()) as { ok: boolean; aiEnabled: boolean; paymentWebhooksEnabled: boolean };
    assert.equal(body.ok, true);
    assert.equal(body.aiEnabled, false);
    assert.equal(body.paymentWebhooksEnabled, false);

    const noAuth = await fetch(`${baseUrl}/api/tenants`);
    assert.equal(noAuth.status, 401);

    const aiDisabled = await fetch(`${baseUrl}/api/ai/tone-check`, { method: 'POST' });
    assert.equal(aiDisabled.status, 503);

    const webhookDisabled = await fetch(`${baseUrl}/api/webhooks/razorpay`, { method: 'POST' });
    assert.equal(webhookDisabled.status, 503);
  });

  // Production CSP & COOP popup checks (B1)
  await withServer(
    async (baseUrl) => {
      const prodHealth = await fetch(`${baseUrl}/api/health`);
      assert.equal(prodHealth.status, 200);
      assert.equal(prodHealth.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      const csp = prodHealth.headers.get('content-security-policy') || '';
      assert.match(csp, /frame-src https:\/\/accounts\.google\.com https:\/\/auth-stage\.firebaseapp\.com/);
      assert.match(csp, /script-src 'self' https:\/\/apis\.google\.com/);
      assert.match(csp, /connect-src[^;]*https:\/\/firestore\.googleapis\.com/);
    },
    { isProduction: true, firebaseAuthDomain: 'https://auth-stage.firebaseapp.com/' },
  );

  // Header-injection defense on malformed authDomain
  await withServer(
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health`);
      const csp = res.headers.get('content-security-policy') || '';
      assert.equal(csp.includes('evil.test'), false);
      assert.match(csp, /frame-src https:\/\/accounts\.google\.com;/);
    },
    { isProduction: true, firebaseAuthDomain: 'evil.test; script-src *' },
  );
});

test('HTTP multi-tenant isolation, staff invite/revocation, RBAC bounds, and DSAR export', async () => {
  await withServer(async (baseUrl) => {
    // Owner A creates Institute A
    const createA = await fetch(`${baseUrl}/api/tenants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ name: 'Apex Coaching', city: 'Pune', segment: 'Coaching' }),
    });
    assert.equal(createA.status, 201);
    const { institute: instA } = (await createA.json()) as { institute: { id: string } };

    // Owner B creates Institute B
    const createB = await fetch(`${baseUrl}/api/tenants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-b' },
      body: JSON.stringify({ name: 'Bright School', city: 'Jaipur', segment: 'School' }),
    });
    assert.equal(createB.status, 201);
    const { institute: instB } = (await createB.json()) as { institute: { id: string } };

    // Cross-tenant access blocked (Owner B cannot read Institute A leads, accounts, DSAR, or audit logs)
    for (const path of ['leads', 'fee-accounts', 'audit-logs', 'dsar/export?phone=9876543210']) {
      const res = await fetch(`${baseUrl}/api/tenants/${instA.id}/${path}`, {
        headers: { Authorization: 'Bearer tok-owner-b' },
      });
      assert.equal(res.status, 403, `Expected 403 for cross-tenant ${path}`);
    }

    // Owner A invites Counsellor
    const inviteRes = await fetch(`${baseUrl}/api/tenants/${instA.id}/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ email: 'counsellor@inst-a.test', role: 'Admission Counsellor' }),
    });
    assert.equal(inviteRes.status, 201);
    const { inviteToken } = (await inviteRes.json()) as { inviteToken: string };

    // Wrong email cannot accept invite
    const wrongAccept = await fetch(`${baseUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-b' },
      body: JSON.stringify({ token: inviteToken }),
    });
    assert.equal(wrongAccept.status, 400);

    // Counsellor accepts invite
    const okAccept = await fetch(`${baseUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
      body: JSON.stringify({ token: inviteToken, displayName: 'Counsellor One' }),
    });
    assert.equal(okAccept.status, 200);

    // Counsellor can create lead in Institute A, cannot read Institute B, cannot approve fee concession in Institute A
    const leadRes = await fetch(`${baseUrl}/api/tenants/${instA.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
      body: JSON.stringify({
        studentName: 'Aarav',
        guardianName: 'Rajesh',
        phone: '9876543210',
        courseInterest: 'NEET 2027',
        feeValue: 60000,
      }),
    });
    assert.equal(leadRes.status, 201);

    const feeRes = await fetch(`${baseUrl}/api/tenants/${instA.id}/fee-accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        studentName: 'Aarav',
        guardianName: 'Rajesh',
        phone: '9876543210',
        classBatch: 'NEET',
        totalFee: 60000,
        paidAmount: 0,
        dueDate: '2026-12-15',
      }),
    });
    assert.equal(feeRes.status, 201);
    const { account } = (await feeRes.json()) as { account: { id: string } };

    const blockedConcession = await fetch(
      `${baseUrl}/api/tenants/${instA.id}/fee-accounts/${account.id}/concessions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
        body: JSON.stringify({ amount: 5000, reason: 'Scholarship' }),
      },
    );
    assert.equal(blockedConcession.status, 403);

    // Owner A exports DSAR package & checks audit logs
    const dsar = await fetch(`${baseUrl}/api/tenants/${instA.id}/dsar/export?phone=9876543210`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(dsar.status, 200);
    const dsarJson = (await dsar.json()) as { leads: unknown[]; feeAccounts: unknown[] };
    assert.equal(dsarJson.leads.length, 1);
    assert.equal(dsarJson.feeAccounts.length, 1);

    // Owner A revokes Counsellor -> immediate 403 on next request
    const revokeRes = await fetch(`${baseUrl}/api/tenants/${instA.id}/members/uid-counsellor-a/revoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await fetch(`${baseUrl}/api/tenants/${instA.id}/leads`, {
      headers: { Authorization: 'Bearer tok-counsellor-a' },
    });
    assert.equal(afterRevoke.status, 403);

    // Confirm Institute B still isolated
    const bLeads = await fetch(`${baseUrl}/api/tenants/${instB.id}/leads`, {
      headers: { Authorization: 'Bearer tok-owner-b' },
    });
    assert.equal(bLeads.status, 200);
    assert.equal(((await bLeads.json()) as { leads: unknown[] }).leads.length, 0);
  });
});

test('HTTP Razorpay webhook verifies HMAC-SHA256, reconciles ledger, and prevents replay double-crediting', async () => {
  const secret = 'rzp_test_webhook_secret_xyz';
  await withServer(
    async (baseUrl, store) => {
      const { institute } = store.createInstitute({
        ownerUserId: 'uid-owner-a',
        ownerEmail: 'owner-a@inst.test',
        ownerName: 'Owner A',
        name: 'Apex Academy',
        city: 'Pune',
        segment: 'Coaching',
      });
      const acc = store.addFeeAccount(
        {
          instituteId: institute.id,
          studentName: 'Student One',
          guardianName: 'Guardian One',
          phone: '9876543210',
          classBatch: 'Batch A',
          termLabel: 'Term 1',
          totalFee: 50000,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: 10000,
          dueDate: '2026-12-01',
          daysOverdue: 10,
          paymentMode: 'Razorpay Link',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: false,
          holdSensitive: false,
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: 'Hindi',
          cadenceStage: 'T+7',
          lastOutboundAt: null,
        },
        'uid-owner-a',
        'Institution Owner',
      );

      const rawBody = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_rzp_999',
              order_id: 'order_999',
              amount: 1500000, // ₹15,000 in paise
              currency: 'INR',
              status: 'captured',
              notes: { instituteId: institute.id, accountId: acc.id },
            },
          },
        },
      });
      const validSig = createHmac('sha256', secret).update(rawBody).digest('hex');

      // Invalid signature rejected
      const badRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': '0'.repeat(64),
          'x-razorpay-event-id': 'evt_999',
        },
        body: rawBody,
      });
      assert.equal(badRes.status, 401);

      // Valid signature credits ₹15,000 once
      const okRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': validSig,
          'x-razorpay-event-id': 'evt_999',
        },
        body: rawBody,
      });
      assert.equal(okRes.status, 202);
      const okJson = (await okRes.json()) as { reconciled: boolean; duplicate: boolean };
      assert.equal(okJson.reconciled, true);
      assert.equal(okJson.duplicate, false);

      // Replay of same eventId must be idempotent (no second ₹15,000 credit)
      const replayRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': validSig,
          'x-razorpay-event-id': 'evt_999',
        },
        body: rawBody,
      });
      assert.equal(replayRes.status, 202);
      const replayJson = (await replayRes.json()) as { duplicate: boolean };
      assert.equal(replayJson.duplicate, true);

      const updatedAccount = store.listFeeAccounts(institute.id).find((a) => a.id === acc.id)!;
      assert.equal(updatedAccount.paidAmount, 25000);
      assert.equal(updatedAccount.reconciliationStatus, 'Matched');
    },
    { enablePaymentWebhooks: true, razorpayWebhookSecret: secret },
  );
});

test('HTTP parent self-service endpoint restricts parents strictly to their linked student records', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'St. Xaviers',
      city: 'Jaipur',
      segment: 'School',
    });

    const childA = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Child A',
        guardianName: 'Parent A',
        phone: '9876500001',
        classBatch: 'Class 8-A',
        termLabel: 'Q1',
        totalFee: 30000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 10000,
        dueDate: '2026-12-15',
        daysOverdue: 0,
        paymentMode: 'UPI',
        reconciliationStatus: 'Pending',
        autoPayEnrolled: false,
        holdSensitive: false,
        holdReason: null,
        promiseStatus: 'None',
        promiseDate: null,
        promiseAmount: null,
        preferredLanguage: 'English',
        cadenceStage: 'T-7',
        lastOutboundAt: null,
      },
      'uid-owner-a',
      'Institution Owner',
    );
    const childB = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Other Child',
        guardianName: 'Other Parent',
        phone: '9876500002',
        classBatch: 'Class 8-B',
        termLabel: 'Q1',
        totalFee: 35000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 5000,
        dueDate: '2026-12-15',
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
        cadenceStage: 'T-7',
        lastOutboundAt: null,
      },
      'uid-owner-a',
      'Institution Owner',
    );

    const inviteRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        email: 'parent-a@home.test',
        role: 'Parent',
        linkedStudentIds: [childA.id],
      }),
    });
    assert.equal(inviteRes.status, 201);
    const { inviteToken } = (await inviteRes.json()) as { inviteToken: string };

    const acceptRes = await fetch(`${baseUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent-a' },
      body: JSON.stringify({ token: inviteToken, displayName: 'Parent A' }),
    });
    assert.equal(acceptRes.status, 200);

    // Allowed for own linked child
    const okRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/parent/summary?studentId=${childA.id}`, {
      headers: { Authorization: 'Bearer tok-parent-a' },
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { accounts: Array<{ id: string }> };
    assert.equal(okJson.accounts.length, 1);
    assert.equal(okJson.accounts[0].id, childA.id);

    // Denied for another student in the same institute
    const forbiddenChild = await fetch(
      `${baseUrl}/api/tenants/${institute.id}/parent/summary?studentId=${childB.id}`,
      { headers: { Authorization: 'Bearer tok-parent-a' } },
    );
    assert.equal(forbiddenChild.status, 403);

    // Denied for institute-wide leads
    const forbiddenLeads = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads`, {
      headers: { Authorization: 'Bearer tok-parent-a' },
    });
    assert.equal(forbiddenLeads.status, 403);

    // Parent raises payment dispute on linked childA -> automatically pauses reminders (holdSensitive=true)
    const disputeOk = await fetch(`${baseUrl}/api/tenants/${institute.id}/parent/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent-a' },
      body: JSON.stringify({
        studentAccountId: childA.id,
        type: 'dispute',
        message: 'Paid via NEFT yesterday, please verify UTR.',
      }),
    });
    assert.equal(disputeOk.status, 201);
    assert.equal(store.listFeeAccounts(institute.id, [childA.id])[0].holdSensitive, true);

    // Parent cannot raise dispute on unlinked childB
    const disputeBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/parent/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent-a' },
      body: JSON.stringify({
        studentAccountId: childB.id,
        type: 'dispute',
        message: 'Trying another student',
      }),
    });
    assert.equal(disputeBlocked.status, 403);
  });
});

test('HTTP full lifecycle: lead stage lock, hold release RBAC split, import rollback, tasks, and DSAR anonymization', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Apex Institute',
      city: 'Pune',
      segment: 'Coaching',
    });

    // Invite & accept Accountant
    const invAcc = await fetch(`${baseUrl}/api/tenants/${institute.id}/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ email: 'accountant@inst-a.test', role: 'Accountant' }),
    });
    const { inviteToken } = (await invAcc.json()) as { inviteToken: string };
    await fetch(`${baseUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ token: inviteToken, displayName: 'Accountant A' }),
    });

    // CSV bulk import leads (2 unique + 1 duplicate) and rollback
    const impRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/imports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        mode: 'leads',
        csvText:
          'student,guardian,phone,course,source,value\nAarav,Ramesh,9876543210,NEET,Meta Ads,60000\nDiya,Suresh,9876543211,JEE,Google Ads,65000\nDup,Ramesh,+91 9876543210,NEET,Meta Ads,60000',
      }),
    });
    assert.equal(impRes.status, 201);
    const { job } = (await impRes.json()) as { job: { id: string; importedCount: number; duplicateCount: number } };
    assert.equal(job.importedCount, 2);
    assert.equal(job.duplicateCount, 1);
    assert.equal(store.listLeads(institute.id).length, 2);

    // Accountant lacks tenant:manage so cannot rollback import (403)
    const accRollback = await fetch(`${baseUrl}/api/tenants/${institute.id}/imports/${job.id}/rollback`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-accountant-a' },
    });
    assert.equal(accRollback.status, 403);

    // Owner rolls back import
    const ownerRollback = await fetch(`${baseUrl}/api/tenants/${institute.id}/imports/${job.id}/rollback`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(ownerRollback.status, 200);
    assert.equal(store.listLeads(institute.id).length, 0);

    // Lead creation & stage machine
    const leadRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        studentName: 'Kabir',
        guardianName: 'Deepak',
        phone: '9876543210',
        courseInterest: 'NEET 2027',
        feeValue: 60000,
      }),
    });
    const { lead } = (await leadRes.json()) as { lead: { id: string } };

    // Lost without reason -> 400
    const badLost = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ nextStage: 'Lost', note: 'Dropped' }),
    });
    assert.equal(badLost.status, 400);

    // Contacted -> Admitted -> terminal lock
    const contacted = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ nextStage: 'Contacted', note: 'Spoke on phone' }),
    });
    assert.equal(contacted.status, 200);

    const admitted = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ nextStage: 'Admitted', note: 'Enrolled' }),
    });
    assert.equal(admitted.status, 200);

    const locked = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${lead.id}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ nextStage: 'New', note: 'Reopen' }),
    });
    assert.equal(locked.status, 400);

    // Fee account, hold enable/release RBAC split, reconciliation, and tasks
    const feeRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        studentName: 'Kabir',
        guardianName: 'Deepak',
        phone: '9876543210',
        classBatch: 'NEET 2027',
        totalFee: 60000,
        paidAmount: 20000,
        dueDate: '2026-11-20',
      }),
    });
    const { account } = (await feeRes.json()) as { account: { id: string } };

    // Accountant can enable Hold (200), cannot release Hold (403)
    const holdOn = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${account.id}/hold`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ holdSensitive: true, reason: 'Medical emergency' }),
    });
    assert.equal(holdOn.status, 200);

    const accHoldRelease = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${account.id}/hold`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ holdSensitive: false }),
    });
    assert.equal(accHoldRelease.status, 403);

    // Owner releases Hold (200) and Accountant reconciles status (200)
    const ownerRelease = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${account.id}/hold`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ holdSensitive: false }),
    });
    assert.equal(ownerRelease.status, 200);

    const recon = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${account.id}/reconciliation`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ status: 'Matched', note: 'Bank statement matched' }),
    });
    assert.equal(recon.status, 200);

    // Generate fee review task & complete with flagHold
    const genRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/tasks/generate-fee-reviews`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(genRes.status, 200);
    const { tasks } = (await genRes.json()) as { tasks: Array<{ id: string }> };
    assert.equal(tasks.length, 1);

    const compRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/tasks/${tasks[0].id}/complete`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        status: 'Escalated',
        outcome: 'Hardship escalated',
        notes: 'Family asked for hold',
        flagHold: true,
      }),
    });
    assert.equal(compRes.status, 200);
    assert.equal(store.listFeeAccounts(institute.id, [account.id])[0].holdSensitive, true);

    // DSAR anonymize: Accountant blocked (403), Owner succeeds and preserves financial account
    const accDsar = await fetch(`${baseUrl}/api/tenants/${institute.id}/dsar/anonymize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ phone: '9876543210' }),
    });
    assert.equal(accDsar.status, 403);

    const ownerDsar = await fetch(`${baseUrl}/api/tenants/${institute.id}/dsar/anonymize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ phone: '9876543210' }),
    });
    assert.equal(ownerDsar.status, 200);
    const dsarSummary = (await ownerDsar.json()) as {
      anonymizedLeads: number;
      preservedFinancialAccounts: number;
    };
    assert.equal(dsarSummary.anonymizedLeads, 1);
    assert.equal(dsarSummary.preservedFinancialAccounts, 1);
    assert.equal(store.listLeads(institute.id)[0].studentName, '[REDACTED]');
  });
});

test('HTTP role-scoped workspace hydration and note logging enforce least-privilege isolation', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Precision Academy',
      city: 'Delhi',
      segment: 'School',
    });

    const lead = store.addLead(
      {
        instituteId: institute.id,
        studentName: 'Kabir Lead',
        guardianName: 'Rajiv Lead',
        phone: '9811111111',
        courseInterest: 'Class 11',
        source: 'Meta Ads',
        campaign: 'Spring',
        stage: 'New',
        temperature: 'Hot',
        decisionMaker: 'Parent',
        assignedTo: 'Owner',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 75000,
        lostReason: null,
        preferredLanguage: 'Hindi',
        lastNote: 'Enquired online.',
      },
      'uid-owner-a',
      'Institution Owner',
    );

    const accA = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Aarav Family A',
        guardianName: 'Neha Family A',
        phone: '9822222222',
        classBatch: 'Grade 8',
        termLabel: 'Q1',
        totalFee: 40000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 0,
        dueDate: '2026-12-01',
        daysOverdue: 10,
        paymentMode: 'UPI',
        reconciliationStatus: 'Pending',
        autoPayEnrolled: false,
        holdSensitive: false,
        holdReason: null,
        promiseStatus: 'None',
        promiseDate: null,
        promiseAmount: null,
        preferredLanguage: 'English',
        cadenceStage: 'T+1',
        lastOutboundAt: null,
      },
      'uid-owner-a',
      'Institution Owner',
    );

    const accB = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Diya Family B',
        guardianName: 'Suresh Family B',
        phone: '9833333333',
        classBatch: 'Grade 9',
        termLabel: 'Q1',
        totalFee: 50000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 0,
        dueDate: '2026-12-01',
        daysOverdue: 10,
        paymentMode: 'UPI',
        reconciliationStatus: 'Pending',
        autoPayEnrolled: false,
        holdSensitive: false,
        holdReason: null,
        promiseStatus: 'None',
        promiseDate: null,
        promiseAmount: null,
        preferredLanguage: 'Hindi',
        cadenceStage: 'T+1',
        lastOutboundAt: null,
      },
      'uid-owner-a',
      'Institution Owner',
    );

    store.recordPayment({
      instituteId: institute.id,
      accountId: accA.id,
      amount: 10000,
      mode: 'UPI',
      reference: 'UTR_A_001',
      source: 'manual',
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.recordPayment({
      instituteId: institute.id,
      accountId: accB.id,
      amount: 15000,
      mode: 'UPI',
      reference: 'UTR_B_001',
      source: 'manual',
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.generateFeeReviewTasks({
      instituteId: institute.id,
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });

    // Invite Admission Counsellor, Accountant, and Parent linked strictly to accA
    const cInv = store.createInvitation({
      instituteId: institute.id,
      email: 'counsellor@inst-a.test',
      role: 'Admission Counsellor',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: cInv.rawToken,
      userId: 'uid-counsellor-a',
      userEmail: 'counsellor@inst-a.test',
      displayName: 'Counsellor',
    });

    const aInv = store.createInvitation({
      instituteId: institute.id,
      email: 'accountant@inst-a.test',
      role: 'Accountant',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: aInv.rawToken,
      userId: 'uid-accountant-a',
      userEmail: 'accountant@inst-a.test',
      displayName: 'Accountant',
    });

    const pInv = store.createInvitation({
      instituteId: institute.id,
      email: 'parent-a@home.test',
      role: 'Parent',
      linkedStudentIds: [accA.id],
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: pInv.rawToken,
      userId: 'uid-parent-a',
      userEmail: 'parent-a@home.test',
      displayName: 'Parent A',
    });

    // Cross-tenant outsider rejected
    const outsiderRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-owner-b' },
    });
    assert.equal(outsiderRes.status, 403);

    // Owner sees full workspace
    const ownerWsRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(ownerWsRes.status, 200);
    const ownerWs = (await ownerWsRes.json()) as {
      leads: unknown[];
      feeAccounts: unknown[];
      payments: unknown[];
      tasks: Array<{ desk: string }>;
    };
    assert.equal(ownerWs.leads.length, 1);
    assert.equal(ownerWs.feeAccounts.length, 2);
    assert.equal(ownerWs.payments.length, 2);
    assert.ok(ownerWs.tasks.some((t) => t.desk === 'admissions'));
    assert.ok(ownerWs.tasks.some((t) => t.desk === 'fees'));

    // Counsellor sees leads & admissions tasks ONLY (no fees or payments)
    const counsellorWsRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-counsellor-a' },
    });
    assert.equal(counsellorWsRes.status, 200);
    const counsellorWs = (await counsellorWsRes.json()) as {
      leads: unknown[];
      feeAccounts: unknown[];
      payments: unknown[];
      tasks: Array<{ desk: string }>;
    };
    assert.equal(counsellorWs.leads.length, 1);
    assert.equal(counsellorWs.feeAccounts.length, 0);
    assert.equal(counsellorWs.payments.length, 0);
    assert.ok(counsellorWs.tasks.every((t) => t.desk === 'admissions'));

    // Parent A sees ONLY accA and UTR_A_001 (no accB, no leads, no tasks, no branches)
    const parentWsRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-parent-a' },
    });
    assert.equal(parentWsRes.status, 200);
    const parentWs = (await parentWsRes.json()) as {
      leads: unknown[];
      feeAccounts: Array<{ id: string }>;
      payments: Array<{ reference: string }>;
      tasks: unknown[];
      branches: unknown[];
    };
    assert.equal(parentWs.leads.length, 0);
    assert.equal(parentWs.tasks.length, 0);
    assert.equal(parentWs.branches.length, 0);
    assert.deepEqual(
      parentWs.feeAccounts.map((a) => a.id),
      [accA.id],
    );
    assert.deepEqual(
      parentWs.payments.map((p) => p.reference),
      ['UTR_A_001'],
    );

    // Notes endpoint: Counsellor logs lead note (201), blocked from fee note (403)
    const leadNote = await fetch(`${baseUrl}/api/tenants/${institute.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
      body: JSON.stringify({
        entityId: lead.id,
        entityType: 'lead',
        channel: 'Call',
        outcome: 'Callback scheduled',
        summary: 'Parent asked to call at 5 PM.',
      }),
    });
    assert.equal(leadNote.status, 201);

    const feeNoteBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
      body: JSON.stringify({
        entityId: accA.id,
        entityType: 'fee',
        channel: 'Audit',
        outcome: 'Test',
        summary: 'Should be rejected.',
      }),
    });
    assert.equal(feeNoteBlocked.status, 403);
  });
});

test('HTTP refunds, bulk lead assignment, workflows, support tickets, demo intake, and MFA Super Admin', async () => {
  await withServer(
    async (baseUrl, store) => {
      const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Horizon Institute',
      city: 'Bengaluru',
      segment: 'Coaching',
    });

    const l1 = store.addLead(
      {
        instituteId: institute.id,
        studentName: 'Student 1',
        guardianName: 'Parent 1',
        phone: '9800000001',
        courseInterest: 'JEE',
        source: 'Meta Ads',
        campaign: 'A',
        stage: 'New',
        temperature: 'Hot',
        decisionMaker: 'Parent',
        assignedTo: 'Owner',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 60000,
        lostReason: null,
        preferredLanguage: 'English',
        lastNote: '',
      },
      'uid-owner-a',
      'Institution Owner',
    );

    const acc = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Riya',
        guardianName: 'Sonal',
        phone: '9800000002',
        classBatch: 'JEE 2027',
        termLabel: 'Q1',
        totalFee: 50000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 0,
        dueDate: '2026-12-01',
        daysOverdue: 10,
        paymentMode: 'UPI',
        reconciliationStatus: 'Pending',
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
      'uid-owner-a',
      'Institution Owner',
    );

    store.recordPayment({
      instituteId: institute.id,
      accountId: acc.id,
      amount: 20000,
      mode: 'UPI',
      reference: 'UTR_REF_TEST1',
      source: 'manual',
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });

    const accInvite = store.createInvitation({
      instituteId: institute.id,
      email: 'accountant@inst-a.test',
      role: 'Accountant',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: accInvite.rawToken,
      userId: 'uid-accountant-a',
      userEmail: 'accountant@inst-a.test',
      displayName: 'Accountant',
    });

    // Verify tenant Owner cannot self-escalate or invite EduYield Super Administrator
    assert.throws(() => {
      store.createInvitation({
        instituteId: institute.id,
        email: 'super@eduyield.in',
        role: 'EduYield Super Administrator',
        invitedBy: 'uid-owner-a',
        actorRole: 'Institution Owner',
      });
    }, /cannot be invited/i);

    // Bulk assign leads
    const bulkRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/bulk-assign`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ leadIds: [l1.id], assigneeName: 'Anita Desk' }),
    });
    assert.equal(bulkRes.status, 200);
    assert.equal(store.listLeads(institute.id)[0].assignedTo, 'Anita Desk');

    // Refund RBAC split: Accountant blocked (403), Owner succeeds (201) and reduces paidAmount
    const accRefundBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${acc.id}/refunds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ amount: 5000, reason: 'Drop', reference: 'REF-1' }),
    });
    assert.equal(accRefundBlocked.status, 403);

    const ownerRefundOk = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${acc.id}/refunds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ amount: 5000, reason: 'Batch change', reference: 'REF-1', approvedBy: 'Owner A' }),
    });
    assert.equal(ownerRefundOk.status, 201);
    const refundBody = (await ownerRefundOk.json()) as { account: { paidAmount: number } };
    assert.equal(refundBody.account.paidAmount, 15000);

    // Duplicate refund reference rejected (400)
    const dupRefund = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${acc.id}/refunds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ amount: 1000, reason: 'Again', reference: 'REF-1' }),
    });
    assert.equal(dupRefund.status, 400);

    // Parent request creation & Staff resolution
    const pReq = store.createParentRequest({
      instituteId: institute.id,
      studentAccountId: acc.id,
      type: 'payment_plan',
      message: 'Pay remaining in 2 parts.',
      actorUserId: 'uid-parent-a',
    });
    const resolveReqRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/parent/requests/${pReq.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ resolutionNote: '2-part instalment approved for 15th Jan.' }),
    });
    assert.equal(resolveReqRes.status, 200);
    assert.equal(((await resolveReqRes.json()) as { request: { status: string } }).request.status, 'resolved');

    // Workflow evaluate, execution history & Pause/Resume toggle
    const wf1 = await fetch(`${baseUrl}/api/tenants/${institute.id}/workflows/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ templates: [] }),
    });
    assert.equal(wf1.status, 200);

    const execList = await fetch(`${baseUrl}/api/tenants/${institute.id}/workflows/executions`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(execList.status, 200);
    const execJson = (await execList.json()) as { executions: unknown[] };
    assert.ok(Array.isArray(execJson.executions));

    const pauseRule = await fetch(`${baseUrl}/api/tenants/${institute.id}/workflow-rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        id: `wf-${institute.id}-fee-due`,
        name: 'Overdue Fee Gentle Reminder',
        trigger: 'fee.overdue',
        channel: 'WhatsApp',
        actionType: 'draft_notification',
        enabled: false,
      }),
    });
    assert.equal(pauseRule.status, 201);
    assert.equal(((await pauseRule.json()) as { rule: { enabled: boolean } }).rule.enabled, false);

    // Support ticket & Subscription routes
    const tktRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/support-tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        category: 'onboarding',
        priority: 'High',
        subject: 'CSV mapping assistance',
        description: 'Need help verifying student fee balance upload.',
      }),
    });
    assert.equal(tktRes.status, 201);

    const subRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/subscription`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(subRes.status, 200);
    assert.equal(((await subRes.json()) as { subscription: { status: string } }).subscription.status, 'pilot');

    // Public demo request: honeypot blocked (400), real institutional request accepted (201)
    const botDemo = await fetch(`${baseUrl}/api/public/demo-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contactName: 'Bot',
        institutionName: 'Spam School',
        city: 'Delhi',
        contactChannel: 'bot@spam.test',
        websiteUrl: 'http://spam.example',
      }),
    });
    assert.equal(botDemo.status, 400);

    const okDemo = await fetch(`${baseUrl}/api/public/demo-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contactName: 'Dr. Nair',
        roleTitle: 'Director',
        institutionName: 'Sahyadri Public School',
        city: 'Pune',
        segment: 'School',
        contactChannel: 'director@sahyadri.edu.in',
      }),
    });
    assert.equal(okDemo.status, 201);

    // Super Admin routes require MFA + Super Administrator role
    const adminNoRole = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(adminNoRole.status, 403);

    const adminNoMfa = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: 'Bearer tok-super-no-mfa' },
    });
    assert.equal(adminNoMfa.status, 403);

    const adminOk = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: 'Bearer tok-super-mfa' },
    });
    assert.equal(adminOk.status, 200);
    const adminBody = (await adminOk.json()) as {
      summary: { totalInstitutes: number; openSupportTickets: number; demoRequestsCount: number };
    };
    assert.equal(adminBody.summary.totalInstitutes, 1);
    assert.equal(adminBody.summary.openSupportTickets, 1);
    assert.equal(adminBody.summary.demoRequestsCount, 1);
  },
  { superAdminUserIds: ['uid-super'] },
  );
});

test('HTTP guardian DPDP preferences, persisted installments, archive export, and error envelopes', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Banyan Tree School',
      city: 'Jaipur',
      segment: 'School',
    });

    const accA = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Rohan',
        guardianName: 'Priya',
        phone: '9844444444',
        classBatch: 'Grade 7',
        termLabel: 'Annual',
        totalFee: 30000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 10000,
        dueDate: '2026-12-15',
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
      'uid-owner-a',
      'Institution Owner',
    );

    const accB = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Other Family',
        guardianName: 'Other Parent',
        phone: '9855555555',
        classBatch: 'Grade 7',
        termLabel: 'Annual',
        totalFee: 30000,
        concessionAmount: 0,
        concessionReason: null,
        concessionApprover: null,
        paidAmount: 0,
        dueDate: '2026-12-15',
        daysOverdue: 0,
        paymentMode: 'UPI',
        reconciliationStatus: 'Pending',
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
      'uid-owner-a',
      'Institution Owner',
    );

    const pInv = store.createInvitation({
      instituteId: institute.id,
      email: 'parent-a@home.test',
      role: 'Parent',
      linkedStudentIds: [accA.id],
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: pInv.rawToken,
      userId: 'uid-parent-a',
      userEmail: 'parent-a@home.test',
      displayName: 'Priya',
    });

    const aInv = store.createInvitation({
      instituteId: institute.id,
      email: 'accountant@inst-a.test',
      role: 'Accountant',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: aInv.rawToken,
      userId: 'uid-accountant-a',
      userEmail: 'accountant@inst-a.test',
      displayName: 'Accountant',
    });

    // Save 3-part installment schedule as Owner (201)
    const instRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${accA.id}/installments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ count: 3, startDate: '2026-12-15', intervalDays: 30 }),
    });
    assert.equal(instRes.status, 201);
    const instBody = (await instRes.json()) as {
      items: Array<{ installmentNumber: number; status: string; amountDue: number }>;
    };
    assert.equal(instBody.items.length, 3);
    assert.equal(instBody.items[0].status, 'Paid');

    // Parent A updates own communication preferences (withdraws SMS & Voice -> sets optOutChannels)
    const prefRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/parent/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent-a' },
      body: JSON.stringify({
        studentAccountId: accA.id,
        whatsappOptIn: true,
        smsOptIn: false,
        voiceOptIn: false,
      }),
    });
    assert.equal(prefRes.status, 200);
    const prefJson = (await prefRes.json()) as {
      preferences: { whatsappOptIn: boolean; optOutChannels: string[] };
    };
    assert.equal(prefJson.preferences.whatsappOptIn, true);
    assert.deepEqual(prefJson.preferences.optOutChannels, ['SMS', 'Call']);

    // Parent A blocked (403) from reading or modifying Student B preferences
    const prefOtherBlocked = await fetch(
      `${baseUrl}/api/tenants/${institute.id}/parent/preferences?studentId=${accB.id}`,
      { headers: { Authorization: 'Bearer tok-parent-a' } },
    );
    assert.equal(prefOtherBlocked.status, 403);

    // Parent summary includes persisted preferences & installment plan
    const summaryRes = await fetch(
      `${baseUrl}/api/tenants/${institute.id}/parent/summary?studentId=${accA.id}`,
      { headers: { Authorization: 'Bearer tok-parent-a' } },
    );
    assert.equal(summaryRes.status, 200);
    const summaryJson = (await summaryRes.json()) as {
      installments: { items: Array<{ amountDue: number }> } | null;
      preferences: { optOutChannels: string[] } | null;
    };
    assert.equal(summaryJson.installments?.items.length, 3);
    assert.deepEqual(summaryJson.preferences?.optOutChannels, ['SMS', 'Call']);

    // Full portable archive export: Accountant blocked (403), Owner succeeds (200) without exposing token hashes
    const archiveBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/export-archive`, {
      headers: { Authorization: 'Bearer tok-accountant-a' },
    });
    assert.equal(archiveBlocked.status, 403);

    const archiveOk = await fetch(`${baseUrl}/api/tenants/${institute.id}/export-archive`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(archiveOk.status, 200);
    const archiveBody = (await archiveOk.json()) as {
      feeAccounts: unknown[];
      installmentPlans: unknown[];
      consents: unknown[];
      members: Array<Record<string, unknown>>;
    };
    assert.equal(archiveBody.feeAccounts.length, 2);
    assert.equal(archiveBody.installmentPlans.length, 1);
    assert.equal(archiveBody.consents.length, 1);
    assert.equal(archiveBody.members[0].tokenHash, undefined);

    // Unknown /api route -> 404 JSON; malformed JSON -> 400 JSON
    const notFound = await fetch(`${baseUrl}/api/non-existent-endpoint`);
    assert.equal(notFound.status, 404);
    assert.equal(((await notFound.json()) as { error: string }).error, 'API route not found');

    const badJson = await fetch(`${baseUrl}/api/public/demo-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(badJson.status, 400);
    assert.equal(((await badJson.json()) as { error: string }).error, 'Invalid request body');
  });
});

test('HTTP payment intent state machine, course catalog, and DPDP retention sweep enforce fail-closed bounds', async () => {
  const secret = 'rzp_intent_secret_abc';
  await withServer(
    async (baseUrl, store) => {
      const { institute } = store.createInstitute({
        ownerUserId: 'uid-owner-a',
        ownerEmail: 'owner-a@inst.test',
        ownerName: 'Owner A',
        name: 'Kaveri Academy',
        city: 'Mysuru',
        segment: 'Coaching',
      });

      const acc = store.addFeeAccount(
        {
          instituteId: institute.id,
          studentName: 'Tanvi',
          guardianName: 'Arun',
          phone: '9866666666',
          classBatch: 'JEE',
          termLabel: 'Q1',
          totalFee: 40000,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: 0,
          dueDate: '2026-12-20',
          daysOverdue: 0,
          paymentMode: 'Razorpay Link',
          reconciliationStatus: 'Pending',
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
        'uid-owner-a',
        'Institution Owner',
      );

      // Invite Accountant for negative RBAC tests
      const inv = store.createInvitation({
        instituteId: institute.id,
        email: 'accountant@inst-a.test',
        role: 'Accountant',
        invitedBy: 'uid-owner-a',
        actorRole: 'Institution Owner',
      });
      store.acceptInvitation({
        rawToken: inv.rawToken,
        userId: 'uid-accountant-a',
        userEmail: 'accountant@inst-a.test',
        displayName: 'Accountant',
      });

      // Course catalog: Accountant blocked (403), Owner succeeds (201)
      const crsBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/courses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
        body: JSON.stringify({ name: 'NEET Repeaters', batchCode: 'NR1', annualFeeInr: 75000 }),
      });
      assert.equal(crsBlocked.status, 403);

      const crsOk = await fetch(`${baseUrl}/api/tenants/${institute.id}/courses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ name: 'NEET Repeaters', batchCode: 'NR1', annualFeeInr: 75000 }),
      });
      assert.equal(crsOk.status, 201);

      // Create two PaymentIntents -> both start 'initiated', never 'verified'
      const p1Res = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${acc.id}/payment-intents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ amount: 10000 }),
      });
      assert.equal(p1Res.status, 201);
      const { intent: intentFail } = (await p1Res.json()) as { intent: { id: string; status: string } };
      assert.equal(intentFail.status, 'initiated');

      const p2Res = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${acc.id}/payment-intents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ amount: 10000 }),
      });
      assert.equal(p2Res.status, 201);
      const { intent: intentPass } = (await p2Res.json()) as { intent: { id: string; status: string } };

      // Failed webhook transitions intentFail -> 'failed' without crediting balance
      const failBody = JSON.stringify({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_fail_1',
              amount: 1000000,
              currency: 'INR',
              status: 'failed',
              notes: { instituteId: institute.id, accountId: acc.id, intentId: intentFail.id },
            },
          },
        },
      });
      const failSig = createHmac('sha256', secret).update(failBody).digest('hex');
      const failWebhook = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': failSig,
          'x-razorpay-event-id': 'evt_fail_1',
        },
        body: failBody,
      });
      assert.equal(failWebhook.status, 202);
      assert.equal(((await failWebhook.json()) as { intentStatus: string }).intentStatus, 'failed');
      assert.equal(store.listFeeAccounts(institute.id)[0].paidAmount, 0);

      // Captured webhook transitions intentPass -> 'reconciled' & credits ₹10,000
      const okBody = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_ok_1',
              amount: 1000000,
              currency: 'INR',
              status: 'captured',
              notes: { instituteId: institute.id, accountId: acc.id, intentId: intentPass.id },
            },
          },
        },
      });
      const okSig = createHmac('sha256', secret).update(okBody).digest('hex');
      const okWebhook = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': okSig,
          'x-razorpay-event-id': 'evt_ok_1',
        },
        body: okBody,
      });
      assert.equal(okWebhook.status, 202);
      assert.equal(((await okWebhook.json()) as { intentStatus: string }).intentStatus, 'reconciled');
      assert.equal(store.listFeeAccounts(institute.id)[0].paidAmount, 10000);

      // Retention sweep: backdate Lost lead by 200 days directly via store test helper; verify dryRun & execution preserve fees
      const oldLead = store.addLead(
        {
          instituteId: institute.id,
          studentName: 'Old Unconverted',
          guardianName: 'Old Parent',
          phone: '9877777777',
          courseInterest: 'JEE',
          source: 'Meta Ads',
          campaign: 'Old',
          stage: 'Lost',
          temperature: 'Cold',
          decisionMaker: 'Parent',
          assignedTo: 'Owner',
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: 40000,
          lostReason: 'Fee issue',
          preferredLanguage: 'Hindi',
          lastNote: 'Lost earlier',
        },
        'uid-owner-a',
        'Institution Owner',
      );
      (oldLead as { createdAt: string }).createdAt = '2025-01-01T00:00:00Z';

      const sweepDry = await fetch(`${baseUrl}/api/tenants/${institute.id}/privacy/retention-sweep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ olderThanDays: 180, dryRun: true }),
      });
      assert.equal(sweepDry.status, 200);
      assert.equal(((await sweepDry.json()) as { eligibleLeadsCount: number }).eligibleLeadsCount, 1);

      const sweepExecBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/privacy/retention-sweep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
        body: JSON.stringify({ olderThanDays: 180, dryRun: false }),
      });
      assert.equal(sweepExecBlocked.status, 403);

      const sweepExecOk = await fetch(`${baseUrl}/api/tenants/${institute.id}/privacy/retention-sweep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ olderThanDays: 180, dryRun: false }),
      });
      assert.equal(sweepExecOk.status, 200);
      const execJson = (await sweepExecOk.json()) as {
        eligibleLeadsCount: number;
        preservedFinancialAccounts: number;
      };
      assert.equal(execJson.eligibleLeadsCount, 1);
      assert.equal(execJson.preservedFinancialAccounts, 1);
      assert.equal(store.listLeads(institute.id)[0].studentName, '[REDACTED]');

      // Batch CSV import & rollback flow
      const csvBatch = [
        'student,guardian,phone,course,source,value',
        'Kriti Nair,Suresh Nair,9811100099,NEET,Referral,55000',
        'Rohan Dup,Parent,9811100099,NEET,Meta Ads,55000',
      ].join('\n');
      const impRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/imports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ mode: 'leads', csvText: csvBatch, avgAdmissionValue: 55000 }),
      });
      assert.equal(impRes.status, 201);
      const impJson = (await impRes.json()) as { job: { id: string; importedCount: number; duplicateCount: number } };
      assert.equal(impJson.job.importedCount, 1);
      assert.equal(impJson.job.duplicateCount, 1);

      const rbRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/imports/${impJson.job.id}/rollback`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-owner-a' },
      });
      assert.equal(rbRes.status, 200);
      assert.equal(((await rbRes.json()) as { job: { status: string } }).job.status, 'rolled_back');
    },
    { enablePaymentWebhooks: true, razorpayWebhookSecret: secret },
  );
});

test('HTTP academic sessions, bounded pagination, and MFA suspension preserve data portability', async () => {
  await withServer(
    async (baseUrl, store) => {
      const { institute } = store.createInstitute({
        ownerUserId: 'uid-owner-a',
        ownerEmail: 'owner-a@inst.test',
        ownerName: 'Owner A',
        name: 'Horizon Coaching',
        city: 'Delhi',
        segment: 'Coaching',
      });

      // Add 3 leads to verify pagination limit/offset
      for (const idx of [1, 2, 3]) {
        store.addLead(
          {
            instituteId: institute.id,
            studentName: `Student ${idx}`,
            guardianName: `Guardian ${idx}`,
            phone: `980001000${idx}`,
            courseInterest: 'JEE',
            source: 'Meta Ads',
            campaign: 'C1',
            stage: 'New',
            temperature: 'Hot',
            decisionMaker: 'Parent',
            assignedTo: 'Owner',
            firstContactedAt: null,
            responseMinutes: null,
            demoSlot: null,
            feeValue: 50000,
            lostReason: null,
            preferredLanguage: 'Hindi',
            lastNote: 'Test',
          },
          'uid-owner-a',
          'Institution Owner',
        );
      }

      const pagedLeads = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads?limit=2&offset=1`, {
        headers: { Authorization: 'Bearer tok-owner-a' },
      });
      assert.equal(pagedLeads.status, 200);
      const pagedJson = (await pagedLeads.json()) as {
        leads: unknown[];
        total: number;
        limit: number;
        offset: number;
      };
      assert.equal(pagedJson.leads.length, 2);
      assert.equal(pagedJson.total, 3);
      assert.equal(pagedJson.limit, 2);
      assert.equal(pagedJson.offset, 1);

      // Academic session creation marks new session active
      const sessRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({
          label: '2027-28',
          startDate: '2027-04-01',
          endDate: '2028-03-31',
          setActive: true,
        }),
      });
      assert.equal(sessRes.status, 201);
      const sessList = await fetch(`${baseUrl}/api/tenants/${institute.id}/sessions`, {
        headers: { Authorization: 'Bearer tok-owner-a' },
      });
      const sessJson = (await sessList.json()) as {
        sessions: Array<{ label: string; active: boolean }>;
      };
      assert.equal(sessJson.sessions.find((s) => s.label === '2027-28')?.active, true);

      // Non-MFA or Owner cannot suspend institute
      const nonMfaSuspend = await fetch(`${baseUrl}/api/admin/institutes/${institute.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-super-no-mfa' },
        body: JSON.stringify({ status: 'suspended', reason: 'Unpaid test' }),
      });
      assert.equal(nonMfaSuspend.status, 403);

      // MFA Super Admin suspends institute -> writes blocked (403), reads/exports remain accessible (200)
      const suspendOk = await fetch(`${baseUrl}/api/admin/institutes/${institute.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-super-mfa' },
        body: JSON.stringify({ status: 'suspended', reason: 'Offboarding freeze' }),
      });
      assert.equal(suspendOk.status, 200);

      const blockedLeadCreate = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({
          studentName: 'Blocked',
          guardianName: 'Parent',
          phone: '9800099999',
          courseInterest: 'NEET',
          feeValue: 40000,
        }),
      });
      assert.equal(blockedLeadCreate.status, 403);

      const archiveAllowed = await fetch(`${baseUrl}/api/tenants/${institute.id}/export-archive`, {
        headers: { Authorization: 'Bearer tok-owner-a' },
      });
      assert.equal(archiveAllowed.status, 200);

      // Reactivate restores writes
      const reactivateOk = await fetch(`${baseUrl}/api/admin/institutes/${institute.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-super-mfa' },
        body: JSON.stringify({ status: 'active', reason: 'Clearance verified' }),
      });
      assert.equal(reactivateOk.status, 200);

      // Schedule manual callback task after reactivation (201)
      const manualTask = await fetch(`${baseUrl}/api/tenants/${institute.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({
          desk: 'admissions',
          studentName: 'Student 1',
          contactName: 'Guardian 1',
          phone: '9800010001',
          title: 'Evening Demo Callback',
          channel: 'Call',
          priority: 'Urgent',
        }),
      });
      assert.equal(manualTask.status, 201);
      const taskBody = (await manualTask.json()) as { task: { title: string; status: string } };
      assert.equal(taskBody.task.title, 'Evening Demo Callback');
      assert.equal(taskBody.task.status, 'Pending');
    },
    { superAdminUserIds: ['uid-super'] },
  );
});

test('HTTP member role reassignment enforces privilege bounds and invite accept enforces rate limiting', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Apex Coaching',
      city: 'Pune',
      segment: 'Coaching',
    });

    const inv = store.createInvitation({
      instituteId: institute.id,
      email: 'counsellor@inst-a.test',
      role: 'Admission Counsellor',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: inv.rawToken,
      userId: 'uid-counsellor-a',
      userEmail: 'counsellor@inst-a.test',
      displayName: 'Counsellor A',
    });

    // Owner cannot escalate staff to EduYield Super Administrator
    const escalRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/members/uid-counsellor-a`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ role: 'EduYield Super Administrator' }),
    });
    assert.equal(escalRes.status, 400);

    // Owner updates Counsellor -> Branch Manager
    const promoteRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/members/uid-counsellor-a`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ role: 'Branch Manager', branchIds: ['br-kothrud'] }),
    });
    assert.equal(promoteRes.status, 200);
    const promoted = (await promoteRes.json()) as { membership: { role: string; branchIds: string[] } };
    assert.equal(promoted.membership.role, 'Branch Manager');
    assert.deepEqual(promoted.membership.branchIds, ['br-kothrud']);

    // Invitation accept endpoint enforces rate limit (10 req / window -> 11th returns 429 + Retry-After)
    for (let i = 0; i < 10; i++) {
      const attempt = await fetch(`${baseUrl}/api/invites/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-b' },
        body: JSON.stringify({ token: `invalid-token-${i}` }),
      });
      assert.equal(attempt.status, 400);
    }
    const throttled = await fetch(`${baseUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-b' },
      body: JSON.stringify({ token: 'invalid-token-11' }),
    });
    assert.equal(throttled.status, 429);
    assert.ok(Number(throttled.headers.get('retry-after')) >= 1);
  });
});

test('HTTP multi-branch isolation enforces branch boundaries and concurrent payment guard prevents double-credit', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'MultiBranch Institute',
      city: 'Pune',
      segment: 'Coaching',
    });

    const brKothrud = store.addBranch({
      instituteId: institute.id,
      name: 'Kothrud',
      city: 'Pune',
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    const brBaner = store.addBranch({
      instituteId: institute.id,
      name: 'Baner',
      city: 'Pune',
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });

    const inv = store.createInvitation({
      instituteId: institute.id,
      email: 'counsellor@inst-a.test',
      role: 'Branch Manager',
      branchIds: [brKothrud.id],
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: inv.rawToken,
      userId: 'uid-counsellor-a',
      userEmail: 'counsellor@inst-a.test',
      displayName: 'Kothrud Manager',
    });

    store.addLead(
      {
        instituteId: institute.id,
        branchId: brKothrud.id,
        studentName: 'Kothrud Lead',
        guardianName: 'Parent K',
        phone: '9811111111',
        courseInterest: 'NEET',
        source: 'Meta Ads',
        campaign: 'K1',
        stage: 'New',
        temperature: 'Hot',
        decisionMaker: 'Parent',
        assignedTo: 'Kothrud Manager',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 50000,
        lostReason: null,
        preferredLanguage: 'Hindi',
        lastNote: 'Branch K',
      },
      'uid-owner-a',
      'Institution Owner',
    );
    store.addLead(
      {
        instituteId: institute.id,
        branchId: brBaner.id,
        studentName: 'Baner Lead',
        guardianName: 'Parent B',
        phone: '9822222222',
        courseInterest: 'JEE',
        source: 'Google Ads',
        campaign: 'B1',
        stage: 'New',
        temperature: 'Warm',
        decisionMaker: 'Parent',
        assignedTo: 'Owner',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 60000,
        lostReason: null,
        preferredLanguage: 'English',
        lastNote: 'Branch B',
      },
      'uid-owner-a',
      'Institution Owner',
    );

    const accKothrud = store.addFeeAccount(
      {
        instituteId: institute.id,
        branchId: brKothrud.id,
        studentName: 'Kothrud Student',
        guardianName: 'Parent K',
        phone: '9811111111',
        classBatch: 'NEET',
        termLabel: 'Term 1',
        totalFee: 40000,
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
      'uid-owner-a',
      'Institution Owner',
    );
    store.addFeeAccount(
      {
        instituteId: institute.id,
        branchId: brBaner.id,
        studentName: 'Baner Student',
        guardianName: 'Parent B',
        phone: '9822222222',
        classBatch: 'JEE',
        termLabel: 'Term 1',
        totalFee: 50000,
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
        preferredLanguage: 'English',
        cadenceStage: 'Manual review',
        lastOutboundAt: null,
      },
      'uid-owner-a',
      'Institution Owner',
    );

    // Kothrud manager blocked from querying Baner leads (403) or creating a lead in Baner (403)
    const banerBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads?branchId=${brBaner.id}`, {
      headers: { Authorization: 'Bearer tok-counsellor-a' },
    });
    assert.equal(banerBlocked.status, 403);

    const createBanerBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
      body: JSON.stringify({
        branchId: brBaner.id,
        studentName: 'Sneaky',
        guardianName: 'Parent',
        phone: '9833333333',
        courseInterest: 'JEE',
        feeValue: 40000,
      }),
    });
    assert.equal(createBanerBlocked.status, 403);

    // Kothrud manager workspace & leads endpoints only return Kothrud branch records
    const wsKothrud = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-counsellor-a' },
    });
    assert.equal(wsKothrud.status, 200);
    const wsBody = (await wsKothrud.json()) as {
      leads: Array<{ studentName: string }>;
      feeAccounts: Array<{ studentName: string }>;
    };
    assert.deepEqual(wsBody.leads.map((l) => l.studentName), ['Kothrud Lead']);
    assert.deepEqual(wsBody.feeAccounts.map((f) => f.studentName), ['Kothrud Student']);

    // Concurrent manual payment submissions with same reference allow only 1 credit
    const [pA, pB] = await Promise.all([
      fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${accKothrud.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ amount: 12000, mode: 'UPI', reference: 'UTR_RACE_1' }),
      }),
      fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${accKothrud.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
        body: JSON.stringify({ amount: 12000, mode: 'UPI', reference: 'UTR_RACE_1' }),
      }),
    ]);
    const statuses = [pA.status, pB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 400]);
    assert.equal(store.listFeeAccounts(institute.id).find((a) => a.id === accKothrud.id)?.paidAmount, 12000);
    assert.equal(store.listReceipts(institute.id).length, 1);
  });
});

test('HTTP shift handover isolates internal operator notes from student timelines and Parent views', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Shift Desk Academy',
      city: 'Pune',
      segment: 'Coaching',
    });

    const lead = store.addLead(
      {
        instituteId: institute.id,
        studentName: 'Ananya Verma',
        guardianName: 'Rajesh Verma',
        phone: '9822011223',
        courseInterest: 'JEE 2027',
        source: 'Meta Ads',
        campaign: 'Winter',
        stage: 'New',
        temperature: 'Hot',
        decisionMaker: 'Parent',
        assignedTo: 'Counsellor',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 65000,
        lostReason: null,
        preferredLanguage: 'Hindi',
        lastNote: 'Requested evening call',
      },
      'uid-owner-a',
      'Institution Owner',
    );

    const acc = store.addFeeAccount(
      {
        instituteId: institute.id,
        studentName: 'Ananya Verma',
        guardianName: 'Rajesh Verma',
        phone: '9822011223',
        classBatch: 'JEE 2027',
        termLabel: 'Q1',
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
      'uid-owner-a',
      'Institution Owner',
    );

    const invC = store.createInvitation({
      instituteId: institute.id,
      email: 'counsellor@inst-a.test',
      role: 'Admission Counsellor',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: invC.rawToken,
      userId: 'uid-counsellor-a',
      userEmail: 'counsellor@inst-a.test',
      displayName: 'Counsellor A',
    });

    const invAcc = store.createInvitation({
      instituteId: institute.id,
      email: 'accountant@inst-a.test',
      role: 'Accountant',
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: invAcc.rawToken,
      userId: 'uid-accountant-a',
      userEmail: 'accountant@inst-a.test',
      displayName: 'Accountant A',
    });

    const invP = store.createInvitation({
      instituteId: institute.id,
      email: 'parent-a@home.test',
      role: 'Parent',
      linkedStudentIds: [acc.id],
      invitedBy: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });
    store.acceptInvitation({
      rawToken: invP.rawToken,
      userId: 'uid-parent-a',
      userEmail: 'parent-a@home.test',
      displayName: 'Rajesh Verma',
    });

    // Counsellor (has tasks:work) logs shift handover
    const handRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/handovers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-counsellor-a' },
      body: JSON.stringify({ summary: '[Shift Handover] Call 2 evening JEE leads back at 6:30 PM.' }),
    });
    assert.equal(handRes.status, 201);
    const handJson = (await handRes.json()) as {
      handover: { entityId: string; outcome: string; summary: string };
    };
    assert.equal(handJson.handover.entityId, 'shift-handover');
    assert.equal(handJson.handover.outcome, 'Shift Handover');

    // Accountant (lacks tasks:work) & Parent are blocked (403)
    const accBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/handovers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-accountant-a' },
      body: JSON.stringify({ summary: 'Unauthorized handover' }),
    });
    assert.equal(accBlocked.status, 403);

    const parentBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/handovers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent-a' },
      body: JSON.stringify({ summary: 'Unauthorized parent handover' }),
    });
    assert.equal(parentBlocked.status, 403);

    // Operator workspace receives handover note; lead timeline and parent workspace stay isolated
    const wsC = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-counsellor-a' },
    });
    const wsCJson = (await wsC.json()) as {
      interactions: Array<{ entityId: string; outcome: string }>;
    };
    const handoversForStaff = wsCJson.interactions.filter((i) => i.entityId === 'shift-handover');
    assert.equal(handoversForStaff.length, 1);
    assert.equal(wsCJson.interactions.some((i) => i.entityId === lead.id && i.outcome === 'Shift Handover'), false);

    const wsP = await fetch(`${baseUrl}/api/tenants/${institute.id}/workspace`, {
      headers: { Authorization: 'Bearer tok-parent-a' },
    });
    const wsPJson = (await wsP.json()) as {
      interactions: Array<{ entityId: string; outcome: string }>;
    };
    assert.equal(wsPJson.interactions.some((i) => i.entityId === 'shift-handover' || i.outcome === 'Shift Handover'), false);
  });
});

test('HTTP manual lead dedupe returns 409 DUPLICATE_LEAD across formats, isolates tenants, and audits override', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute: instA } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Alpha Institute',
      city: 'Pune',
      segment: 'Coaching',
    });
    const { institute: instB } = store.createInstitute({
      ownerUserId: 'uid-owner-b',
      ownerEmail: 'owner-b@inst.test',
      ownerName: 'Owner B',
      name: 'Beta Institute',
      city: 'Jaipur',
      segment: 'Coaching',
    });
    const branch2 = store.addBranch({
      instituteId: instA.id,
      name: 'Wakad Branch',
      city: 'Pune',
      actorUserId: 'uid-owner-a',
      actorRole: 'Institution Owner',
    });

    const first = await fetch(`${baseUrl}/api/tenants/${instA.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        studentName: 'Kabir Mehta',
        guardianName: 'Rajiv Mehta',
        phone: '+91 98123-45678',
        courseInterest: 'JEE Main',
        feeValue: 60000,
      }),
    });
    assert.equal(first.status, 201);
    const { lead: existingLead } = (await first.json()) as { lead: { id: string; phone: string } };
    assert.equal(existingLead.phone, '+91 9812345678');

    // Different branch & format (098...) inside SAME institute triggers 409 DUPLICATE_LEAD
    const blockedDup = await fetch(`${baseUrl}/api/tenants/${instA.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        branchId: branch2.id,
        studentName: 'Kabir Twin',
        guardianName: 'Rajiv Mehta',
        phone: '09812345678',
        courseInterest: 'NEET Target',
        feeValue: 65000,
      }),
    });
    assert.equal(blockedDup.status, 409);
    const dupBody = (await blockedDup.json()) as { code: string; existingLeadId: string };
    assert.equal(dupBody.code, 'DUPLICATE_LEAD');
    assert.equal(dupBody.existingLeadId, existingLead.id);

    // Same phone in OTHER institute creates cleanly without conflict
    const otherInst = await fetch(`${baseUrl}/api/tenants/${instB.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-b' },
      body: JSON.stringify({
        studentName: 'Kabir Jaipur',
        guardianName: 'Rajiv Mehta',
        phone: '9812345678',
        courseInterest: 'Foundation',
        feeValue: 40000,
      }),
    });
    assert.equal(otherInst.status, 201);

    // Audited duplicate override in Inst A succeeds and surfaces in read-only duplicates report
    const overrideRes = await fetch(`${baseUrl}/api/tenants/${instA.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        branchId: branch2.id,
        studentName: 'Riya Mehta',
        guardianName: 'Rajiv Mehta',
        phone: '9812345678',
        courseInterest: 'NEET Target',
        feeValue: 65000,
        allowDuplicate: true,
        duplicateReason: 'Younger sibling enquiry at Wakad branch',
      }),
    });
    assert.equal(overrideRes.status, 201);

    const reportRes = await fetch(`${baseUrl}/api/tenants/${instA.id}/leads/duplicates`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(reportRes.status, 200);
    const reportJson = (await reportRes.json()) as {
      duplicateGroups: Array<{ phoneKey: string; count: number }>;
    };
    assert.equal(reportJson.duplicateGroups.length, 1);
    assert.equal(reportJson.duplicateGroups[0].phoneKey, '9812345678');
    assert.equal(reportJson.duplicateGroups[0].count, 2);

    const audits = store.listAuditLogs(instA.id);
    assert.ok(audits.some((a) => a.action === 'lead.duplicate_override'));
  });
});

test('HTTP cross-instance PostgresRateLimitStore enforces shared limits, trust proxy IP separation, and fail-closed outages', async () => {
  assert.equal(parseTrustProxySetting(undefined), false);
  assert.equal(parseTrustProxySetting('0'), false);
  assert.equal(parseTrustProxySetting('1'), 1);
  assert.throws(() => parseTrustProxySetting('true'), /Invalid TRUST_PROXY/);
  assert.equal(parseTrustProxySetting('loopback'), 'loopback');

  let currentNowMs = 1_700_000_000_000;
  const counters = new Map<string, { window_start_ms: number; hit_count: number; expires_at_ms: number }>();
  const sharedPgExecutor: SqlQueryExecutor = {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      assert.match(sql, /INSERT INTO rate_limit_counters/i);
      assert.match(sql, /ON CONFLICT \(bucket_key\) DO UPDATE/i);
      const [bucketKey, nowMs, windowMs] = params as [string, number, number];
      const existing = counters.get(bucketKey);
      let next: { window_start_ms: number; hit_count: number; expires_at_ms: number };
      if (!existing || existing.window_start_ms + windowMs <= nowMs) {
        next = { window_start_ms: nowMs, hit_count: 1, expires_at_ms: nowMs + windowMs };
      } else {
        next = {
          window_start_ms: existing.window_start_ms,
          hit_count: existing.hit_count + 1,
          expires_at_ms: existing.expires_at_ms,
        };
      }
      counters.set(bucketKey, next);
      return {
        rows: [{ window_start_ms: next.window_start_ms, hit_count: next.hit_count }] as T[],
      };
    },
  };

  const sharedRateStore = new PostgresRateLimitStore(sharedPgExecutor, { nowFn: () => currentNowMs });
  const verifyToken = async (tok: string) => {
    const actor = TOKENS[tok];
    if (!actor) throw Object.assign(new Error('Invalid token'), { statusCode: 401 });
    return actor;
  };

  const appA = createApp({ store: new TenantDataStore(), verifyToken, rateLimitStore: sharedRateStore, trustProxy: 1 });
  const appB = createApp({ store: new TenantDataStore(), verifyToken, rateLimitStore: sharedRateStore, trustProxy: 1 });
  const srvA = await new Promise<ReturnType<typeof appA.listen>>((r) => {
    const s = appA.listen(0, '127.0.0.1', () => r(s));
  });
  const srvB = await new Promise<ReturnType<typeof appB.listen>>((r) => {
    const s = appB.listen(0, '127.0.0.1', () => r(s));
  });
  const urlA = `http://127.0.0.1:${(srvA.address() as AddressInfo).port}`;
  const urlB = `http://127.0.0.1:${(srvB.address() as AddressInfo).port}`;

  try {
    // 9 hits on Instance A + 1 hit on Instance B share limit=10 on /api/invites/accept
    for (let i = 0; i < 9; i += 1) {
      const res = await fetch(`${urlA}/api/invites/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
        body: JSON.stringify({ token: 'bad' }),
      });
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('x-ratelimit-remaining'), String(10 - (i + 1)));
    }

    const tenthOnB = await fetch(`${urlB}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
      body: JSON.stringify({ token: 'bad' }),
    });
    assert.equal(tenthOnB.status, 401);
    assert.equal(tenthOnB.headers.get('x-ratelimit-remaining'), '0');

    // 11th hit blocked with 429 regardless of instance A or B
    const eleventhOnA = await fetch(`${urlA}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
      body: JSON.stringify({ token: 'bad' }),
    });
    assert.equal(eleventhOnA.status, 429);
    assert.ok(Number(eleventhOnA.headers.get('retry-after')) >= 1);

    const twelfthOnB = await fetch(`${urlB}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
      body: JSON.stringify({ token: 'bad' }),
    });
    assert.equal(twelfthOnB.status, 429);

    // Separate forwarded client IP under trustProxy=1 gets its own counter
    const distinctIp = await fetch(`${urlB}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.88' },
      body: JSON.stringify({ token: 'bad' }),
    });
    assert.equal(distinctIp.status, 401);
    assert.equal(distinctIp.headers.get('x-ratelimit-remaining'), '9');

    // Window expiry resets counter cleanly in Postgres SQL logic
    currentNowMs += 900_001;
    const afterWindowReset = await fetch(`${urlA}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
      body: JSON.stringify({ token: 'bad' }),
    });
    assert.equal(afterWindowReset.status, 401);
    assert.equal(afterWindowReset.headers.get('x-ratelimit-remaining'), '9');
  } finally {
    await new Promise<void>((r) => srvA.close(() => r()));
    await new Promise<void>((r) => srvB.close(() => r()));
  }

  // Outage behavior: auth-adjacent routes fail closed (503); general tenant write fails open
  const brokenStore: RateLimitStore = {
    async hit() {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
    },
  };
  const outageStore = new TenantDataStore();
  const { institute } = outageStore.createInstitute({
    ownerUserId: 'uid-owner-a',
    ownerEmail: 'owner-a@inst.test',
    ownerName: 'Owner A',
    name: 'Outage Resilience Academy',
    city: 'Pune',
    segment: 'Coaching',
  });
  const appOutage = createApp({ store: outageStore, verifyToken, rateLimitStore: brokenStore });
  const srvOutage = await new Promise<ReturnType<typeof appOutage.listen>>((r) => {
    const s = appOutage.listen(0, '127.0.0.1', () => r(s));
  });
  const outageUrl = `http://127.0.0.1:${(srvOutage.address() as AddressInfo).port}`;
  try {
    const demoFailClosed = await fetch(`${outageUrl}/api/public/demo-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contactName: 'Ramesh',
        institutionName: 'Pune Academy',
        city: 'Pune',
        contactChannel: '9876543210',
      }),
    });
    assert.equal(demoFailClosed.status, 503);

    const inviteFailClosed = await fetch(`${outageUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'abc' }),
    });
    assert.equal(inviteFailClosed.status, 503);

    const tenantFailOpen = await fetch(`${outageUrl}/api/tenants/${institute.id}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({
        studentName: 'Outage Allowed Lead',
        guardianName: 'Parent',
        phone: '9898989898',
        courseInterest: 'JEE',
        feeValue: 50000,
      }),
    });
    assert.equal(tenantFailOpen.status, 201);
  } finally {
    await new Promise<void>((r) => srvOutage.close(() => r()));
  }
});

test('HTTP production CSP includes reCAPTCHA origins only when App Check is enabled', async () => {
  const defaultProdApp = createApp({ store: new TenantDataStore(), isProduction: true, appCheckEnabled: false });
  const srv1 = await new Promise<ReturnType<typeof defaultProdApp.listen>>((r) => {
    const s = defaultProdApp.listen(0, '127.0.0.1', () => r(s));
  });
  try {
    const res1 = await fetch(`http://127.0.0.1:${(srv1.address() as AddressInfo).port}/api/health`);
    const csp1 = res1.headers.get('content-security-policy') || '';
    assert.ok(!csp1.includes('www.google.com/recaptcha/'));
  } finally {
    await new Promise<void>((r) => srv1.close(() => r()));
  }

  const appCheckProdApp = createApp({ store: new TenantDataStore(), isProduction: true, appCheckEnabled: true });
  const srv2 = await new Promise<ReturnType<typeof appCheckProdApp.listen>>((r) => {
    const s = appCheckProdApp.listen(0, '127.0.0.1', () => r(s));
  });
  try {
    const res2 = await fetch(`http://127.0.0.1:${(srv2.address() as AddressInfo).port}/api/health`);
    const csp2 = res2.headers.get('content-security-policy') || '';
    assert.match(csp2, /script-src[^;]*https:\/\/www\.google\.com\/recaptcha\//);
    assert.match(csp2, /frame-src[^;]*https:\/\/www\.google\.com\/recaptcha\//);
  } finally {
    await new Promise<void>((r) => srv2.close(() => r()));
  }
});

test('HTTP /api/tenants/:id/onboarding persists checklist with optimistic version CAS (409) and RBAC bounds', async () => {
  await withServer(async (baseUrl, store) => {
    const { institute: instA } = store.createInstitute({
      ownerUserId: 'uid-owner-a',
      ownerEmail: 'owner-a@inst.test',
      ownerName: 'Owner A',
      name: 'Checklist School A',
      city: 'Pune',
      segment: 'School',
    });
    const { institute: instB } = store.createInstitute({
      ownerUserId: 'uid-owner-b',
      ownerEmail: 'owner-b@inst.test',
      ownerName: 'Owner B',
      name: 'Checklist School B',
      city: 'Jaipur',
      segment: 'Coaching',
    });

    const initial = await fetch(`${baseUrl}/api/tenants/${instA.id}/onboarding`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    assert.equal(initial.status, 200);
    const initialJson = (await initial.json()) as {
      onboarding: { version: number; items: Record<string, boolean> };
    };
    assert.equal(initialJson.onboarding.version, 0);

    // Other tenant blocked (403)
    const crossTenant = await fetch(`${baseUrl}/api/tenants/${instB.id}/onboarding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ expectedVersion: 0, items: { '0': true } }),
    });
    assert.equal(crossTenant.status, 403);

    // Save v0 -> v1 succeeds
    const save1 = await fetch(`${baseUrl}/api/tenants/${instA.id}/onboarding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ expectedVersion: 0, items: { '0': true, '1': true } }),
    });
    assert.equal(save1.status, 200);
    const save1Json = (await save1.json()) as {
      onboarding: { version: number; items: Record<string, boolean> };
    };
    assert.equal(save1Json.onboarding.version, 1);
    assert.equal(save1Json.onboarding.items['1'], true);

    // Stale v0 write conflicts (409 ONBOARDING_VERSION_CONFLICT) without clobbering v1
    const staleWrite = await fetch(`${baseUrl}/api/tenants/${instA.id}/onboarding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
      body: JSON.stringify({ expectedVersion: 0, items: { '0': false } }),
    });
    assert.equal(staleWrite.status, 409);
    const conflictBody = (await staleWrite.json()) as { code: string; currentVersion: number };
    assert.equal(conflictBody.code, 'ONBOARDING_VERSION_CONFLICT');
    assert.equal(conflictBody.currentVersion, 1);

    const reloaded = await fetch(`${baseUrl}/api/tenants/${instA.id}/onboarding`, {
      headers: { Authorization: 'Bearer tok-owner-a' },
    });
    const reloadedJson = (await reloaded.json()) as {
      onboarding: { version: number; items: Record<string, boolean> };
    };
    assert.equal(reloadedJson.onboarding.items['0'], true);
  });
});

test('HTTP F1 lead intake rejects invalid money/enums and F2/F3 webhooks handle ledger collision & unreconciled notes', async () => {
  const secret = 'whsec_f123_http_secret_123456';
  await withServer(
    async (baseUrl, store) => {
      const { institute } = store.createInstitute({
        ownerUserId: 'uid-owner-a',
        ownerEmail: 'owner-a@inst.test',
        ownerName: 'Owner A',
        name: 'Validation Academy',
        city: 'Pune',
        segment: 'Coaching',
      });

      // F1: reject bad fee values and unknown enums cleanly with HTTP 400
      for (const badBody of [
        { feeValue: 'abc' },
        { feeValue: -10 },
        { feeValue: 100.005 },
        { source: 'Billboard' },
        { temperature: 'Boiling' },
        { decisionMaker: 'Neighbor' },
        { preferredLanguage: 'Martian' },
      ]) {
        const res = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner-a' },
          body: JSON.stringify({
            studentName: 'Aarav',
            guardianName: 'Raj',
            phone: '9876543001',
            courseInterest: 'JEE',
            ...badBody,
          }),
        });
        assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(badBody)}`);
      }
      assert.equal(store.listLeads(institute.id).length, 0);

      // F2 HTTP: manual entry of gateway paymentId followed by webhook with new event id returns 202 duplicate=true
      const acc = store.addFeeAccount(
        {
          instituteId: institute.id,
          studentName: 'Diya',
          guardianName: 'Neha',
          phone: '9876543002',
          classBatch: 'Batch 1',
          termLabel: 'Term 1',
          totalFee: 40000,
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
        'uid-owner-a',
        'Institution Owner',
      );
      store.recordPayment({
        instituteId: institute.id,
        accountId: acc.id,
        amount: 10000,
        mode: 'UPI',
        reference: 'pay_manual_http_9',
        source: 'manual',
        actorUserId: 'uid-owner-a',
        actorRole: 'Institution Owner',
      });

      const dupPayload = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_manual_http_9',
              amount: 1000000,
              currency: 'INR',
              status: 'captured',
              notes: { instituteId: institute.id, accountId: acc.id },
            },
          },
        },
      });
      const dupSig = createHmac('sha256', secret).update(dupPayload).digest('hex');
      const dupWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': dupSig,
          'x-razorpay-event-id': 'evt_f2_http',
        },
        body: dupPayload,
      });
      assert.equal(dupWh.status, 202);
      const dupJson = (await dupWh.json()) as { accepted: boolean; duplicate: boolean; reconciled: boolean };
      assert.equal(dupJson.accepted, true);
      assert.equal(dupJson.duplicate, true);
      assert.equal(store.listFeeAccounts(institute.id)[0].paidAmount, 10000);

      // F3 HTTP: captured webhook with missing tenant notes returns explicit reconciliationReason
      const unrecPayload = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_orphan_1',
              amount: 500000,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      });
      const unrecSig = createHmac('sha256', secret).update(unrecPayload).digest('hex');
      const unrecWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': unrecSig,
          'x-razorpay-event-id': 'evt_f3_http',
        },
        body: unrecPayload,
      });
      assert.equal(unrecWh.status, 202);
      const unrecJson = (await unrecWh.json()) as {
        accepted: boolean;
        reconciled: boolean;
        reconciliationReason: string | null;
      };
      assert.equal(unrecJson.accepted, true);
      assert.equal(unrecJson.reconciled, false);
      assert.equal(unrecJson.reconciliationReason, 'missing_or_unknown_tenant_notes');
    },
    { enablePaymentWebhooks: true, razorpayWebhookSecret: secret },
  );
});
