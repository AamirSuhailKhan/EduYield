import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ConfiguredEmailAdapter, DisabledEmailAdapter } from '../integrations/emailAdapter.ts';
import { createApp } from '../server/app.ts';
import {
  buildB2bCreditNoteDesignOnly,
  buildB2bInvoiceDraftDesignOnly,
  exportB2bAccountingCsv,
} from './b2bBillingEngine.ts';
import {
  createDefaultLaunchGates,
  effectiveLaunchGateStatus,
  evaluateProductionSafetyGates,
  sanitizeLaunchGatesForTenant,
  transitionLaunchGate,
  type LaunchBlockerId,
  type LaunchBlockerRecord,
  type LaunchGateAuditEntry,
} from './launchGateRegistry.ts';
import { TelemetryTracker } from './telemetry.ts';
import { TenantDataStore } from './tenantEngine.ts';
import { JsonFileTenantPersistence } from './tenantPersistence.ts';

async function withServer(
  run: (baseUrl: string, store: TenantDataStore) => Promise<void>,
  options: {
    superAdminUserIds?: string[];
    enablePaymentWebhooks?: boolean;
  } = {},
) {
  const store = new TenantDataStore();
  const app = createApp({
    store,
    isProduction: false,
    enablePaymentWebhooks: options.enablePaymentWebhooks,
    superAdminUserIds: options.superAdminUserIds ?? ['super-admin-1'],
    verifyToken: async (token) => {
      if (token === 'owner-tok') {
        return { userId: 'owner-1', email: 'owner@school.edu.in', emailVerified: true, mfaVerified: true };
      }
      if (token === 'super-unverified-mfa') {
        return { userId: 'super-admin-1', email: 'cto@eduyield.in', emailVerified: true, mfaVerified: false };
      }
      if (token === 'super-mfa') {
        return { userId: 'super-admin-1', email: 'cto@eduyield.in', emailVerified: true, mfaVerified: true };
      }
      throw new Error('Unauthorized');
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`, store);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Central Launch Gate Registry stays fail-closed until verified dependencies, reviewer, MFA, and future expiry hold', () => {
  const gates = createDefaultLaunchGates('2026-12-01T00:00:00.000Z');
  const gateMap = new Map<LaunchBlockerId, LaunchBlockerRecord>(gates.map((g) => [g.blockerId, g]));
  const auditTrail: LaunchGateAuditEntry[] = [];

  // Defaults prepare LB-01..05 cleanly without asserting external verification
  assert.equal(gateMap.get('LB-01')?.status, 'TECHNICALLY_PREPARED');
  assert.equal(gateMap.get('LB-06')?.status, 'OPEN');
  assert.equal(gateMap.get('LB-01')?.reviewer, '');
  assert.equal(gateMap.get('LB-01')?.evidenceReference, '');

  const evalAllFlagsOn = evaluateProductionSafetyGates({
    gates,
    env: {
      NODE_ENV: 'production',
      ENABLE_PAYMENT_WEBHOOKS: 'true',
      ENABLE_MESSAGING_ADAPTER: 'true',
      ENABLE_B2B_BILLING: 'true',
    },
    dataClassification: 'synthetic',
  });
  assert.equal(evalAllFlagsOn.realStudentDataOnboardingAllowed, false);
  assert.equal(evalAllFlagsOn.livePaymentsAllowed, false);
  assert.equal(evalAllFlagsOn.liveMessagingAllowed, false);
  assert.equal(evalAllFlagsOn.officialGstInvoicingAllowed, false);
  assert.equal(evalAllFlagsOn.blockingReasons.length, 4);

  // Non-super-admin rejected
  assert.throws(
    () =>
      transitionLaunchGate({
        gates: gateMap,
        auditTrail,
        blockerId: 'LB-02',
        nextStatus: 'EXTERNALLY_VERIFIED',
        actorUserId: 'owner-1',
        actorRole: 'Institution Owner',
        actorMfaVerified: true,
        reviewer: 'CISO Review',
        evidenceReference: 'vault://lb02/signed-2026',
        reviewDateIso: '2026-12-10T00:00:00.000Z',
      }),
    /Super Administrator/,
  );

  // Missing MFA rejected for EXTERNALLY_VERIFIED
  assert.throws(
    () =>
      transitionLaunchGate({
        gates: gateMap,
        auditTrail,
        blockerId: 'LB-02',
        nextStatus: 'EXTERNALLY_VERIFIED',
        actorUserId: 'super-admin-1',
        actorRole: 'EduYield Super Administrator',
        actorMfaVerified: false,
        reviewer: 'CISO Review',
        evidenceReference: 'vault://lb02/signed-2026',
        reviewDateIso: '2026-12-10T00:00:00.000Z',
      }),
    /MFA-verified/,
  );

  // Cannot verify LB-01 while dependency LB-02 is still unverified
  assert.throws(
    () =>
      transitionLaunchGate({
        gates: gateMap,
        auditTrail,
        blockerId: 'LB-01',
        nextStatus: 'EXTERNALLY_VERIFIED',
        actorUserId: 'super-admin-1',
        actorRole: 'EduYield Super Administrator',
        actorMfaVerified: true,
        reviewer: 'Privacy Counsel LLP',
        evidenceReference: 'vault://lb01/memo',
        reviewDateIso: '2026-12-10T00:00:00.000Z',
      }),
    /Dependency LB-02/,
  );

  // Verify LB-02 with expiration date -> verify auto-expiration
  const nowMs = Date.parse('2026-12-11T00:00:00.000Z');
  const futureExp = '2026-12-31T00:00:00.000Z';
  const resLb02 = transitionLaunchGate({
    gates: gateMap,
    auditTrail,
    blockerId: 'LB-02',
    nextStatus: 'EXTERNALLY_VERIFIED',
    actorUserId: 'super-admin-1',
    actorRole: 'EduYield Super Administrator',
    actorMfaVerified: true,
    reviewer: 'Security Officer',
    evidenceReference: 'vault://lb02/restore-drill-report',
    reviewDateIso: '2026-12-11T00:00:00.000Z',
    expirationDateIso: futureExp,
    nowMs,
  });
  assert.equal(effectiveLaunchGateStatus(resLb02.updated, nowMs), 'EXTERNALLY_VERIFIED');
  assert.equal(effectiveLaunchGateStatus(resLb02.updated, Date.parse('2027-01-01T00:00:00.000Z')), 'EXPIRED');

  // Verify tenant sanitization strips reviewer & evidenceReference
  const sanitized = sanitizeLaunchGatesForTenant(Array.from(gateMap.values()), nowMs);
  const lb02Public = sanitized.find((g) => g.blockerId === 'LB-02');
  assert.equal(lb02Public?.effectiveStatus, 'EXTERNALLY_VERIFIED');
  assert.equal('reviewer' in (lb02Public ?? {}), false);
  assert.equal('evidenceReference' in (lb02Public ?? {}), false);
});

test('JsonFileTenantPersistence encrypts snapshots using AES-256-GCM when EDUYIELD_BACKUP_ENCRYPTION_KEY is set', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-enc-backup-'));
  const prevKey = process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY;
  try {
    process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY = 'super-strong-backup-passphrase-2026!';
    const persistence = new JsonFileTenantPersistence(path.join(tmpDir, 'tenants.json'));
    const store = new TenantDataStore(persistence);
    const created = store.createInstitute({
      ownerUserId: 'owner-1',
      ownerEmail: 'principal@school.edu.in',
      ownerName: 'Principal Rao',
      name: 'National Public Academy',
      city: 'Pune',
      segment: 'School',
    });
    store.addLead(
      {
        instituteId: created.institute.id,
        studentName: 'Confidential Minor Student',
        guardianName: 'Guardian Rao',
        phone: '9876543210',
        courseInterest: 'Class 8 CBSE',
        source: 'Referral',
        campaign: 'Campus Desk',
        stage: 'New',
        temperature: 'Warm',
        decisionMaker: 'Parent',
        assignedTo: 'Principal Rao',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 65000,
        lostReason: null,
        preferredLanguage: 'English',
        lastNote: 'Initial walk-in inquiry',
        branchId: created.branch.id,
      },
      'owner-1',
      'Institution Owner',
    );

    const backup = store.createVerifiedBackup('owner-1', 'encrypted-test');
    assert.equal(backup.encrypted, true);
    const rawFile = fs.readFileSync(path.join(tmpDir, 'backups', backup.name), 'utf8');
    const parsedFile = JSON.parse(rawFile) as { version: number; encrypted?: boolean; cipher?: string };
    assert.equal(parsedFile.version, 2);
    assert.equal(parsedFile.encrypted, true);
    assert.equal(parsedFile.cipher, 'aes-256-gcm');
    assert.equal(rawFile.includes('Confidential Minor Student'), false);

    // Wrong key rejects restore
    process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY = 'wrong-key-passphrase-0000';
    assert.throws(() => persistence.restoreFromBackupFile(path.join(tmpDir, 'backups', backup.name)));

    // Correct key restores intact with SHA-256 verified
    process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY = 'super-strong-backup-passphrase-2026!';
    const restored = persistence.restoreFromBackupFile(path.join(tmpDir, 'backups', backup.name));
    assert.equal(restored.leads.length, 1);
    assert.equal(restored.leads[0].studentName, 'Confidential Minor Student');
  } finally {
    if (prevKey === undefined) delete process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY;
    else process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TelemetryTracker dispatches PII-scrubbed security alerts to ERROR_ALERT_WEBHOOK_URL', async () => {
  const receivedPayloads: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
    });
    req.on('end', () => {
      receivedPayloads.push(JSON.parse(body) as Record<string, unknown>);
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const prevWebhook = process.env.ERROR_ALERT_WEBHOOK_URL;

  try {
    process.env.ERROR_ALERT_WEBHOOK_URL = `http://127.0.0.1:${port}/alert`;
    const tracker = new TelemetryTracker({});
    const summary = tracker.getTelemetryConfigSummary();
    assert.equal(summary.alertWebhookConfigured, true);

    const res = await tracker.dispatchSecurityAlert({
      severity: 'critical',
      category: 'dsar_escalation',
      summary: 'Parent +91 9876543210 or parent@example.com raised breach inquiry',
      instituteId: 'inst-1',
    });
    assert.equal(res.dispatched, true);
    assert.equal(receivedPayloads.length, 1);
    const sentText = String(receivedPayloads[0].summary);
    assert.equal(sentText.includes('9876543210'), false);
    assert.equal(sentText.includes('parent@example.com'), false);
  } finally {
    if (prevWebhook === undefined) delete process.env.ERROR_ALERT_WEBHOOK_URL;
    else process.env.ERROR_ALERT_WEBHOOK_URL = prevWebhook;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('B2B billing engine creates CA-pending invoice drafts, credit notes, TDS math, and formula-safe accounting CSV', () => {
  const draft = buildB2bInvoiceDraftDesignOnly(
    {
      instituteId: 'inst-1',
      instituteName: 'Horizon Academy',
      billingPeriod: '2026-12',
      retainerPaise: 1500000, // Rs 15,000
      outcomeFeePaise: 500000, // Rs 5,000
      outcomeNotes: '=CMD("formula") recovered 2 seats',
      sacCode: '998314',
      gstRatePercent: 18,
      interStateIgst: false,
      tdsSection: '194J',
    },
    { actorUserId: 'super-1', billingFlagEnabled: true, caTaxApprovalVerified: false },
  );
  assert.equal(draft.status, 'DRAFT_REQUIRES_CA_APPROVAL');
  assert.equal(draft.ledgerSeparationTag, 'EDUYIELD_B2B_REVENUE_ONLY');
  assert.equal(draft.gstBreakdown.baseAmountPaise, 2000000);
  assert.equal(draft.gstBreakdown.cgstPaise, 180000);
  assert.equal(draft.gstBreakdown.sgstPaise, 180000);
  assert.equal(draft.gstBreakdown.totalAmountPaise, 2360000);
  assert.equal(draft.tdsAmountPaise, 200000); // 10% 194J on base
  assert.equal(draft.netPayableAfterTdsPaise, 2160000);

  const creditNote = buildB2bCreditNoteDesignOnly({
    invoice: draft,
    creditBasePaise: 500000,
    reason: 'Outcome adjustment after admission deferral',
    actorUserId: 'super-1',
    billingFlagEnabled: true,
    caTaxApprovalVerified: false,
  });
  assert.equal(creditNote.status, 'DRAFT_REQUIRES_CA_APPROVAL');
  assert.equal(creditNote.creditGstPaise, 90000);
  assert.equal(creditNote.totalCreditPaise, 590000);

  const csv = exportB2bAccountingCsv({ drafts: [draft], creditNotes: [creditNote] });
  assert.ok(csv.includes('INVOICE_DRAFT'));
  assert.ok(csv.includes('CREDIT_NOTE'));
  assert.ok(csv.includes("'=CMD"));
  assert.equal(csv.includes(',=CMD'), false);
});

test('ConfiguredEmailAdapter & DisabledEmailAdapter respect flags, verified domain, quiet hours, and holds', async () => {
  const disabled = new DisabledEmailAdapter();
  const resOff = await disabled.sendEmail({
    instituteId: 'i1',
    toEmail: 'parent@example.com',
    subject: 'Receipt',
    templateKey: 'receipt',
    variables: {},
  });
  assert.equal(resOff.accepted, false);

  const adapter = new ConfiguredEmailAdapter({
    enabled: true,
    fromDomain: 'eduyield.in',
    fromAddress: 'notices@eduyield.in',
    dryRunTransport: true,
  });
  // Quiet hours at 22:30 IST (17:00 UTC) blocks non-transactional reminder
  const quietResult = await adapter.sendEmail({
    instituteId: 'i1',
    toEmail: 'parent@example.com',
    subject: 'Upcoming due notice',
    templateKey: 'fee_reminder',
    variables: {},
    isTransactionalReceipt: false,
    now: new Date('2026-12-11T17:00:00Z'),
  });
  assert.equal(quietResult.accepted, false);
  assert.match(quietResult.reason || '', /quiet hours/i);

  // Daytime sandbox delivery succeeds
  const dayResult = await adapter.sendEmail({
    instituteId: 'i1',
    toEmail: 'parent@example.com',
    subject: 'Official Payment Receipt',
    templateKey: 'receipt_confirmation',
    variables: {},
    isTransactionalReceipt: true,
    now: new Date('2026-12-11T05:00:00Z'),
  });
  assert.equal(dayResult.accepted, true);
});

test('HTTP routes enforce fail-closed launch gates, DSAR correction, refund transitions, and Super Admin verification', async () => {
  const prevEnv = {
    ENABLE_PAYMENT_WEBHOOKS: process.env.ENABLE_PAYMENT_WEBHOOKS,
    PAYMENT_SANDBOX_MODE: process.env.PAYMENT_SANDBOX_MODE,
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    ENABLE_B2B_BILLING: process.env.ENABLE_B2B_BILLING,
  };
  try {
    process.env.ENABLE_PAYMENT_WEBHOOKS = 'true';
    delete process.env.PAYMENT_SANDBOX_MODE;
    process.env.PAYMENT_PROVIDER = 'razorpay';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key_id';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_key_secret_long_enough';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_secret_1234567890';
    process.env.ENABLE_B2B_BILLING = 'false';

    await withServer(async (baseUrl, store) => {
      const ownerInst = store.createInstitute({
        ownerUserId: 'owner-1',
        ownerEmail: 'owner@school.edu.in',
        ownerName: 'Principal Sharma',
        name: 'Sunrise Public School',
        city: 'Jaipur',
        segment: 'School',
      });
      const instId = ownerInst.institute.id;

      // 1. Non-admin gets sanitized safety-gates (no reviewer/evidence) and 403 on admin launch-gates
      const sgRes = await fetch(`${baseUrl}/api/tenants/${instId}/safety-gates`, {
        headers: { Authorization: 'Bearer owner-tok' },
      });
      assert.equal(sgRes.status, 200);
      const sgJson = (await sgRes.json()) as {
        dataClassification: string;
        launchGates: Array<Record<string, unknown>>;
      };
      assert.equal(sgJson.dataClassification, 'synthetic');
      assert.equal('reviewer' in sgJson.launchGates[0], false);

      const adminDenied = await fetch(`${baseUrl}/api/admin/launch-gates`, {
        headers: { Authorization: 'Bearer owner-tok' },
      });
      assert.equal(adminDenied.status, 403);

      // 2. Fail-closed live_customer onboarding check (both data-classification and live CSV import)
      const liveBlocked = await fetch(`${baseUrl}/api/tenants/${instId}/data-classification`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ classification: 'live_customer' }),
      });
      assert.equal(liveBlocked.status, 403);
      const liveBlockedBody = (await liveBlocked.json()) as { code: string };
      assert.equal(liveBlockedBody.code, 'LAUNCH_GATE_BLOCKED');

      const importBlocked = await fetch(`${baseUrl}/api/tenants/${instId}/imports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({
          mode: 'leads',
          dataClassification: 'live_customer',
          csvText: 'student,guardian,phone,course,source\nAarav,Meera,9876543210,Class 9,Walk-in',
        }),
      });
      assert.equal(importBlocked.status, 403);

      // 3. Payment links fail closed unless LB-03 verified or PAYMENT_SANDBOX_MODE=true
      const feeAcc = store.addFeeAccount(
        {
          instituteId: instId,
          studentName: 'Aarav',
          guardianName: 'Meera',
          phone: '9876543210',
          classBatch: 'Class 9',
          termLabel: 'Term 1',
          totalFee: 40000,
          concessionAmount: 0,
          concessionReason: null,
          concessionApprover: null,
          paidAmount: 10000,
          dueDate: '2026-12-01',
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
          branchId: ownerInst.branch.id,
        },
        'owner-1',
        'Institution Owner',
      );
      const linkBlocked = await fetch(`${baseUrl}/api/tenants/${instId}/fee-accounts/${feeAcc.id}/payment-links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ amount: 5000 }),
      });
      const linkBlockedBody = (await linkBlocked.json()) as { error?: string; code?: string };
      assert.equal(linkBlocked.status, 403, `Expected 403, got ${linkBlocked.status}: ${JSON.stringify(linkBlockedBody)}`);
      assert.equal(linkBlockedBody.code, 'LAUNCH_GATE_BLOCKED');

      const nonSandboxConfigBlocked = await fetch(`${baseUrl}/api/tenants/${instId}/integrations/payment-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({
          provider: 'razorpay',
          merchantId: 'acc_live_999',
          settlementAccountLast4: '4321',
          accountHolderName: 'Sunrise Educational Trust',
          sandboxMode: false,
          directSettlementVerified: true,
        }),
      });
      assert.equal(nonSandboxConfigBlocked.status, 403);

      const sandboxConfigOk = await fetch(`${baseUrl}/api/tenants/${instId}/integrations/payment-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({
          provider: 'razorpay',
          merchantId: 'acc_test_123',
          settlementAccountLast4: '4321',
          accountHolderName: 'Sunrise Educational Trust',
          sandboxMode: true,
          directSettlementVerified: true,
        }),
      });
      assert.equal(sandboxConfigOk.status, 200);

      // 4. B2B draft allowed provisionally, official tax issuance blocked
      const officialBlocked = await fetch(`${baseUrl}/api/tenants/${instId}/billing/drafts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ retainerPaise: 1000000, outcomeFeePaise: 0, issueOfficialTaxInvoice: true }),
      });
      assert.equal(officialBlocked.status, 403);

      const provisionalDraft = await fetch(`${baseUrl}/api/tenants/${instId}/billing/drafts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ retainerPaise: 1000000, outcomeFeePaise: 250000, interStateIgst: false }),
      });
      assert.equal(provisionalDraft.status, 201);
      const { draft } = (await provisionalDraft.json()) as { draft: { status: string } };
      assert.equal(draft.status, 'DRAFT_REQUIRES_CA_APPROVAL');

      const csvRes = await fetch(`${baseUrl}/api/tenants/${instId}/billing/export.csv`, {
        headers: { Authorization: 'Bearer owner-tok' },
      });
      assert.equal(csvRes.status, 200);
      assert.match(await csvRes.text(), /INVOICE_DRAFT/);

      // 5. DSAR correction updates matching guardian records + records masked audit entry
      store.addLead(
        {
          instituteId: instId,
          studentName: 'Arav Typo',
          guardianName: 'Mera Typo',
          phone: '9876543210',
          courseInterest: 'Class 9',
          source: 'Referral',
          campaign: 'Desk',
          stage: 'New',
          temperature: 'Warm',
          decisionMaker: 'Parent',
          assignedTo: 'Principal Sharma',
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: 40000,
          lostReason: null,
          preferredLanguage: 'English',
          lastNote: 'Typo inquiry',
          branchId: ownerInst.branch.id,
        },
        'owner-1',
        'Institution Owner',
      );
      const dsarCorrect = await fetch(`${baseUrl}/api/tenants/${instId}/dsar/correct`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({
          phone: '9876543210',
          studentName: 'Aarav Corrected',
          guardianName: 'Meera Corrected',
          reason: 'Parent submitted spelling correction',
        }),
      });
      assert.equal(dsarCorrect.status, 200);
      assert.equal(store.listFeeAccounts(instId)[0].studentName, 'Aarav Corrected');

      // 6. Refund state transition requested -> processed, blocks reverse -> failed
      const recRef = store.recordRefund({
        instituteId: instId,
        accountId: feeAcc.id,
        amount: 2000,
        reason: 'Sibling concession reversal',
        reference: 'REF-REQ-01',
        approvedBy: 'Principal Sharma',
        status: 'requested',
        actorUserId: 'owner-1',
        actorRole: 'Institution Owner',
      });
      const processRefund = await fetch(`${baseUrl}/api/tenants/${instId}/refunds/${recRef.refund.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ status: 'processed' }),
      });
      assert.equal(processRefund.status, 200);
      const reverseFail = await fetch(`${baseUrl}/api/tenants/${instId}/refunds/${recRef.refund.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ status: 'failed' }),
      });
      assert.equal(reverseFail.status, 400);

      // 7. Super Admin with unverified MFA rejected; MFA-verified Super Admin verifies LB-02 then LB-01
      const noMfa = await fetch(`${baseUrl}/api/admin/launch-gates/LB-02`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer super-unverified-mfa' },
        body: JSON.stringify({
          status: 'EXTERNALLY_VERIFIED',
          reviewer: 'Security Reviewer',
          evidenceReference: 'vault://lb02/signed',
          reviewDateIso: '2026-12-11T00:00:00.000Z',
        }),
      });
      assert.equal(noMfa.status, 403);

      const okLb02 = await fetch(`${baseUrl}/api/admin/launch-gates/LB-02`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer super-mfa' },
        body: JSON.stringify({
          status: 'EXTERNALLY_VERIFIED',
          reviewer: 'CTO & Grievance Officer',
          evidenceReference: 'vault://lb02/restore-drill-pass',
          reviewDateIso: '2026-12-11T00:00:00.000Z',
        }),
      });
      assert.equal(okLb02.status, 200);

      const okLb01 = await fetch(`${baseUrl}/api/admin/launch-gates/LB-01`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer super-mfa' },
        body: JSON.stringify({
          status: 'EXTERNALLY_VERIFIED',
          reviewer: 'Lex Counsel LLP',
          evidenceReference: 'vault://lb01/dpdp-memo',
          reviewDateIso: '2026-12-11T00:00:00.000Z',
        }),
      });
      assert.equal(okLb01.status, 200);

      // Now live_customer classification unlocks strictly because both LB-01 & LB-02 are EXTERNALLY_VERIFIED
      const liveUnlocked = await fetch(`${baseUrl}/api/tenants/${instId}/data-classification`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ classification: 'live_customer' }),
      });
      assert.equal(liveUnlocked.status, 200);
    }, { enablePaymentWebhooks: true });
  } finally {
    if (prevEnv.ENABLE_PAYMENT_WEBHOOKS === undefined) delete process.env.ENABLE_PAYMENT_WEBHOOKS;
    else process.env.ENABLE_PAYMENT_WEBHOOKS = prevEnv.ENABLE_PAYMENT_WEBHOOKS;
    if (prevEnv.PAYMENT_SANDBOX_MODE === undefined) delete process.env.PAYMENT_SANDBOX_MODE;
    else process.env.PAYMENT_SANDBOX_MODE = prevEnv.PAYMENT_SANDBOX_MODE;
    if (prevEnv.PAYMENT_PROVIDER === undefined) delete process.env.PAYMENT_PROVIDER;
    else process.env.PAYMENT_PROVIDER = prevEnv.PAYMENT_PROVIDER;
    if (prevEnv.RAZORPAY_KEY_ID === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevEnv.RAZORPAY_KEY_ID;
    if (prevEnv.RAZORPAY_KEY_SECRET === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevEnv.RAZORPAY_KEY_SECRET;
    if (prevEnv.RAZORPAY_WEBHOOK_SECRET === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevEnv.RAZORPAY_WEBHOOK_SECRET;
    if (prevEnv.ENABLE_B2B_BILLING === undefined) delete process.env.ENABLE_B2B_BILLING;
    else process.env.ENABLE_B2B_BILLING = prevEnv.ENABLE_B2B_BILLING;
  }
});
