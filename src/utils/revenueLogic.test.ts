import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatINR,
  evaluateLeadSla,
  classifyAgeingBucket,
  computeFeeDue,
  canContactParent,
  computeAdmissionsMetrics,
  computeFeeMetrics,
  buildDailyFounderDigest,
  parseAndDedupeCsv,
  remapCsvColumns,
  formatReceiptText,
  buildReceiptsCsv,
  buildLeadsCsv,
  findDuplicateLeadGroups,
  normalizeIndianMobile,
  inspectCsvImportTable,
  applyCsvRowCellEdits,
  escapeCsvCell,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_ROWS,
  type LeadRecord,
  type FeeAccountRecord,
  type Institute,
} from './revenueLogic.ts';

test('formatINR formats standard and compact Indian currency accurately', () => {
  assert.equal(formatINR(45000), '₹45,000');
  assert.equal(formatINR(1440000, true), '₹14.40L');
  assert.equal(formatINR(30000000, true), '₹3.00 Cr');
  assert.equal(formatINR(75000, true), '₹75.0k');
});

test('evaluateLeadSla detects Met, Warning, and Breached 5-minute SLA states', () => {
  const now = new Date('2026-12-10T10:10:00Z');

  const met = evaluateLeadSla(
    {
      createdAt: '2026-12-10T10:00:00Z',
      firstContactedAt: '2026-12-10T10:03:00Z',
      responseMinutes: 3,
    },
    now,
  );
  assert.equal(met.status, 'Met');

  const warning = evaluateLeadSla(
    {
      createdAt: '2026-12-10T10:06:00Z',
      firstContactedAt: null,
      responseMinutes: null,
    },
    now,
  );
  assert.equal(warning.status, 'Warning');

  const breached = evaluateLeadSla(
    {
      createdAt: '2026-12-10T09:50:00Z',
      firstContactedAt: null,
      responseMinutes: null,
    },
    now,
  );
  assert.equal(breached.status, 'Breached');
  assert.equal(breached.minutes, 20);
});

test('classifyAgeingBucket and computeFeeDue handle concessions and buckets', () => {
  const due = computeFeeDue({ totalFee: 60000, concessionAmount: 5000, paidAmount: 35000 });
  assert.equal(due, 20000);
  assert.equal(classifyAgeingBucket(0, due), 'Current');
  assert.equal(classifyAgeingBucket(10, due), '1-15 Days');
  assert.equal(classifyAgeingBucket(22, due), '16-30 Days');
  assert.equal(classifyAgeingBucket(45, due), '31-60 Days');
  assert.equal(classifyAgeingBucket(72, due), '60+ Days');
  assert.equal(classifyAgeingBucket(45, 0), 'Current');
});

test('canContactParent enforces quiet hours (9PM-8AM), sensitive hold, and 1/day cap', () => {
  assert.equal(
    canContactParent({ holdSensitive: false, localHour: 11, outboundCountTodayOnChannel: 0 }).allowed,
    true,
  );

  const quietBlock = canContactParent({ holdSensitive: false, localHour: 21, outboundCountTodayOnChannel: 0 });
  assert.equal(quietBlock.allowed, false);
  assert.ok(quietBlock.reasons.some((r) => r.includes('Quiet hours')));

  const holdBlock = canContactParent({ holdSensitive: true, localHour: 14, outboundCountTodayOnChannel: 0 });
  assert.equal(holdBlock.allowed, false);
  assert.ok(holdBlock.reasons.some((r) => r.includes('Hold')));

  const capBlock = canContactParent({ holdSensitive: false, localHour: 14, outboundCountTodayOnChannel: 1 });
  assert.equal(capBlock.allowed, false);
  assert.ok(capBlock.reasons.some((r) => r.includes('Daily frequency cap')));
});

test('computeAdmissionsMetrics and computeFeeMetrics compute accurate desk KPIs', () => {
  const sampleLeads: LeadRecord[] = [
    {
      id: 'l1',
      instituteId: 'inst-1',
      studentName: 'Rohan',
      guardianName: 'Rajesh',
      phone: '9876543210',
      courseInterest: 'NEET 2027',
      source: 'Meta Ads',
      campaign: 'NEET Spring',
      stage: 'Admitted',
      temperature: 'Hot',
      decisionMaker: 'Parent',
      assignedTo: 'Priya',
      createdAt: '2026-12-10T09:00:00Z',
      firstContactedAt: '2026-12-10T09:03:00Z',
      responseMinutes: 3,
      demoSlot: 'Sat 11 AM',
      feeValue: 60000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: 'Paid deposit',
    },
    {
      id: 'l2',
      instituteId: 'inst-1',
      studentName: 'Meera',
      guardianName: 'Sunita',
      phone: '9876543211',
      courseInterest: 'JEE Main',
      source: 'Google Ads',
      campaign: 'JEE Kota',
      stage: 'Demo Booked',
      temperature: 'Warm',
      decisionMaker: 'Parent',
      assignedTo: 'Priya',
      createdAt: '2026-12-10T09:00:00Z',
      firstContactedAt: '2026-12-10T09:09:00Z',
      responseMinutes: 9,
      demoSlot: 'Sun 4 PM',
      feeValue: 60000,
      lostReason: null,
      preferredLanguage: 'English',
      lastNote: 'Confirmed demo',
    },
  ];

  const adm = computeAdmissionsMetrics(sampleLeads, 60000);
  assert.equal(adm.totalLeads, 2);
  assert.equal(adm.admissionsCount, 1);
  assert.equal(adm.conversionRate, 50);
  assert.equal(adm.slaComplianceRate, 50);
  assert.equal(adm.avgResponseMinutes, 6);
  assert.equal(adm.costPerAdmission, 60000);

  const sampleFees: FeeAccountRecord[] = [
    {
      id: 'f1',
      instituteId: 'inst-1',
      studentName: 'Ananya',
      guardianName: 'Vikram',
      phone: '9876500001',
      classBatch: 'Class 10-A',
      termLabel: 'Term 3',
      totalFee: 50000,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: 50000,
      dueDate: '2026-12-01',
      daysOverdue: 0,
      paymentMode: 'UPI AutoPay',
      reconciliationStatus: 'Matched',
      autoPayEnrolled: true,
      holdSensitive: false,
      holdReason: null,
      promiseStatus: 'Kept',
      promiseDate: '2026-11-30',
      promiseAmount: 50000,
      preferredLanguage: 'English',
      cadenceStage: 'Settled',
      lastOutboundAt: null,
    },
    {
      id: 'f2',
      instituteId: 'inst-1',
      studentName: 'Kabir',
      guardianName: 'Deepak',
      phone: '9876500002',
      classBatch: 'Class 10-B',
      termLabel: 'Term 3',
      totalFee: 50000,
      concessionAmount: 5000,
      concessionReason: 'Sibling Discount',
      concessionApprover: 'Principal',
      paidAmount: 20000,
      dueDate: '2026-11-20',
      daysOverdue: 20,
      paymentMode: 'UPI',
      reconciliationStatus: 'Mismatch',
      autoPayEnrolled: false,
      holdSensitive: true,
      holdReason: 'Medical emergency in family',
      promiseStatus: 'Missed',
      promiseDate: '2026-11-25',
      promiseAmount: 25000,
      preferredLanguage: 'Hindi',
      cadenceStage: 'T+15',
      lastOutboundAt: null,
    },
  ];

  const fees = computeFeeMetrics(sampleFees);
  assert.equal(fees.netCollectible, 95000);
  assert.equal(fees.totalCollected, 70000);
  assert.equal(fees.totalOutstanding, 25000);
  assert.equal(fees.overdueAccounts, 1);
  assert.equal(fees.sensitiveHoldCount, 1);
  assert.equal(fees.mismatchedPayments, 1);
  assert.equal(fees.promiseKeptRate, 50);
  assert.equal(fees.ageingBuckets['16-30 Days'].amount, 25000);

  const inst: Institute = {
    id: 'inst-1',
    name: 'Apex Academy',
    city: 'Pune',
    segment: 'Coaching',
    deskMode: 'both',
    monthlyAdSpend: 60000,
    avgAdmissionValue: 60000,
    activeStudents: 400,
    retainerFee: 75000,
    performanceRate: 0.04,
  };
  const digest = buildDailyFounderDigest(inst, adm, fees);
  assert.ok(digest.includes('Apex Academy'));
  assert.ok(digest.includes('1 admitted'));
});

test('parseAndDedupeCsv filters duplicate phone numbers and estimates leakage', () => {
  const csv = [
    'student,guardian,phone,course,due',
    'Aarav,Ramesh,9876543210,NEET,15000',
    'Diya,Kavita,9988776655,JEE,25000',
    'Aarav Dup,Ramesh,+91 9876543210,NEET,15000',
  ].join('\n');

  const res = parseAndDedupeCsv(csv, ['919876543210'], 60000);
  assert.equal(res.importedCount, 1);
  assert.equal(res.duplicateCount, 2);
  assert.equal(res.estimatedLeakageValue, 25000);
});

test('remapCsvColumns maps custom ERP columns safely while skipping ignored headers and blocking duplicates', () => {
  const erpCsv = [
    '"Pupil Name","Guardian Name","Mobile No","LegacyId","Program"',
    '"Aarav, Jr.","Sanjay Verma","+91 98111 22334","ERP-9","JEE Batch"',
  ].join('\n');
  const remapped = remapCsvColumns(erpCsv, {
    'Pupil Name': 'student',
    'Guardian Name': 'guardian',
    'Mobile No': 'phone',
    LegacyId: '__ignore__',
    Program: 'course',
  });
  const parsed = parseAndDedupeCsv(remapped, [], 50000, 'leads');
  assert.equal(parsed.importedCount, 1);
  assert.equal(parsed.rows[0].student, 'Aarav, Jr.');
  assert.equal(parsed.rows[0].phone, '+91 98111 22334');
  assert.equal(parsed.rows[0].course, 'JEE Batch');
  assert.equal('legacyid' in parsed.rows[0], false);

  assert.throws(
    () => remapCsvColumns(erpCsv, { 'Pupil Name': 'student', 'Guardian Name': 'student' }),
    /same EduYield field/,
  );
});

test('formatReceiptText and buildReceiptsCsv preserve verification distinction and neutralize formulas', () => {
  const acc: FeeAccountRecord = {
    id: 'fee-1',
    instituteId: 'inst-1',
    studentName: '=Rohan',
    guardianName: 'Rajesh',
    phone: '9876543210',
    classBatch: 'Class 10-A',
    termLabel: 'Annual',
    totalFee: 40000,
    concessionAmount: 0,
    concessionReason: null,
    concessionApprover: null,
    paidAmount: 15000,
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
  };
  const manualText = formatReceiptText(
    { id: 'r1', accountId: 'fee-1', amount: 10000, mode: 'UPI', reference: 'UTR1', source: 'manual', createdAt: '2026-12-10T10:00:00Z' },
    acc,
    'Apex Academy',
  );
  assert.ok(manualText.includes('Manual entry (pending school bank verification)'));

  const gwText = formatReceiptText(
    { id: 'r2', accountId: 'fee-1', amount: 5000, mode: 'Razorpay Link', reference: 'PAY2', source: 'gateway_webhook', createdAt: '2026-12-10T10:00:00Z' },
    acc,
    'Apex Academy',
  );
  assert.ok(gwText.includes('Gateway webhook verified'));

  const csv = buildReceiptsCsv(
    [{ id: 'r1', accountId: 'fee-1', amount: 10000, mode: 'UPI', reference: '+UTR1', source: 'manual', createdAt: '2026-12-10T10:00:00Z' }],
    [acc],
  );
  assert.ok(csv.includes("'=Rohan"));
  assert.ok(csv.includes("'+UTR1"));
});

test('normalizeIndianMobile normalizes formats consistently and rejects invalid prefixes', () => {
  assert.equal(normalizeIndianMobile('+91 98765-43210'), '9876543210');
  assert.equal(normalizeIndianMobile('09876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('9876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('+91 00000 00001'), null);
  assert.equal(normalizeIndianMobile('5123456789'), null);
  assert.equal(normalizeIndianMobile('12345'), null);

  const dupCsv = [
    'student,guardian,phone,course,value',
    'Riya,Anita,09876543210,NEET,50000',
  ].join('\n');
  const res = parseAndDedupeCsv(dupCsv, ['+91 98765 43210'], 50000, 'leads');
  assert.equal(res.importedCount, 0);
  assert.equal(res.duplicateCount, 1);

  const groups = findDuplicateLeadGroups([
    {
      id: 'l1',
      instituteId: 'i1',
      studentName: 'A',
      guardianName: 'G',
      phone: '+91 9876543210',
      courseInterest: 'JEE',
      source: 'Meta Ads',
      campaign: 'C',
      stage: 'New',
      temperature: 'Hot',
      decisionMaker: 'Parent',
      assignedTo: 'Owner',
      createdAt: '2026-12-01T00:00:00Z',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 40000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: '',
    },
    {
      id: 'l2',
      instituteId: 'i1',
      studentName: 'B',
      guardianName: 'G',
      phone: '09876543210',
      courseInterest: 'NEET',
      source: 'Referral',
      campaign: 'C',
      stage: 'New',
      temperature: 'Warm',
      decisionMaker: 'Parent',
      assignedTo: 'Owner',
      createdAt: '2026-12-02T00:00:00Z',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 40000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: '',
    },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].phoneKey, '9876543210');
  assert.equal(groups[0].count, 2);
});

test('inspectCsvImportTable & applyCsvRowCellEdits repair 3 bad rows inline, neutralize formulas, and enforce bounds', () => {
  const dirtyCsv = [
    'student,guardian,phone,course,source,value',
    'Valid Student,Sanjay Rao,+91 9876500001,NEET,Meta Ads,60000',
    ',Sanjay Verma,+91 9876511101,NEET,Meta Ads,62000',
    'Kavya Nair,Meera Nair,12345,JEE,Google Ads,64000',
    'Rohan Kulkarni,,+91 9876511103,CET,Walk-in QR,=badformula',
  ].join('\n');

  const initial = inspectCsvImportTable(dirtyCsv, [], 50000, 'leads');
  assert.equal(initial.validRows.length, 1);
  assert.equal(initial.invalidRows.length, 3);
  assert.equal(initial.formulaInjectionCells, 1);
  assert.ok(initial.invalidRows[0].errors.student);
  assert.ok(initial.invalidRows[1].errors.phone);
  assert.ok(initial.invalidRows[2].errors.guardian);
  assert.ok(initial.invalidRows[2].errors.value);

  const repairedCsv = applyCsvRowCellEdits(dirtyCsv, {
    1: { student: 'Ananya Verma' },
    2: { phone: '09876511102' },
    3: { guardian: 'Priya Kulkarni', value: '55000' },
  });
  const verified = inspectCsvImportTable(repairedCsv, [], 50000, 'leads');
  assert.equal(verified.invalidRows.length, 0);
  assert.equal(verified.validRows.length, 4);

  // Formula-injection fixture: treated as literal text on import, prefixed with single quote on export
  const formulaCsv = [
    'student,guardian,phone,course,source,value',
    '"=CMD(""calc"")",@SUM(A1),+91 9876522201,+FormulaCourse,-WeirdSource,50000',
  ].join('\n');
  const formulaInspection = inspectCsvImportTable(formulaCsv, [], 50000, 'leads');
  assert.equal(formulaInspection.invalidRows.length, 0);
  assert.equal(formulaInspection.formulaInjectionCells, 4);
  assert.equal(formulaInspection.validRows[0].student, '=CMD("calc")');

  const exportedCsv = buildLeadsCsv([
    {
      id: 'l-form',
      instituteId: 'inst-1',
      studentName: formulaInspection.validRows[0].student,
      guardianName: formulaInspection.validRows[0].guardian,
      phone: formulaInspection.validRows[0].phone,
      courseInterest: formulaInspection.validRows[0].course,
      source: 'Meta Ads',
      campaign: '@MaliciousCampaign',
      stage: 'New',
      temperature: 'Warm',
      decisionMaker: 'Parent',
      assignedTo: '-Inject',
      createdAt: '2026-12-11T00:00:00Z',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 50000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: '',
    },
  ]);
  assert.match(exportedCsv, /"'=CMD\(""calc""\)"/);
  assert.match(exportedCsv, /'@SUM\(A1\)/);
  assert.match(exportedCsv, /'\+FormulaCourse/);
  assert.match(exportedCsv, /'-Inject/);
  assert.equal(escapeCsvCell('+91 9876500001'), "'+91 9876500001");

  // Enforce row-count and byte-size bounds
  const oversizedBytes = 'a'.repeat(MAX_CSV_IMPORT_BYTES + 10);
  assert.throws(() => inspectCsvImportTable(oversizedBytes, [], 50000, 'leads'), /exceeds 1 MB/);

  const tooManyRows = ['student,guardian,phone']
    .concat(Array.from({ length: MAX_CSV_IMPORT_ROWS + 1 }, (_, i) => `S${i},G${i},9876500001`))
    .join('\n');
  assert.throws(() => inspectCsvImportTable(tooManyRows, [], 50000, 'leads'), /exceeds 500 row limit/);
});

test('inspectCsvImportTable catches calendar-invalid fee due_date and formula due cells before import', () => {
  const invalidFeeCsv = [
    'student,guardian,phone,class,total,paid,due,due_date',
    'Aarav Rao,Sunita Rao,+91 9876543210,Class 10,50000,10000,=1+1,2026-02-30',
  ].join('\n');
  const checked = inspectCsvImportTable(invalidFeeCsv, [], 50000, 'fees');
  assert.equal(checked.validRows.length, 0);
  assert.equal(checked.invalidRows.length, 1);
  assert.ok(checked.invalidRows[0].errors.due_date);
  assert.ok(checked.invalidRows[0].errors.due);
});
