import test from 'node:test';
import assert from 'node:assert/strict';
import { TenantDataStore } from './tenantEngine.ts';
import type { NormalizedPaymentWebhookEvent } from './serverSecurity.ts';

function seed() {
  const store = new TenantDataStore();
  const { institute } = store.createInstitute({
    ownerUserId: 'uid-replay-owner',
    ownerEmail: 'owner-replay@inst.test',
    ownerName: 'Owner',
    name: 'Replay Academy',
    city: 'Pune',
    segment: 'Coaching',
  });
  const account = store.addFeeAccount(
    {
      instituteId: institute.id,
      studentName: 'Student',
      guardianName: 'Guardian',
      phone: '9876543210',
      classBatch: 'Batch A',
      termLabel: 'Term 1',
      totalFee: 50000,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: 0,
      dueDate: '2026-12-01',
      daysOverdue: 0,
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
    'uid-replay-owner',
    'Institution Owner',
  );
  return { store, instituteId: institute.id, accountId: account.id };
}

function paidOf(store: TenantDataStore, instituteId: string, accountId: string): number | undefined {
  return store.listFeeAccounts(instituteId).find((a) => a.id === accountId)?.paidAmount;
}

function capturedEvent(paymentId: string, eventId: string, amountPaise: number): NormalizedPaymentWebhookEvent {
  return {
    provider: 'razorpay',
    eventId,
    eventType: 'payment.captured',
    paymentId,
    orderId: null,
    amountPaise,
    currency: 'INR',
    status: 'captured',
    idempotencyKey: `razorpay:${eventId}`,
  };
}

test('webhook replay with the same event id is reported duplicate and never double-credits', () => {
  const { store, instituteId, accountId } = seed();
  const event = capturedEvent('pay_replay_1', 'evt_1', 1_000_000);
  const first = store.applyWebhookPayment({ event, instituteId, accountId });
  assert.equal(first.duplicate, false);
  const paidAfterFirst = paidOf(store, instituteId, accountId);

  const replay = store.applyWebhookPayment({ event, instituteId, accountId });
  assert.equal(replay.duplicate, true);
  assert.equal(paidOf(store, instituteId, accountId), paidAfterFirst);
});

test('captured webhook for a payment id already on the ledger is a duplicate, not an error', () => {
  const { store, instituteId, accountId } = seed();
  store.recordPayment({
    instituteId,
    accountId,
    amount: 10000,
    mode: 'UPI',
    reference: 'pay_manual_42',
    source: 'manual',
    actorUserId: 'uid-replay-owner',
    actorRole: 'Institution Owner',
  });
  const paidBefore = paidOf(store, instituteId, accountId);

  const result = store.applyWebhookPayment({
    event: capturedEvent('pay_manual_42', 'evt_99', 1_000_000),
    instituteId,
    accountId,
  });
  assert.equal(result.duplicate, true);
  assert.equal(paidOf(store, instituteId, accountId), paidBefore, 'ledger must not be credited twice');
});
