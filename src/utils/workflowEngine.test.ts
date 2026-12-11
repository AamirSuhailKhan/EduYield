import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultWorkflowRulesForInstitute, evaluateWorkflowRules } from './workflowEngine.ts';
import type { FeeAccountRecord, LeadRecord, MessageTemplate } from './revenueLogic.ts';

const SAMPLE_TPL: MessageTemplate = {
  id: 'tpl-fee-1',
  desk: 'fees',
  name: 'Fee Reminder',
  cadenceStep: 'T+1',
  channel: 'WhatsApp',
  language: 'English',
  tone: 'Respectful',
  approvalStatus: 'Approved',
  body: 'Namaste {{Guardian}}, balance {{Amount}} due on {{DueDate}} for {{Student}}.',
};

test('evaluateWorkflowRules detects breached lead SLAs, evaluates fee reminders fail-closed, and skips duplicate keys', () => {
  const now = new Date('2026-12-11T06:00:00Z'); // 11:30 IST
  const leadOld: LeadRecord = {
    id: 'lead-1',
    instituteId: 'inst-1',
    studentName: 'Kabir',
    guardianName: 'Rajesh',
    phone: '9811111111',
    courseInterest: 'NEET',
    source: 'Meta Ads',
    campaign: 'Spring',
    stage: 'New',
    temperature: 'Hot',
    decisionMaker: 'Parent',
    assignedTo: 'Owner',
    createdAt: '2026-12-11T05:30:00Z', // 30m ago
    firstContactedAt: null,
    responseMinutes: null,
    demoSlot: null,
    feeValue: 60000,
    lostReason: null,
    preferredLanguage: 'Hindi',
    lastNote: '',
  };

  const feeHeld: FeeAccountRecord = {
    id: 'fee-1',
    instituteId: 'inst-1',
    studentName: 'Ananya',
    guardianName: 'Meera',
    phone: '9822222222',
    classBatch: 'Batch 1',
    termLabel: 'Q1',
    totalFee: 50000,
    concessionAmount: 0,
    concessionReason: null,
    concessionApprover: null,
    paidAmount: 10000,
    dueDate: '2026-12-01',
    daysOverdue: 10,
    paymentMode: 'UPI',
    reconciliationStatus: 'Pending',
    autoPayEnrolled: false,
    holdSensitive: true,
    holdReason: 'Dispute under review',
    promiseStatus: 'None',
    promiseDate: null,
    promiseAmount: null,
    preferredLanguage: 'Hindi',
    cadenceStage: 'Hold',
    lastOutboundAt: null,
  };

  const rules = defaultWorkflowRulesForInstitute('inst-1');
  const firstRun = evaluateWorkflowRules({
    instituteId: 'inst-1',
    rules,
    leads: [leadOld],
    feeAccounts: [feeHeld],
    consentsByPhone: new Map(),
    templates: [SAMPLE_TPL],
    existingExecutionKeys: new Set(),
    dailyChannelCounts: new Map(),
    now,
    providerConfigured: false,
  });

  const slaItem = firstRun.find((r) => r.trigger === 'lead.sla_breached');
  assert.ok(slaItem);
  assert.equal(slaItem.status, 'dry_run');

  const disputeEsc = firstRun.find((r) => r.trigger === 'fee.dispute_opened');
  assert.ok(disputeEsc);
  assert.equal(disputeEsc.status, 'dry_run');

  const feeBlocked = firstRun.find((r) => r.trigger === 'fee.overdue');
  assert.ok(feeBlocked);
  assert.equal(feeBlocked.status, 'blocked');
  assert.ok(feeBlocked.reasons.some((msg) => /Hold/i.test(msg)));

  // Second run with recorded idempotency keys must mark duplicate_skipped
  const executedKeys = new Set(firstRun.map((r) => r.idempotencyKey));
  const secondRun = evaluateWorkflowRules({
    instituteId: 'inst-1',
    rules,
    leads: [leadOld],
    feeAccounts: [feeHeld],
    consentsByPhone: new Map(),
    templates: [SAMPLE_TPL],
    existingExecutionKeys: executedKeys,
    dailyChannelCounts: new Map(),
    now,
    providerConfigured: false,
  });
  assert.ok(secondRun.length > 0);
  assert.ok(secondRun.every((r) => r.status === 'duplicate_skipped'));
});

test('SQL migration 001_initial_schema.sql and firestore.indexes.json enforce paise/privacy/index invariants', () => {
  const sql = fs.readFileSync(path.resolve('docs/migrations/001_initial_schema.sql'), 'utf8');
  for (const requiredTable of [
    'tenants',
    'branches',
    'academic_sessions',
    'memberships',
    'leads',
    'fee_accounts',
    'payment_transactions',
    'ledger_entries',
    'refunds',
    'adjustments',
    'settlements',
    'disputes',
    'consent_records',
    'workflow_executions',
    'webhook_events',
    'support_tickets',
    'subscriptions',
    'audit_logs',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${requiredTable}\\b`, 'i'));
  }
  const ddlOnly = sql.replace(/^--.*$/gm, '');
  assert.match(ddlOnly, /amount_paise\s+BIGINT/i);
  assert.doesNotMatch(ddlOnly, /\b(FLOAT|DOUBLE PRECISION|REAL)\b/i);
  assert.doesNotMatch(ddlOnly, /\b(aadhaar|biometric)\b/i);

  const indexes = JSON.parse(fs.readFileSync(path.resolve('firestore.indexes.json'), 'utf8')) as {
    indexes: Array<{ collectionGroup: string; fields: unknown[] }>;
  };
  assert.ok(Array.isArray(indexes.indexes));
  assert.equal(indexes.indexes.length, 4);
  for (const idx of indexes.indexes) {
    assert.ok(idx.fields.length >= 3);
  }
});
