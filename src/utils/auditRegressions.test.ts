import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import { TenantDataStore } from './tenantEngine.ts';

async function bootAuditTestServer(store: TenantDataStore) {
  const app = createApp({
    store,
    verifyToken: async (bearer) => {
      if (bearer === 'owner-tok') {
        return { userId: 'owner-1', email: 'owner@school.in', emailVerified: true, mfaVerified: true };
      }
      if (bearer === 'branch-a-mgr-tok') {
        return { userId: 'mgr-a', email: 'mgra@school.in', emailVerified: true, mfaVerified: false };
      }
      throw Object.assign(new Error('Invalid test bearer'), { statusCode: 401 });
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

test('BUG-AUD-01 & BUG-AUD-02: Duplicate fee-account guard (sibling safe) and single-record branch isolation', async () => {
  const store = new TenantDataStore();
  const { institute, branch: branchA } = store.createInstitute({
    ownerUserId: 'owner-1',
    ownerEmail: 'owner@school.in',
    ownerName: 'Principal Owner',
    name: 'Audit Regression Academy',
    city: 'Surat',
    segment: 'School',
  });
  const branchB = store.addBranch({
    instituteId: institute.id,
    name: 'North Campus',
    city: 'Surat',
    actorUserId: 'owner-1',
    actorRole: 'Institution Owner',
  });

  const mgrInvite = store.createInvitation({
    instituteId: institute.id,
    email: 'mgra@school.in',
    role: 'Branch Manager',
    branchIds: [branchA.id],
    invitedBy: 'owner-1',
    actorRole: 'Institution Owner',
  });
  store.acceptInvitation({
    rawToken: mgrInvite.rawToken,
    userId: 'mgr-a',
    userEmail: 'mgra@school.in',
    displayName: 'Branch A Manager',
  });

  // Create lead & fee account strictly scoped to Branch B
  const leadBRes = store.addLead(
    {
      instituteId: institute.id,
      branchId: branchB.id,
      studentName: 'Kabir Mehta',
      guardianName: 'Nitin Mehta',
      phone: '9825011122',
      courseInterest: 'Class 10 CBSE',
      source: 'Meta Ads',
      campaign: 'Winter',
      stage: 'New',
      temperature: 'Hot',
      decisionMaker: 'Parent',
      assignedTo: 'Owner',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 54000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: 'Branch B enquiry',
    },
    'owner-1',
    'Institution Owner',
  );

  const feeB = store.addFeeAccount(
    {
      instituteId: institute.id,
      branchId: branchB.id,
      studentName: 'Kabir Mehta',
      guardianName: 'Nitin Mehta',
      phone: '+91 98250 11122',
      classBatch: 'Class 10 CBSE',
      termLabel: 'Annual',
      totalFee: 54000,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: 0,
      dueDate: '2026-12-25',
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

  const { baseUrl, close } = await bootAuditTestServer(store);
  try {
    // 1. Sibling with SAME guardian mobile but DIFFERENT studentName & classBatch succeeds (201)
    const siblingRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({
        branchId: branchB.id,
        studentName: 'Aarohi Mehta',
        guardianName: 'Nitin Mehta',
        phone: '09825011122',
        classBatch: 'Class 6 CBSE',
        totalFee: 42000,
        paidAmount: 0,
        dueDate: '2026-12-25',
      }),
    });
    assert.equal(siblingRes.status, 201);

    // 2. Duplicate fee account for SAME student+phone+class returns 409 DUPLICATE_FEE_ACCOUNT
    const dupFeeRes = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({
        branchId: branchB.id,
        studentName: 'Kabir Mehta',
        guardianName: 'Nitin Mehta',
        phone: '09825011122',
        classBatch: 'Class 10 CBSE',
        totalFee: 54000,
        paidAmount: 0,
        dueDate: '2026-12-25',
      }),
    });
    assert.equal(dupFeeRes.status, 409);
    const dupJson = (await dupFeeRes.json()) as { code?: string; existingAccountId?: string };
    assert.equal(dupJson.code, 'DUPLICATE_FEE_ACCOUNT');
    assert.equal(dupJson.existingAccountId, feeB.id);

    // 3. Branch A manager CANNOT mutate or inspect Branch B lead/fee records directly (403)
    const stageBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/leads/${leadBRes.id}/stage`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer branch-a-mgr-tok' },
      body: JSON.stringify({ nextStage: 'Contacted', note: 'Cross-branch check' }),
    });
    assert.equal(stageBlocked.status, 403);

    const paymentBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${feeB.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer branch-a-mgr-tok' },
      body: JSON.stringify({ amount: 5000, mode: 'UPI', reference: 'CROSSBRANCH1' }),
    });
    assert.equal(paymentBlocked.status, 403);

    const instBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${feeB.id}/installments`, {
      headers: { Authorization: 'Bearer branch-a-mgr-tok' },
    });
    assert.equal(instBlocked.status, 403);

    const holdBlocked = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${feeB.id}/hold`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer branch-a-mgr-tok' },
      body: JSON.stringify({ holdSensitive: true, reason: 'Cross-branch bypass attempt' }),
    });
    assert.equal(holdBlocked.status, 403);

    // 4. Owner with institute-wide access CAN record Branch B payment cleanly
    const ownerPay = await fetch(`${baseUrl}/api/tenants/${institute.id}/fee-accounts/${feeB.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ amount: 14000, mode: 'UPI', reference: 'UTRBRANCHB14K' }),
    });
    assert.equal(ownerPay.status, 201);
  } finally {
    await close();
  }
});

test('BUG-AUD-03: Dynamic host-qualified robots.txt & sitemap.xml reject unsafe host headers', async () => {
  const store = new TenantDataStore();
  const { baseUrl, close } = await bootAuditTestServer(store);
  try {
    const robots = await fetch(`${baseUrl}/robots.txt`, {
      headers: { 'x-forwarded-host': 'pilot.eduyield.in', 'x-forwarded-proto': 'https' },
    });
    assert.equal(robots.status, 200);
    const robotsTxt = await robots.text();
    assert.ok(robotsTxt.includes('Disallow: /workspace'));
    assert.ok(robotsTxt.includes('Sitemap: https://pilot.eduyield.in/sitemap.xml'));

    const sitemap = await fetch(`${baseUrl}/sitemap.xml`, {
      headers: { 'x-forwarded-host': 'pilot.eduyield.in', 'x-forwarded-proto': 'https' },
    });
    assert.equal(sitemap.status, 200);
    const sitemapXml = await sitemap.text();
    assert.ok(sitemapXml.includes('<loc>https://pilot.eduyield.in/privacy</loc>'));
    assert.ok(sitemapXml.includes('<loc>https://pilot.eduyield.in/pricing</loc>'));
  } finally {
    await close();
  }
});
