import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateOutboundDispatch,
  extractTemplatePlaceholders,
  renderApprovedTemplate,
} from './commsEngine.ts';
import type { MessageTemplate } from './revenueLogic.ts';

const APPROVED_WA_TEMPLATE: MessageTemplate = {
  id: 'tpl-1',
  desk: 'fees',
  name: 'Gentle Fee Reminder',
  cadenceStep: 'T+1',
  channel: 'WhatsApp',
  language: 'English',
  tone: 'Respectful',
  approvalStatus: 'Approved',
  body: 'Namaste {{Guardian}}, gentle reminder for {{Student}} fee {{Amount}} due on {{DueDate}}.',
};

const VALID_CONSENT = {
  whatsappOptIn: true,
  smsOptIn: true,
  voiceOptIn: false,
  guardianVerifiedForMinor: true,
  optOutChannels: [] as Array<'WhatsApp' | 'SMS' | 'Call'>,
};

test('extractTemplatePlaceholders and renderApprovedTemplate render cleanly and block unapproved templates', () => {
  assert.deepEqual(extractTemplatePlaceholders(APPROVED_WA_TEMPLATE.body), [
    'Guardian',
    'Student',
    'Amount',
    'DueDate',
  ]);

  const ok = renderApprovedTemplate(APPROVED_WA_TEMPLATE, {
    Guardian: 'Sunita\nDevi\x07',
    Student: 'Rohan',
    Amount: '₹15,000',
    DueDate: '2026-12-20',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.missingVariables.length, 0);
  assert.equal(
    ok.renderedBody,
    'Namaste SunitaDevi, gentle reminder for Rohan fee ₹15,000 due on 2026-12-20.',
  );

  const pending = renderApprovedTemplate(
    { ...APPROVED_WA_TEMPLATE, approvalStatus: 'Pending Review' },
    { Guardian: 'A', Student: 'B', Amount: '100', DueDate: '2026-12-20' },
  );
  assert.equal(pending.ok, false);
  assert.match(pending.errors[0], /Pending Review/i);

  const missingVar = renderApprovedTemplate(APPROVED_WA_TEMPLATE, {
    Guardian: 'Sunita',
    Student: 'Rohan',
  });
  assert.equal(missingVar.ok, false);
  assert.deepEqual(missingVar.missingVariables, ['Amount', 'DueDate']);

  const unsafeTone = renderApprovedTemplate(
    { ...APPROVED_WA_TEMPLATE, body: 'Pay {{Amount}} or face public shaming notice.' },
    { Amount: '₹5,000' },
  );
  assert.equal(unsafeTone.ok, false);
});

test('evaluateOutboundDispatch enforces fail-closed policy, consent, quiet hours, holds, and unconfigured provider', () => {
  const unconfiguredButCompliant = evaluateOutboundDispatch({
    template: APPROVED_WA_TEMPLATE,
    channel: 'WhatsApp',
    variables: { Guardian: 'Meera', Student: 'Ananya', Amount: '₹12,000', DueDate: '2026-12-18' },
    holdSensitive: false,
    consent: VALID_CONSENT,
    localHour: 11,
    outboundCountTodayOnChannel: 0,
    providerConfigured: false,
  });
  assert.equal(unconfiguredButCompliant.policyPassed, true);
  assert.equal(unconfiguredButCompliant.allowed, false);
  assert.equal(unconfiguredButCompliant.dispatched, false);
  assert.ok(unconfiguredButCompliant.reasons.some((r) => /not configured/i.test(r)));

  const quietHoursHold = evaluateOutboundDispatch({
    template: APPROVED_WA_TEMPLATE,
    channel: 'WhatsApp',
    variables: { Guardian: 'Meera', Student: 'Ananya', Amount: '₹12,000', DueDate: '2026-12-18' },
    holdSensitive: true,
    consent: { ...VALID_CONSENT, guardianVerifiedForMinor: false, optOutChannels: ['WhatsApp'] },
    localHour: 22,
    outboundCountTodayOnChannel: 1,
    providerConfigured: true,
  });
  assert.equal(quietHoursHold.policyPassed, false);
  assert.equal(quietHoursHold.allowed, false);
  assert.equal(quietHoursHold.dispatched, false);
  assert.ok(quietHoursHold.reasons.length >= 5);

  const wrongChannel = evaluateOutboundDispatch({
    template: { ...APPROVED_WA_TEMPLATE, channel: 'SMS' },
    channel: 'WhatsApp',
    variables: { Guardian: 'Meera', Student: 'Ananya', Amount: '₹12,000', DueDate: '2026-12-18' },
    holdSensitive: false,
    consent: VALID_CONSENT,
    localHour: 14,
    outboundCountTodayOnChannel: 0,
    providerConfigured: true,
  });
  assert.equal(wrongChannel.policyPassed, false);
  assert.equal(wrongChannel.allowed, false);

  const voiceMissingOptIn = evaluateOutboundDispatch({
    template: { ...APPROVED_WA_TEMPLATE, channel: 'Call Script' },
    channel: 'Call',
    variables: { Guardian: 'Meera', Student: 'Ananya', Amount: '₹12,000', DueDate: '2026-12-18' },
    holdSensitive: false,
    consent: VALID_CONSENT,
    localHour: 14,
    outboundCountTodayOnChannel: 0,
    providerConfigured: true,
  });
  assert.equal(voiceMissingOptIn.policyPassed, false);
  assert.ok(voiceMissingOptIn.reasons.some((r) => /Voice|Call/i.test(r)));
});
