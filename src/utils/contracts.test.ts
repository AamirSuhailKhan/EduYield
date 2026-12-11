import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeProratedAmountPaiseDesignOnly,
  DisabledDurableJobQueue,
  DisabledMessagingAdapter,
  DisabledPaymentGatewayAdapter,
  DisabledReceiptPdfRenderer,
  DisabledTelephonyWebhookVerifier,
  isSupportImpersonationGrantActive,
  requiresManagerStageApproval,
} from '../integrations/contracts.ts';

test('Phase 3 P1 integration stubs fail closed when feature flags are disabled', async () => {
  const gateway = new DisabledPaymentGatewayAdapter('razorpay');
  await assert.rejects(() => gateway.createHostedPaymentLink(), /ENABLE_PAYMENT_WEBHOOKS=false/);
  assert.equal(gateway.verifyWebhookSignature(Buffer.from('{}'), 'deadbeef'), false);

  const messenger = new DisabledMessagingAdapter();
  await assert.rejects(
    () =>
      messenger.dispatchApprovedTemplate({
        instituteId: 'inst-1',
        recipientPhone: '9876543210',
        approvedTemplateId: 'tpl-1',
        evaluationInput: {
          template: {
            id: 't1',
            desk: 'fees',
            name: 'Reminder',
            cadenceStep: 'T-7',
            channel: 'WhatsApp',
            language: 'English',
            tone: 'Polite',
            approvalStatus: 'Approved',
            body: 'Hello {student}',
          },
          channel: 'WhatsApp',
          variables: { student: 'Aarav' },
          holdSensitive: false,
          outboundCountTodayOnChannel: 0,
          localHour: 11,
        },
      }),
    /ENABLE_MESSAGING_ADAPTER=false/,
  );

  const telephony = new DisabledTelephonyWebhookVerifier();
  assert.throws(
    () =>
      telephony.verifyAndNormalize({
        rawBody: Buffer.from('{}'),
        phoneRaw: '9876543210',
        callSid: 'call-1',
        disposition: 'missed',
      }),
    /ENABLE_TELEPHONY_WEBHOOKS=false/,
  );

  const queue = new DisabledDurableJobQueue();
  await assert.rejects(() => queue.enqueue(), /ENABLE_PG_BOSS_QUEUE=false/);

  const pdfRenderer = new DisabledReceiptPdfRenderer();
  await assert.rejects(() => pdfRenderer.renderOfficialReceiptPdf(), /ENABLE_PDF_RECEIPTS=false/);

  assert.throws(
    () => computeProratedAmountPaiseDesignOnly({ monthlyRetainerPaise: 3000000, daysUsed: 15, daysInPeriod: 30 }),
    /CA validates GST/,
  );

  assert.equal(requiresManagerStageApproval('Fee Discussion', 'Contacted'), true);
  assert.equal(requiresManagerStageApproval('Visit Scheduled', 'Application Started'), false);

  assert.equal(
    isSupportImpersonationGrantActive({
      grantId: 'g1',
      instituteId: 'inst-1',
      supportTicketId: 't-1',
      approvedByOwnerUserId: 'uid-owner',
      grantedToSuperAdminUid: 'uid-super',
      scope: 'read_only_diagnostics',
      expiresAtIso: new Date(Date.now() + 600000).toISOString(),
    }),
    false,
  );
});
