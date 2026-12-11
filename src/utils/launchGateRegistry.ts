import { randomUUID } from 'node:crypto';

export type LaunchBlockerId = 'LB-01' | 'LB-02' | 'LB-03' | 'LB-04' | 'LB-05' | 'LB-06' | 'LB-07';

export const LAUNCH_BLOCKER_IDS: readonly LaunchBlockerId[] = [
  'LB-01',
  'LB-02',
  'LB-03',
  'LB-04',
  'LB-05',
  'LB-06',
  'LB-07',
] as const;

export type LaunchGateStatus =
  | 'OPEN'
  | 'TECHNICAL_PREPARATION_IN_PROGRESS'
  | 'TECHNICALLY_PREPARED'
  | 'AWAITING_EXTERNAL_REVIEW'
  | 'EXTERNALLY_VERIFIED'
  | 'REJECTED'
  | 'EXPIRED';

export const LAUNCH_GATE_STATUSES: readonly LaunchGateStatus[] = [
  'OPEN',
  'TECHNICAL_PREPARATION_IN_PROGRESS',
  'TECHNICALLY_PREPARED',
  'AWAITING_EXTERNAL_REVIEW',
  'EXTERNALLY_VERIFIED',
  'REJECTED',
  'EXPIRED',
] as const;

export interface LaunchBlockerRecord {
  blockerId: LaunchBlockerId;
  category: string;
  description: string;
  responsibleOwner: string;
  requiredExternalAction: string;
  requiredTechnicalPreparation: string;
  dependencies: LaunchBlockerId[];
  evidenceReference: string;
  reviewer: string;
  reviewDateIso: string;
  expirationDateIso: string | null;
  status: LaunchGateStatus;
  remainingActions: string[];
  updatedAtIso: string;
  updatedBy: string;
}

export interface LaunchGateAuditEntry {
  id: string;
  blockerId: LaunchBlockerId;
  fromStatus: LaunchGateStatus;
  toStatus: LaunchGateStatus;
  changedByUserId: string;
  reviewer: string;
  evidenceReference: string;
  note: string;
  timestampIso: string;
}

export interface PublicLaunchGateSummary {
  blockerId: LaunchBlockerId;
  category: string;
  status: LaunchGateStatus;
  effectiveStatus: LaunchGateStatus;
  dependencies: LaunchBlockerId[];
  remainingActionsCount: number;
}

export interface ProductionSafetyGateEvaluation {
  evaluatedAtIso: string;
  environment: 'production' | 'non_production';
  dataClassification: 'synthetic' | 'live_customer';
  realStudentDataOnboardingAllowed: boolean;
  livePaymentsAllowed: boolean;
  livePaymentSandboxAllowed: boolean;
  liveMessagingAllowed: boolean;
  officialGstInvoicingAllowed: boolean;
  provisionalBillingDraftsAllowed: boolean;
  effectiveStatuses: Record<LaunchBlockerId, LaunchGateStatus>;
  blockingReasons: string[];
}

export function createDefaultLaunchGates(nowIso = new Date().toISOString()): LaunchBlockerRecord[] {
  return [
    {
      blockerId: 'LB-01',
      category: 'Legal & Privacy (DPDP Act 2023)',
      description:
        'Qualified DPDP counsel review and sign-off on MSA, DPA (Institution Fiduciary / EduYield Processor), Privacy Policy, Terms of Service, Guardian Consent for <18 students, Retention/Deletion schedules, Subprocessor Register, and DSAR procedures.',
      responsibleOwner: 'Founder + External Privacy Counsel (Unassigned)',
      requiredExternalAction:
        'Execute legal review, designate Grievance Officer, adopt verifiable parental consent mechanism for minors, and sign customer DPA templates.',
      requiredTechnicalPreparation:
        'Tenant/branch RBAC, consent opt-in/opt-out ledger, DSAR export/correction/anonymize endpoints, retention sweep dry-run, and live-data classification gate.',
      dependencies: ['LB-02'],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'TECHNICALLY_PREPARED',
      remainingActions: [
        'Appoint external Indian privacy counsel to review all 11 draft policies/agreements.',
        'Validate verifiable parental consent workflow for minor students (<18) under DPDP Section 9.',
        'Approve legal retention hierarchy (8-year statutory financial ledgers vs. unconverted lead purge).',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
    {
      blockerId: 'LB-02',
      category: 'Security, Backup & CERT-In Incident Readiness',
      description:
        'External security/incident sign-off on CERT-In 6-hour & DPDP breach notification SLAs, Grievance Officer escalation, off-site encrypted backup bucket, and timed production restore drills.',
      responsibleOwner: 'CTO / Security Lead + Designated Grievance Officer',
      requiredExternalAction:
        'Approve incident notification contacts/SLAs, provision off-site encrypted backup target, and sign off live staging penetration & restore verification.',
      requiredTechnicalPreparation:
        'PII-scrubbed TelemetryTracker, optional AES-256-GCM encrypted SHA-256 backups, alerting webhook support, W3C tracing, and documented RTO/RPO runbooks.',
      dependencies: [],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'TECHNICALLY_PREPARED',
      remainingActions: [
        'Provision production off-site encrypted storage (ASIA-SOUTH1 / Mumbai) and SENTRY_DSN + ERROR_ALERT_WEBHOOK_URL.',
        'Execute timed backup-restore verification against live Neon production clone.',
        'Complete CERT-In & DPDP escalation review with counsel.',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
    {
      blockerId: 'LB-03',
      category: 'Payment Gateway & Direct Institution Settlement (RBI)',
      description:
        'Authorized Razorpay or Cashfree merchant KYC per institution verifying direct settlement into the school/coaching bank account with zero EduYield pooled-funds custody.',
      responsibleOwner: 'Institution Authorized Signatory + Finance Ops Lead',
      requiredExternalAction:
        'Complete merchant KYC, verify institution bank settlement account, provision webhook secrets, and pass live sandbox test transaction + reconciliation.',
      requiredTechnicalPreparation:
        'Institution merchant config model, Razorpay/Cashfree hosted link adapters, raw-body HMAC webhook verifier, idempotent event store, UTR batch reconciliation, refund state tracking, and <4 KB PDF receipt.',
      dependencies: ['LB-01', 'LB-02'],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'TECHNICALLY_PREPARED',
      remainingActions: [
        'Complete merchant KYC for pilot school directly with Razorpay/Cashfree.',
        'Verify direct bank settlement (UTR) in sandbox before toggling PAYMENT_SANDBOX_MODE/ENABLE_PAYMENT_WEBHOOKS.',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
    {
      blockerId: 'LB-04',
      category: 'Tax, GST & TDS Validation (Chartered Accountant)',
      description:
        'Chartered Accountant validation of SaaS retainer vs. outcome-fee SAC codes, CGST/SGST vs. IGST invoicing rules, Section 194J/194C TDS handling, and credit note workflow before issuing tax invoices.',
      responsibleOwner: 'Chartered Accountant (Unassigned) + Founder',
      requiredExternalAction:
        'CA written sign-off on GST classification, TDS workflow, EduYield corporate GSTIN, and separation of school tuition ledgers from EduYield B2B revenue.',
      requiredTechnicalPreparation:
        'Integer-paise GST/TDS quote engine, provisional B2B invoice draft + credit note ledger, retainer + outcome line items, and formula-safe accounting CSV export.',
      dependencies: ['LB-01'],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'TECHNICALLY_PREPARED',
      remainingActions: [
        'Obtain CA written sign-off on SAC code, GSTIN registration status, and TDS credit note treatment.',
        'Keep ENABLE_B2B_BILLING=false for official invoices until verified.',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
    {
      blockerId: 'LB-05',
      category: 'Telecom, WhatsApp BSP & TRAI DLT Registration',
      description:
        'Meta Business Verification, official WhatsApp BSP onboarding with approved templates, TRAI DLT Principal Entity + sender headers + template IDs, and verified transactional email domain.',
      responsibleOwner: 'Operations Lead + Institution Admin',
      requiredExternalAction:
        'Complete Meta Business Verification, register TRAI DLT Principal Entity & template IDs, configure official BSP webhook secrets, and verify SPF/DKIM email sending domain.',
      requiredTechnicalPreparation:
        'WhatsApp BSP / DLT SMS / Email / Telephony contracts & adapters, fail-closed template ID + DLT Entity check, quiet hours (21:00–07:59 IST), opt-out webhook, Principal Hold suppression, and retry queue.',
      dependencies: ['LB-01'],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'TECHNICALLY_PREPARED',
      remainingActions: [
        'Complete Meta Business Verification and official BSP onboarding.',
        'Register TRAI DLT Principal Entity, headers, and bilingual Hindi/English template IDs.',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
    {
      blockerId: 'LB-06',
      category: 'Primary Market & Pricing Research Validation',
      description:
        'Supply missing EduYield Deep Research report or replace unvalidated TAM/competitor pricing assumptions with primary discovery interviews and mystery-shop admissions audits.',
      responsibleOwner: 'Founder / Product Lead',
      requiredExternalAction:
        'Conduct primary founder interviews with school/coaching decision-makers, run permission-based mystery-shop/admissions audits, and populate cited research register.',
      requiredTechnicalPreparation:
        'Structured questionnaires, competitor shell, pricing validation survey, audit templates, market sizing worksheet, and evidence register.',
      dependencies: [],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'OPEN',
      remainingActions: [
        'Attach primary discovery notes from >=10 Indian K-12 schools / coaching institutes.',
        'Complete permission-based admissions response-time baseline audits.',
        'Verify starter retainer/fee-desk pricing willingness to pay.',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
    {
      blockerId: 'LB-07',
      category: 'Controlled Commercial Pilot Execution',
      description:
        'Execute onboarding, signed pilot agreements, 30-day admissions/fee baselines, weekly reviews, and honest revenue attribution separating accelerated fee collection from incremental seat lift.',
      responsibleOwner: 'Founder + Customer Success Lead',
      requiredExternalAction:
        'Sign 30-day controlled pilot agreements after LB-01..LB-05 sign-off, record pre-pilot baselines, and complete first verified pilot exit review.',
      requiredTechnicalPreparation:
        'Pilot SOPs, onboarding checklist API, baseline & attribution separation engine (`impactEngine.ts`), weekly KPI reports, and exit criteria framework.',
      dependencies: ['LB-01', 'LB-02', 'LB-06'],
      evidenceReference: '',
      reviewer: '',
      reviewDateIso: '',
      expirationDateIso: null,
      status: 'OPEN',
      remainingActions: [
        'Clear LB-01 and LB-02 before ingesting real student/guardian pilot data.',
        'Execute first 30-day controlled pilot with signed baseline metrics.',
      ],
      updatedAtIso: nowIso,
      updatedBy: 'system:registry_init',
    },
  ];
}

export function effectiveLaunchGateStatus(gate: LaunchBlockerRecord, nowMs = Date.now()): LaunchGateStatus {
  if (gate.status !== 'EXTERNALLY_VERIFIED') return gate.status;
  if (gate.expirationDateIso) {
    const exp = Date.parse(gate.expirationDateIso);
    if (!Number.isFinite(exp) || exp <= nowMs) {
      return 'EXPIRED';
    }
  }
  return 'EXTERNALLY_VERIFIED';
}

export function transitionLaunchGate(params: {
  gates: Map<LaunchBlockerId, LaunchBlockerRecord>;
  auditTrail: LaunchGateAuditEntry[];
  blockerId: LaunchBlockerId;
  nextStatus: LaunchGateStatus;
  actorUserId: string;
  actorRole: string;
  actorMfaVerified: boolean;
  responsibleOwner?: string;
  reviewer?: string;
  evidenceReference?: string;
  reviewDateIso?: string;
  expirationDateIso?: string | null;
  remainingActions?: string[];
  note?: string;
  nowMs?: number;
}): { updated: LaunchBlockerRecord; auditEntry: LaunchGateAuditEntry } {
  const existing = params.gates.get(params.blockerId);
  if (!existing) {
    throw new Error(`Unknown launch blocker ID: ${params.blockerId}`);
  }
  if (params.actorRole !== 'EduYield Super Administrator') {
    throw new Error('Only an EduYield Super Administrator may update central launch gate states.');
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cleanReviewer = (params.reviewer ?? existing.reviewer).trim().slice(0, 160);
  const cleanEvidence = (params.evidenceReference ?? existing.evidenceReference).trim().slice(0, 300);
  const cleanReviewDate = (params.reviewDateIso ?? existing.reviewDateIso).trim();
  const cleanExpDate =
    params.expirationDateIso === undefined ? existing.expirationDateIso : params.expirationDateIso;

  if (params.nextStatus === 'EXTERNALLY_VERIFIED') {
    if (!params.actorMfaVerified) {
      throw new Error('MFA-verified session is required before confirming EXTERNALLY_VERIFIED status.');
    }
    if (!cleanReviewer || cleanReviewer.length < 3) {
      throw new Error('External verification requires a qualified reviewer name or firm reference.');
    }
    if (!cleanEvidence || cleanEvidence.length < 5) {
      throw new Error('External verification requires a non-empty evidence reference.');
    }
    if (!cleanReviewDate || !Number.isFinite(Date.parse(cleanReviewDate))) {
      throw new Error('External verification requires a valid ISO reviewDateIso.');
    }
    if (cleanExpDate) {
      const expMs = Date.parse(cleanExpDate);
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        throw new Error('External verification expirationDateIso must be a future date.');
      }
    }
    // Verify unmet dependencies cannot be skipped silently
    for (const depId of existing.dependencies) {
      const dep = params.gates.get(depId);
      if (!dep || effectiveLaunchGateStatus(dep, nowMs) !== 'EXTERNALLY_VERIFIED') {
        throw new Error(`Dependency ${depId} must reach EXTERNALLY_VERIFIED before verifying ${existing.blockerId}.`);
      }
    }
  }

  const fromStatus = effectiveLaunchGateStatus(existing, nowMs);
  const updated: LaunchBlockerRecord = {
    ...existing,
    responsibleOwner: (params.responsibleOwner ?? existing.responsibleOwner).trim().slice(0, 160),
    reviewer: cleanReviewer,
    evidenceReference: cleanEvidence,
    reviewDateIso: cleanReviewDate,
    expirationDateIso: cleanExpDate,
    status: params.nextStatus,
    remainingActions: params.remainingActions
      ? params.remainingActions.map((s) => s.trim()).filter(Boolean).slice(0, 20)
      : params.nextStatus === 'EXTERNALLY_VERIFIED'
        ? []
        : existing.remainingActions,
    updatedAtIso: nowIso,
    updatedBy: params.actorUserId,
  };

  params.gates.set(existing.blockerId, updated);
  const auditEntry: LaunchGateAuditEntry = {
    id: `lga-${randomUUID()}`,
    blockerId: existing.blockerId,
    fromStatus,
    toStatus: params.nextStatus,
    changedByUserId: params.actorUserId,
    reviewer: cleanReviewer,
    evidenceReference: cleanEvidence,
    note: (params.note || `Launch gate ${existing.blockerId} changed ${fromStatus} -> ${params.nextStatus}`).slice(
      0,
      300,
    ),
    timestampIso: nowIso,
  };
  params.auditTrail.unshift(auditEntry);
  if (params.auditTrail.length > 500) {
    params.auditTrail.length = 500;
  }

  return { updated, auditEntry };
}

export function sanitizeLaunchGatesForTenant(
  gates: LaunchBlockerRecord[],
  nowMs = Date.now(),
): PublicLaunchGateSummary[] {
  return gates.map((g) => ({
    blockerId: g.blockerId,
    category: g.category,
    status: g.status,
    effectiveStatus: effectiveLaunchGateStatus(g, nowMs),
    dependencies: [...g.dependencies],
    remainingActionsCount: g.remainingActions.length,
  }));
}

export function evaluateProductionSafetyGates(params: {
  gates: LaunchBlockerRecord[];
  env?: NodeJS.ProcessEnv;
  dataClassification?: 'synthetic' | 'live_customer';
  nowMs?: number;
}): ProductionSafetyGateEvaluation {
  const nowMs = params.nowMs ?? Date.now();
  const env = params.env ?? process.env;
  const isProd = env.NODE_ENV === 'production';
  const dataClassification = params.dataClassification ?? 'synthetic';

  const statusMap = {} as Record<LaunchBlockerId, LaunchGateStatus>;
  for (const id of LAUNCH_BLOCKER_IDS) {
    const rec = params.gates.find((g) => g.blockerId === id);
    statusMap[id] = rec ? effectiveLaunchGateStatus(rec, nowMs) : 'OPEN';
  }

  const realStudentDataOnboardingAllowed =
    statusMap['LB-01'] === 'EXTERNALLY_VERIFIED' && statusMap['LB-02'] === 'EXTERNALLY_VERIFIED';

  const webhooksFlag = env.ENABLE_PAYMENT_WEBHOOKS === 'true';
  const paymentSandboxFlag = env.PAYMENT_SANDBOX_MODE === 'true';
  const livePaymentsAllowed = webhooksFlag && statusMap['LB-03'] === 'EXTERNALLY_VERIFIED';
  const livePaymentSandboxAllowed = webhooksFlag && paymentSandboxFlag;

  const messagingFlag = env.ENABLE_MESSAGING_ADAPTER === 'true';
  const liveMessagingAllowed = messagingFlag && statusMap['LB-05'] === 'EXTERNALLY_VERIFIED';

  const billingFlag = env.ENABLE_B2B_BILLING === 'true';
  const billingSandboxFlag = env.BILLING_SANDBOX_MODE === 'true';
  const officialGstInvoicingAllowed = billingFlag && statusMap['LB-04'] === 'EXTERNALLY_VERIFIED';
  const provisionalBillingDraftsAllowed = billingFlag && (billingSandboxFlag || officialGstInvoicingAllowed);

  const blockingReasons: string[] = [];
  if (!realStudentDataOnboardingAllowed) {
    blockingReasons.push('Real customer/minor student data onboarding blocked until LB-01 and LB-02 reach EXTERNALLY_VERIFIED.');
  }
  if (!livePaymentsAllowed) {
    blockingReasons.push('Live institution payment settlement blocked until ENABLE_PAYMENT_WEBHOOKS=true and LB-03 is EXTERNALLY_VERIFIED.');
  }
  if (!liveMessagingAllowed) {
    blockingReasons.push('Live WhatsApp/SMS outbound dispatch blocked until ENABLE_MESSAGING_ADAPTER=true and LB-05 is EXTERNALLY_VERIFIED.');
  }
  if (!officialGstInvoicingAllowed) {
    blockingReasons.push('Official GST tax invoice issuance blocked until ENABLE_B2B_BILLING=true and LB-04 is EXTERNALLY_VERIFIED.');
  }

  return {
    evaluatedAtIso: new Date(nowMs).toISOString(),
    environment: isProd ? 'production' : 'non_production',
    dataClassification,
    realStudentDataOnboardingAllowed,
    livePaymentsAllowed,
    livePaymentSandboxAllowed,
    liveMessagingAllowed,
    officialGstInvoicingAllowed,
    provisionalBillingDraftsAllowed,
    effectiveStatuses: statusMap,
    blockingReasons,
  };
}
