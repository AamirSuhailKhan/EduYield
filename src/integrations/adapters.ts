import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  type HostedPaymentLinkRequest,
  type HostedPaymentLinkResult,
  type InboundTelephonyLeadEvent,
  type MessagingAdapter,
  type MessagingDispatchRequest,
  type MessagingDispatchResult,
  type PaymentGatewayAdapter,
  type TelephonyWebhookVerifier,
} from './contracts.ts';
import { evaluateOutboundDispatch } from '../utils/commsEngine.ts';
import { normalizeIndianMobile } from '../utils/revenueLogic.ts';
import { verifyHmacSha256Signature } from '../utils/serverSecurity.ts';

function hasConfiguredCredential(val: string | undefined): boolean {
  const clean = (val || '').trim();
  return Boolean(clean && !/^(MY_|YOUR_|REPLACE_|CHANGEME|<)/i.test(clean));
}

/**
 * Epic 01 — Official REST Payment Link adapter (Razorpay / Cashfree) gated on ENABLE_PAYMENT_WEBHOOKS=true
 * and merchant API credentials settling strictly into the school's own KYC-verified bank account.
 */
export class ConfiguredPaymentGatewayAdapter implements PaymentGatewayAdapter {
  readonly providerName: 'razorpay' | 'cashfree';
  private readonly fetchFn: typeof fetch;
  private readonly keyId: string;
  private readonly keySecret: string;

  constructor(options?: {
    provider?: 'razorpay' | 'cashfree';
    keyId?: string;
    keySecret?: string;
    fetchFn?: typeof fetch;
  }) {
    this.providerName = options?.provider ?? (process.env.PAYMENT_PROVIDER === 'cashfree' ? 'cashfree' : 'razorpay');
    this.keyId =
      options?.keyId ??
      (this.providerName === 'cashfree' ? process.env.CASHFREE_APP_ID : process.env.RAZORPAY_KEY_ID) ??
      '';
    this.keySecret =
      options?.keySecret ??
      (this.providerName === 'cashfree' ? process.env.CASHFREE_SECRET_KEY : process.env.RAZORPAY_KEY_SECRET) ??
      '';
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): boolean {
    const secret =
      this.providerName === 'cashfree'
        ? process.env.CASHFREE_WEBHOOK_SECRET || ''
        : process.env.RAZORPAY_WEBHOOK_SECRET || '';
    if (process.env.ENABLE_PAYMENT_WEBHOOKS !== 'true' || !secret) return false;
    return verifyHmacSha256Signature({ rawBody, signatureHex: signatureHeader, secret });
  }

  async createHostedPaymentLink(req: HostedPaymentLinkRequest): Promise<HostedPaymentLinkResult> {
    if (process.env.ENABLE_PAYMENT_WEBHOOKS !== 'true') {
      throw new Error(
        `Payment gateway (${this.providerName}) is disabled (ENABLE_PAYMENT_WEBHOOKS=false). Complete merchant KYC (LB-03) first.`,
      );
    }
    if (!hasConfiguredCredential(this.keyId) || !hasConfiguredCredential(this.keySecret)) {
      throw new Error(`Missing ${this.providerName} merchant API credentials.`);
    }
    const mobile = normalizeIndianMobile(req.guardianPhone);
    if (!mobile) {
      throw new Error('Valid 10-digit Indian guardian phone required for hosted payment link.');
    }
    if (!Number.isInteger(req.amountPaise) || req.amountPaise < 100) {
      throw new Error('Hosted payment link amount must be at least 100 paise (Rs. 1).');
    }

    const expiresUnix = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
    const expiresAt = new Date(expiresUnix * 1000).toISOString();

    if (this.providerName === 'razorpay') {
      const authHeader = `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`;
      const res = await this.fetchFn('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({
          amount: req.amountPaise,
          currency: 'INR',
          reference_id: req.receiptReference.slice(0, 40),
          description: `Tuition fee payment (${req.accountId})`,
          customer: { name: req.guardianName.slice(0, 100), contact: `+91${mobile}` },
          notify: { sms: false, email: false },
          expire_by: expiresUnix,
          notes: { instituteId: req.instituteId, accountId: req.accountId, intentId: req.intentId },
        }),
        signal: AbortSignal.timeout(10000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string; error?: { description?: string } };
      if (!res.ok || !json.id || !json.short_url) {
        throw new Error(json.error?.description || `Razorpay payment_links failed (${res.status}).`);
      }
      return {
        provider: 'razorpay',
        providerLinkId: json.id,
        hostedUrl: json.short_url,
        expiresAt,
      };
    }

    const res = await this.fetchFn('https://api.cashfree.com/pg/links', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2023-08-01',
        'x-client-id': this.keyId,
        'x-client-secret': this.keySecret,
      },
      body: JSON.stringify({
        link_id: req.receiptReference.slice(0, 50),
        link_amount: Number((req.amountPaise / 100).toFixed(2)),
        link_currency: 'INR',
        link_purpose: `Tuition fee payment (${req.accountId})`,
        customer_details: { customer_name: req.guardianName.slice(0, 100), customer_phone: mobile },
        link_expiry_time: expiresAt,
        link_notes: { instituteId: req.instituteId, accountId: req.accountId, intentId: req.intentId },
      }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => ({}))) as { link_id?: string; link_url?: string; message?: string };
    if (!res.ok || !json.link_id || !json.link_url) {
      throw new Error(json.message || `Cashfree links failed (${res.status}).`);
    }
    return {
      provider: 'cashfree',
      providerLinkId: json.link_id,
      hostedUrl: json.link_url,
      expiresAt,
    };
  }
}

/**
 * Epic 02 — Meta WhatsApp BSP & TRAI DLT SMS adapter passing strictly through commsEngine.ts
 * fail-closed guardrails (quiet hours IST, Principal Hold, consent/minor check, approved template ID).
 */
export class ConfiguredMessagingAdapter implements MessagingAdapter {
  private readonly fetchFn: typeof fetch;
  private readonly endpointUrl: string;
  private readonly apiKey: string;

  constructor(options?: { endpointUrl?: string; apiKey?: string; fetchFn?: typeof fetch }) {
    this.endpointUrl = options?.endpointUrl ?? process.env.MESSAGING_BSP_ENDPOINT ?? '';
    this.apiKey = options?.apiKey ?? process.env.MESSAGING_BSP_API_KEY ?? '';
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  async dispatchApprovedTemplate(req: MessagingDispatchRequest): Promise<MessagingDispatchResult> {
    if (process.env.ENABLE_MESSAGING_ADAPTER !== 'true') {
      throw new Error('Messaging adapter is disabled (ENABLE_MESSAGING_ADAPTER=false). Complete Meta BSP / TRAI DLT registration (LB-05).');
    }
    if (!hasConfiguredCredential(this.endpointUrl) || !hasConfiguredCredential(this.apiKey)) {
      throw new Error('MESSAGING_BSP_ENDPOINT and MESSAGING_BSP_API_KEY are required when ENABLE_MESSAGING_ADAPTER=true.');
    }
    if (!req.approvedTemplateId.trim()) {
      throw new Error('UNAPPROVED_TEMPLATE: Registered Meta BSP or TRAI DLT template ID is required.');
    }
    if (req.evaluationInput.channel === 'SMS' && !req.dltEntityId?.trim()) {
      throw new Error('DLT_ENTITY_REQUIRED: TRAI DLT Principal Entity ID is required for SMS dispatches.');
    }
    const mobile = normalizeIndianMobile(req.recipientPhone);
    if (!mobile) {
      throw new Error('Invalid Indian guardian mobile for template dispatch.');
    }

    const policy = evaluateOutboundDispatch({ ...req.evaluationInput, providerConfigured: true });
    if (!policy.policyPassed) {
      throw new Error(`Outbound message blocked by compliance guard: ${policy.reasons.join(' ')}`);
    }

    const channel = req.evaluationInput.channel === 'SMS' ? 'SMS' : 'WhatsApp';
    const res = await this.fetchFn(this.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        instituteId: req.instituteId,
        channel,
        to: `+91${mobile}`,
        templateId: req.approvedTemplateId.trim(),
        dltEntityId: req.dltEntityId?.trim(),
        renderedText: policy.renderedBody,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => ({}))) as { messageId?: string; id?: string; error?: string };
    if (!res.ok) {
      throw new Error(json.error || `Messaging provider error (${res.status}).`);
    }
    return {
      accepted: true,
      providerMessageId: json.messageId || json.id || `msg-${Date.now()}`,
      channel,
    };
  }
}

/**
 * Verifies Meta Graph X-Hub-Signature-256 (`sha256=<hex>`) using timingSafeEqual over raw bytes.
 */
export function verifyMetaHubSignature256(params: {
  rawBody: Buffer | string;
  headerValue: string | undefined;
  appSecret: string | undefined;
}): boolean {
  const { rawBody, headerValue, appSecret } = params;
  if (!appSecret || !headerValue || !headerValue.startsWith('sha256=')) return false;
  const sigHex = headerValue.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sigHex)) return false;
  const expectedHex = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(sigHex, 'hex'));
}

export class ConfiguredTelephonyWebhookVerifier implements TelephonyWebhookVerifier {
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
      callSid: params.callSid.slice(0, 80),
      normalizedPhone: normalized,
      disposition: params.disposition,
      receivedAt: new Date().toISOString(),
    };
  }
}
