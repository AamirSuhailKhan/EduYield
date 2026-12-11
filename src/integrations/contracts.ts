import { verifyHmacSha256Signature } from '../utils/serverSecurity.ts';
import { evaluateOutboundDispatch, type EvaluateOutboundDispatchParams } from '../utils/commsEngine.ts';
import { normalizeIndianMobile, type LeadStage } from '../utils/revenueLogic.ts';

/**
 * Epic 01 — Feature-flagged Payment Gateway adapter contract (Razorpay / Cashfree).
 * Direct institution settlement only; never handles card/UPI credentials or pooled custody.
 */
export interface HostedPaymentLinkRequest {
  instituteId: string;
  accountId: string;
  intentId: string;
  amountPaise: number;
  guardianName: string;
  guardianPhone: string;
  receiptReference: string;
}

export interface HostedPaymentLinkResult {
  provider: 'razorpay' | 'cashfree';
  providerLinkId: string;
  hostedUrl: string;
  expiresAt: string;
}

export interface PaymentGatewayAdapter {
  readonly providerName: 'razorpay' | 'cashfree';
  createHostedPaymentLink(req: HostedPaymentLinkRequest): Promise<HostedPaymentLinkResult>;
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): boolean;
}

export class DisabledPaymentGatewayAdapter implements PaymentGatewayAdapter {
  readonly providerName: 'razorpay' | 'cashfree';

  constructor(providerName: 'razorpay' | 'cashfree' = 'razorpay') {
    this.providerName = providerName;
  }

  async createHostedPaymentLink(): Promise<HostedPaymentLinkResult> {
    throw new Error(
      `Payment gateway integration (${this.providerName}) is disabled (ENABLE_PAYMENT_WEBHOOKS=false). Complete merchant KYC (LB-03) first.`,
    );
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): boolean {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
    if (process.env.ENABLE_PAYMENT_WEBHOOKS !== 'true' || !secret) return false;
    return verifyHmacSha256Signature({ rawBody, signatureHex: signatureHeader, secret });
  }
}

/**
 * Epic 02 — Unified Communication Adapter (WhatsApp Business BSP & TRAI DLT SMS).
 * Preserves commsEngine.ts fail-closed guardrails and enforces registered template IDs.
 */
export interface MessagingDispatchRequest {
  instituteId: string;
  recipientPhone: string;
  approvedTemplateId: string;
  dltEntityId?: string;
  evaluationInput: EvaluateOutboundDispatchParams;
}

export interface MessagingDispatchResult {
  accepted: boolean;
  providerMessageId: string;
  channel: 'WhatsApp' | 'SMS';
}

export interface MessagingAdapter {
  dispatchApprovedTemplate(req: MessagingDispatchRequest): Promise<MessagingDispatchResult>;
}

export class DisabledMessagingAdapter implements MessagingAdapter {
  async dispatchApprovedTemplate(req: MessagingDispatchRequest): Promise<MessagingDispatchResult> {
    if (process.env.ENABLE_MESSAGING_ADAPTER !== 'true') {
      throw new Error('Messaging adapter is disabled (ENABLE_MESSAGING_ADAPTER=false). Complete Meta BSP / TRAI DLT registration (LB-05).');
    }
    const check = evaluateOutboundDispatch(req.evaluationInput);
    if (!check.allowed) {
      throw new Error(`Outbound message blocked by policy engine: ${check.reasons.join(' ')}`);
    }
    if (!req.approvedTemplateId.trim()) {
      throw new Error('UNAPPROVED_TEMPLATE: Production dispatch requires a registered BSP / DLT template ID.');
    }
    throw new Error('Messaging provider transport not yet connected.');
  }
}

/**
 * Epic 03 — Telephony (Exotel / Knowlarity / MyOperator) and Meta Lead Ads Webhook Contracts.
 */
export interface InboundTelephonyLeadEvent {
  provider: 'exotel' | 'knowlarity' | 'myoperator';
  callSid: string;
  normalizedPhone: string;
  disposition: 'missed' | 'answered' | 'voicemail';
  receivedAt: string;
}

export interface TelephonyWebhookVerifier {
  verifyAndNormalize(params: {
    rawBody: Buffer;
    signatureHeader?: string;
    phoneRaw: string;
    callSid: string;
    disposition: InboundTelephonyLeadEvent['disposition'];
  }): InboundTelephonyLeadEvent;
}

export class DisabledTelephonyWebhookVerifier implements TelephonyWebhookVerifier {
  verifyAndNormalize(params: {
    rawBody: Buffer;
    signatureHeader?: string;
    phoneRaw: string;
    callSid: string;
    disposition: InboundTelephonyLeadEvent['disposition'];
  }): InboundTelephonyLeadEvent {
    if (process.env.ENABLE_TELEPHONY_WEBHOOKS !== 'true') {
      throw new Error('Telephony webhooks are disabled (ENABLE_TELEPHONY_WEBHOOKS=false).');
    }
    const secret = process.env.TELEPHONY_WEBHOOK_SECRET || '';
    if (!secret || !verifyHmacSha256Signature({ rawBody: params.rawBody, signatureHex: params.signatureHeader, secret })) {
      throw new Error('Invalid inbound telephony webhook signature.');
    }
    const normalized = normalizeIndianMobile(params.phoneRaw);
    if (!normalized) {
      throw new Error('Invalid Indian phone number in telephony webhook payload.');
    }
    return {
      provider: 'exotel',
      callSid: params.callSid,
      normalizedPhone: normalized,
      disposition: params.disposition,
      receivedAt: new Date().toISOString(),
    };
  }
}

/**
 * Epic 04 — Durable Job Queue (`pg-boss` recommendation) for Fee Reminders & Workflows.
 */
export interface QueuedJobOptions {
  singletonKey: string;
  retryLimit?: number;
  startAfterSeconds?: number;
}

export interface DurableJobQueue {
  enqueue<TPayload extends Record<string, unknown>>(
    queueName: 'fees.reminder.sweep' | 'workflows.rule.evaluate',
    payload: TPayload,
    options: QueuedJobOptions,
  ): Promise<{ jobId: string }>;
}

export class DisabledDurableJobQueue implements DurableJobQueue {
  async enqueue(): Promise<{ jobId: string }> {
    throw new Error('Durable job queue (pg-boss) is disabled (ENABLE_PG_BOSS_QUEUE=false).');
  }
}

/**
 * Epic 05 — Extended Admissions Lifecycle & Manager Approval Gate Contract.
 */
export type ExtendedLeadStage = LeadStage | 'Visit Scheduled' | 'Application Started' | 'Deferred -> Nurture';

export interface StageTransitionApprovalRequest {
  instituteId: string;
  leadId: string;
  fromStage: ExtendedLeadStage;
  toStage: ExtendedLeadStage;
  reason: string;
  requestedByUserId: string;
  approvedByManagerId?: string;
}

export function requiresManagerStageApproval(fromStage: ExtendedLeadStage, toStage: ExtendedLeadStage): boolean {
  const rank: Record<ExtendedLeadStage, number> = {
    New: 1,
    Contacted: 2,
    'Demo Booked': 3,
    'Visit Scheduled': 4,
    'Demo Attended': 5,
    'Application Started': 6,
    'Fee Discussion': 7,
    Admitted: 8,
    'Deferred -> Nurture': 7,
    Nurture: 7,
    Lost: 8,
  };
  return rank[toStage] < rank[fromStage] || fromStage === 'Admitted' || fromStage === 'Lost';
}

/**
 * Epic 06 — Server-Side Parent Receipt PDF Renderer Contract.
 */
export interface ReceiptPdfRenderInput {
  instituteName: string;
  receiptId: string;
  studentName: string;
  guardianName: string;
  amountPaise: number;
  reference: string;
  verifiedGateway: boolean;
  issuedAtIso: string;
}

export interface ReceiptPdfRenderer {
  renderOfficialReceiptPdf(input: ReceiptPdfRenderInput): Promise<Buffer>;
}

export class DisabledReceiptPdfRenderer implements ReceiptPdfRenderer {
  async renderOfficialReceiptPdf(): Promise<Buffer> {
    throw new Error('Server-side PDF receipt renderer is disabled (ENABLE_PDF_RECEIPTS=false).');
  }
}

/**
 * Epic 07 — B2B SaaS Billing & GST Design Contract (Design-Only until CA Sign-Off in LB-04).
 */
export interface B2BBillingQuoteInput {
  monthlyRetainerPaise: number;
  daysUsed: number;
  daysInPeriod: number;
}

export function computeProratedAmountPaiseDesignOnly(input: B2BBillingQuoteInput): number {
  if (process.env.ENABLE_B2B_BILLING !== 'true') {
    throw new Error('B2B invoice/billing generation is disabled until CA validates GST/TDS treatment (LB-04).');
  }
  if (input.daysInPeriod <= 0 || input.daysUsed < 0) throw new Error('Invalid billing period.');
  return Math.round((input.monthlyRetainerPaise * input.daysUsed) / input.daysInPeriod);
}

/**
 * Epic 08 — Customer-Approved Time-Limited Super Admin Impersonation Grant Contract.
 */
export interface SupportImpersonationGrant {
  grantId: string;
  instituteId: string;
  supportTicketId: string;
  approvedByOwnerUserId: string;
  grantedToSuperAdminUid: string;
  scope: 'read_only_diagnostics';
  expiresAtIso: string;
  revokedAtIso?: string;
}

export function isSupportImpersonationGrantActive(grant: SupportImpersonationGrant, nowMs = Date.now()): boolean {
  if (process.env.ENABLE_SUPPORT_IMPERSONATION !== 'true') return false;
  if (grant.revokedAtIso) return false;
  return Date.parse(grant.expiresAtIso) > nowMs;
}
