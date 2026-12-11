import test from 'node:test';
import assert from 'node:assert/strict';
import { allocatePaidToInstallments, buildInstallmentSchedule } from './installmentEngine.ts';
import { buildMonthlyImpactReport, formatMonthlyImpactReportMarkdown } from './impactEngine.ts';
import { normalizeIndianPhoneKey, resolveUnifiedLifecycle } from './lifecycleEngine.ts';
import type { FeeAccountRecord, Institute, LeadRecord, TimelineInteraction } from './revenueLogic.ts';

test('installmentEngine splits odd totals in exact paise and allocates chronologically', () => {
  const schedule = buildInstallmentSchedule({
    totalFee: 10000,
    concessionAmount: 0,
    count: 3,
    startDate: '2026-12-01',
    intervalDays: 30,
  });
  assert.equal(schedule.length, 3);
  assert.equal(schedule[0].amountDue, 3333.33);
  assert.equal(schedule[1].amountDue, 3333.33);
  assert.equal(schedule[2].amountDue, 3333.34);
  const sum = Math.round(schedule.reduce((acc, item) => acc + item.amountDue * 100, 0));
  assert.equal(sum, 1000000);

  const allocated = allocatePaidToInstallments({
    schedule,
    paidAmount: 5000,
    asOfDate: '2026-12-15',
  });
  assert.equal(allocated[0].status, 'Paid');
  assert.equal(allocated[0].remainingAmount, 0);
  assert.equal(allocated[1].status, 'Partial');
  assert.equal(allocated[1].paidAmount, 1666.67);
  assert.equal(allocated[1].remainingAmount, 1666.66);
  assert.equal(allocated[2].status, 'Due');
});

test('impactEngine separates gateway vs manual receipts and reports honest baseline attribution', () => {
  const institute: Institute = {
    id: 'inst-imp',
    name: 'Impact School',
    city: 'Pune',
    segment: 'School',
    deskMode: 'both',
    monthlyAdSpend: 10000,
    avgAdmissionValue: 40000,
    activeStudents: 100,
    retainerFee: 20000,
    performanceRate: 0.05,
  };
  const leads: LeadRecord[] = [
    {
      id: 'l-fast',
      instituteId: 'inst-imp',
      studentName: 'A',
      guardianName: 'GA',
      phone: '9800000001',
      courseInterest: 'Class 9',
      source: 'Meta Ads',
      campaign: 'C1',
      stage: 'Admitted',
      temperature: 'Hot',
      decisionMaker: 'Parent',
      assignedTo: 'Owner',
      createdAt: '2026-12-01T00:00:00Z',
      firstContactedAt: '2026-12-01T00:04:00Z',
      responseMinutes: 4,
      demoSlot: null,
      feeValue: 40000,
      lostReason: null,
      preferredLanguage: 'English',
      lastNote: '',
    },
    {
      id: 'l-rec',
      instituteId: 'inst-imp',
      studentName: 'B',
      guardianName: 'GB',
      phone: '9800000002',
      courseInterest: 'Class 9',
      source: 'Google Ads',
      campaign: 'C1',
      stage: 'Admitted',
      temperature: 'Warm',
      decisionMaker: 'Parent',
      assignedTo: 'Owner',
      createdAt: '2026-12-01T00:00:00Z',
      firstContactedAt: '2026-12-01T00:30:00Z',
      responseMinutes: 30,
      demoSlot: null,
      feeValue: 40000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: '',
    },
  ];
  const fees: FeeAccountRecord[] = [
    {
      id: 'f-1',
      instituteId: 'inst-imp',
      studentName: 'A',
      guardianName: 'GA',
      phone: '9800000001',
      classBatch: 'Class 9',
      termLabel: 'Q1',
      totalFee: 40000,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: 30000,
      dueDate: '2026-12-01',
      daysOverdue: 5,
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
  ];

  const reportNoBase = buildMonthlyImpactReport({
    institute,
    leads,
    feeAccounts: fees,
    receipts: [
      { instituteId: 'inst-imp', amount: 20000, source: 'gateway_webhook', verified: true },
      { instituteId: 'inst-imp', amount: 10000, source: 'manual', verified: false },
    ],
  });
  assert.equal(reportNoBase.causalityStatus, 'BASELINE_MISSING_ASSOCIATED_ONLY');
  assert.equal(reportNoBase.verifiedGatewayCollections, 20000);
  assert.equal(reportNoBase.manualPendingCollections, 10000);
  assert.equal(reportNoBase.fastSlaAdmittedCount, 1);
  assert.equal(reportNoBase.recoveredSlaBreachAdmissions, 1);

  const reportWithBase = buildMonthlyImpactReport({
    institute,
    leads,
    feeAccounts: fees,
    receipts: [],
    baseline: { baselineConversionRatePct: 25, baselineCollectionRatePct: 50 },
  });
  assert.equal(reportWithBase.causalityStatus, 'BASELINE_COMPARED_ASSOCIATED_ONLY');
  assert.equal(reportWithBase.conversionDeltaPct, 75);
  assert.equal(reportWithBase.collectionDeltaPct, 25);

  const markdown = formatMonthlyImpactReportMarkdown(reportNoBase);
  assert.ok(markdown.includes('Impact School'));
  assert.ok(markdown.includes('Gateway-Verified Collections:'));
  assert.ok(markdown.includes('BASELINE_MISSING_ASSOCIATED_ONLY'));
  assert.ok(markdown.includes('Methodological Limitations'));
});

test('lifecycleEngine links admissions, fee ledger, duplicates, and interactions by normalized phone', () => {
  assert.equal(normalizeIndianPhoneKey('+91 98765-43210'), '9876543210');

  const lead1: LeadRecord = {
    id: 'l-dup-1',
    instituteId: 'inst-1',
    studentName: 'Meera',
    guardianName: 'Suresh',
    phone: '+91 98765 43210',
    courseInterest: 'NEET',
    source: 'Meta Ads',
    campaign: 'C',
    stage: 'Admitted',
    temperature: 'Hot',
    decisionMaker: 'Parent',
    assignedTo: 'Owner',
    createdAt: '2026-12-01T10:00:00Z',
    firstContactedAt: '2026-12-01T10:03:00Z',
    responseMinutes: 3,
    demoSlot: null,
    feeValue: 50000,
    lostReason: null,
    preferredLanguage: 'Hindi',
    lastNote: '',
  };
  const lead2 = { ...lead1, id: 'l-dup-2', phone: '9876543210', stage: 'New' as const };
  const fee: FeeAccountRecord = {
    id: 'f-meera',
    instituteId: 'inst-1',
    studentName: 'Meera',
    guardianName: 'Suresh',
    phone: '09876543210',
    classBatch: 'NEET',
    termLabel: 'Q1',
    totalFee: 50000,
    concessionAmount: 0,
    concessionReason: null,
    concessionApprover: null,
    paidAmount: 10000,
    dueDate: '2026-12-10',
    daysOverdue: 1,
    paymentMode: 'UPI',
    reconciliationStatus: 'Pending',
    autoPayEnrolled: false,
    holdSensitive: true,
    holdReason: 'Dispute',
    promiseStatus: 'None',
    promiseDate: null,
    promiseAmount: null,
    preferredLanguage: 'Hindi',
    cadenceStage: 'Hold',
    lastOutboundAt: null,
  };
  const interactions: TimelineInteraction[] = [
    {
      id: 'i1',
      instituteId: 'inst-1',
      entityId: 'l-dup-1',
      entityType: 'lead',
      channel: 'Call',
      actor: 'Counsellor',
      outcome: 'Contacted',
      summary: 'Enquiry verified',
      timestamp: '2026-12-01T10:03:00Z',
    },
    {
      id: 'i2',
      instituteId: 'inst-1',
      entityId: 'f-meera',
      entityType: 'fee',
      channel: 'Payment',
      actor: 'Accountant',
      outcome: 'Part Payment',
      summary: 'Paid 10000',
      timestamp: '2026-12-02T12:00:00Z',
    },
  ];

  const unified = resolveUnifiedLifecycle({
    phone: '+91 98765 43210',
    instituteId: 'inst-1',
    leads: [lead1, lead2],
    feeAccounts: [fee],
    interactions,
  });

  assert.equal(unified.phoneKey, '9876543210');
  assert.equal(unified.linkedLeads.length, 2);
  assert.equal(unified.duplicateLeadCount, 1);
  assert.equal(unified.linkedFeeAccounts.length, 1);
  assert.equal(unified.combinedTimeline.length, 2);
  assert.equal(unified.combinedTimeline[0].id, 'i2');
  assert.equal(unified.currentLifecycleStage, 'Hold / Dispute Review');
});
