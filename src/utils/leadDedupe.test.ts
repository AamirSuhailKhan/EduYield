import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import { DuplicateLeadError, TenantDataStore } from './tenantEngine.ts';
import type { LeadRecord } from './revenueLogic.ts';

function setupInstitute(store: TenantDataStore, slug: string) {
  return store.createInstitute({
    ownerUserId: `uid-${slug}`,
    ownerEmail: `owner-${slug}@inst.test`,
    ownerName: 'Owner',
    name: `Institute ${slug}`,
    city: 'Delhi',
    segment: 'Coaching',
  }).institute;
}

function baseLead(instituteId: string, phone: string): Omit<LeadRecord, 'id' | 'createdAt'> {
  return {
    instituteId,
    studentName: 'Aarav',
    guardianName: 'Meera',
    phone,
    courseInterest: 'Class 10',
    source: 'Meta Ads',
    campaign: 'Direct',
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
    lastNote: '',
  };
}

test('normalized phone variants are detected as DuplicateLeadError in one institute', () => {
  const store = new TenantDataStore();
  const inst = setupInstitute(store, 'alpha');
  store.addLead(baseLead(inst.id, '+91 98765 43210'), 'uid-a', 'Counsellor');

  for (const variant of ['9876543210', '09876543210', '+91-98765-43210', '91 9876543210']) {
    assert.throws(
      () => store.addLead(baseLead(inst.id, variant), 'uid-b', 'Counsellor'),
      (err: unknown) => err instanceof DuplicateLeadError && err.code === 'DUPLICATE_LEAD',
      `variant ${variant} should trigger DuplicateLeadError`,
    );
  }
});

test('DuplicateLeadError exposes existingLeadId so UI can jump to the existing lead', () => {
  const store = new TenantDataStore();
  const inst = setupInstitute(store, 'beta');
  const first = store.addLead(baseLead(inst.id, '9876500011'), 'uid-a', 'Counsellor');
  try {
    store.addLead(baseLead(inst.id, '9876500011'), 'uid-a', 'Counsellor');
    assert.fail('expected DuplicateLeadError');
  } catch (err) {
    assert.ok(err instanceof DuplicateLeadError);
    assert.equal(err.existingLeadId, first.id);
    assert.equal(err.statusCode, 409);
  }
});

test('a duplicate in another institute never blocks creation', () => {
  const store = new TenantDataStore();
  const a = setupInstitute(store, 'gamma');
  const b = setupInstitute(store, 'delta');
  store.addLead(baseLead(a.id, '9876500022'), 'uid-a', 'Counsellor');
  assert.doesNotThrow(() => store.addLead(baseLead(b.id, '9876500022'), 'uid-b', 'Counsellor'));
});

test('invalid guardian phone is rejected before writing', () => {
  const store = new TenantDataStore();
  const inst = setupInstitute(store, 'epsilon');
  assert.throws(() => store.addLead(baseLead(inst.id, '12345'), 'uid-a', 'Counsellor'), /10-digit/);
  assert.equal(store.listLeads(inst.id).length, 0);
});

test('explicit duplicate override requires a reason and records lead.duplicate_override audit', () => {
  const store = new TenantDataStore();
  const inst = setupInstitute(store, 'zeta');
  const first = store.addLead(baseLead(inst.id, '9876500033'), 'uid-a', 'Counsellor');

  assert.throws(
    () => store.addLead(baseLead(inst.id, '9876500033'), 'uid-a', 'Counsellor', { allowDuplicate: true }),
    /reason/i,
  );

  const second = store.addLead(baseLead(inst.id, '9876500033'), 'uid-a', 'Counsellor', {
    allowDuplicate: true,
    duplicateReason: 'Sibling enquiry for a different course',
  });
  assert.notEqual(second.id, first.id);
  assert.equal(store.listLeads(inst.id).length, 2);

  const audit = store.listAuditLogs(inst.id).find((e) => e.action === 'lead.duplicate_override');
  assert.ok(audit, 'override should be audit-logged');
  assert.ok(audit.summary.includes(first.id));
});

test('HTTP manual duplicate returns 409 DUPLICATE_LEAD and audited override succeeds cleanly', async () => {
  const store = new TenantDataStore();
  const { institute } = store.createInstitute({
    ownerUserId: 'uid-owner-http',
    ownerEmail: 'owner@http.test',
    ownerName: 'Owner',
    name: 'Http Academy',
    city: 'Delhi',
    segment: 'Coaching',
  });
  const app = createApp({
    store,
    enableAi: false,
    enablePaymentWebhooks: false,
    verifyToken: async (token) => {
      if (token !== 'tok-owner') throw Object.assign(new Error('Invalid session.'), { statusCode: 401 });
      return { userId: 'uid-owner-http', email: 'owner@http.test', emailVerified: true };
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (body: Record<string, unknown>) =>
      fetch(`${base}/api/tenants/${institute.id}/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner' },
        body: JSON.stringify({
          studentName: 'Aarav',
          guardianName: 'Meera',
          phone: '+91 98111 22233',
          courseInterest: 'Class 10',
          source: 'Meta Ads',
          ...body,
        }),
      });

    const created = await post({});
    assert.equal(created.status, 201);
    const first = (await created.json()) as { lead: { id: string } };

    const dup = await post({ studentName: 'Aarav Twin' });
    assert.equal(dup.status, 409);
    const dupBody = (await dup.json()) as { code: string; existingLeadId: string };
    assert.equal(dupBody.code, 'DUPLICATE_LEAD');
    assert.equal(dupBody.existingLeadId, first.lead.id);

    const overrideNoReason = await post({ studentName: 'Aarav Twin', allowDuplicate: true });
    assert.equal(overrideNoReason.status, 400);

    const overrideOk = await post({
      studentName: 'Aarav Twin',
      allowDuplicate: true,
      duplicateReason: 'Second child, same parent',
    });
    assert.equal(overrideOk.status, 201);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
