import type { ConsentSnapshot } from '../utils/commsEngine.ts';

export interface EmailDispatchRequest {
  instituteId: string;
  toEmail: string;
  subject: string;
  templateKey: string;
  variables: Record<string, string>;
  guardianConsent?: ConsentSnapshot;
  isDisputedOrHold?: boolean;
  isTransactionalReceipt?: boolean;
  now?: Date;
}

export interface EmailDispatchResult {
  accepted: boolean;
  provider: 'ses_smtp_relay' | 'unconfigured';
  providerMessageId?: string;
  reason?: string;
}

export interface EmailAdapter {
  sendEmail(req: EmailDispatchRequest): Promise<EmailDispatchResult>;
}

export class DisabledEmailAdapter implements EmailAdapter {
  async sendEmail(_req: EmailDispatchRequest): Promise<EmailDispatchResult> {
    return {
      accepted: false,
      provider: 'unconfigured',
      reason: 'Outbound Email transport is disabled (ENABLE_MESSAGING_ADAPTER=false or domain unverified).',
    };
  }
}

export class ConfiguredEmailAdapter implements EmailAdapter {
  private readonly enabled: boolean;
  private readonly providerUrl: string;
  private readonly apiKey: string;
  private readonly fromDomain: string;
  private readonly fromAddress: string;
  private readonly dryRunTransport: boolean;

  constructor(options?: {
    enabled?: boolean;
    providerUrl?: string;
    apiKey?: string;
    fromDomain?: string;
    fromAddress?: string;
    dryRunTransport?: boolean;
  }) {
    this.enabled = options?.enabled ?? process.env.ENABLE_MESSAGING_ADAPTER === 'true';
    this.providerUrl = (options?.providerUrl ?? process.env.EMAIL_PROVIDER_API_URL ?? '').trim();
    this.apiKey = (options?.apiKey ?? process.env.EMAIL_PROVIDER_API_KEY ?? '').trim();
    this.fromDomain = (options?.fromDomain ?? process.env.VERIFIED_EMAIL_DOMAIN ?? '').trim().toLowerCase();
    this.fromAddress = (options?.fromAddress ?? process.env.EMAIL_FROM_ADDRESS ?? '').trim().toLowerCase();
    this.dryRunTransport = options?.dryRunTransport ?? process.env.EMAIL_SANDBOX_MODE === 'true';
  }

  private static istHour(date: Date): number {
    const istMinutes = (date.getUTCHours() * 60 + date.getUTCMinutes() + 330) % (24 * 60);
    return Math.floor(istMinutes / 60);
  }

  async sendEmail(req: EmailDispatchRequest): Promise<EmailDispatchResult> {
    if (!this.enabled) {
      return {
        accepted: false,
        provider: 'unconfigured',
        reason: 'Email dispatch disabled by feature flag (ENABLE_MESSAGING_ADAPTER=false).',
      };
    }

    if (!this.fromDomain || !this.fromAddress || !this.fromAddress.endsWith(`@${this.fromDomain}`)) {
      return {
        accepted: false,
        provider: 'unconfigured',
        reason: 'Sender domain SPF/DKIM verification missing (VERIFIED_EMAIL_DOMAIN / EMAIL_FROM_ADDRESS mismatch).',
      };
    }

    const email = req.toEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return {
        accepted: false,
        provider: 'ses_smtp_relay',
        reason: 'Invalid recipient email address.',
      };
    }

    if (req.isDisputedOrHold && !req.isTransactionalReceipt) {
      return {
        accepted: false,
        provider: 'ses_smtp_relay',
        reason: 'Suppressed: student fee account is under dispute or Principal hardship hold.',
      };
    }

    if (req.guardianConsent?.optOutChannels && req.guardianConsent.optOutChannels.length > 0 && !req.isTransactionalReceipt) {
      // Respect explicit communication opt-out unless issuing an essential payment receipt
      if (req.guardianConsent.optOutChannels.includes('SMS') && req.guardianConsent.optOutChannels.includes('WhatsApp')) {
        return {
          accepted: false,
          provider: 'ses_smtp_relay',
          reason: 'Suppressed: guardian has opted out of non-essential reminder outreach.',
        };
      }
    }

    const hour = ConfiguredEmailAdapter.istHour(req.now ?? new Date());
    if (!req.isTransactionalReceipt && (hour >= 21 || hour < 8)) {
      return {
        accepted: false,
        provider: 'ses_smtp_relay',
        reason: 'Blocked during EduYield quiet hours (21:00–07:59 IST).',
      };
    }

    if (this.dryRunTransport || !this.providerUrl || !this.apiKey) {
      if (!this.dryRunTransport && (!this.providerUrl || !this.apiKey)) {
        return {
          accepted: false,
          provider: 'unconfigured',
          reason: 'Missing EMAIL_PROVIDER_API_URL or EMAIL_PROVIDER_API_KEY for live email dispatch.',
        };
      }
      return {
        accepted: true,
        provider: 'ses_smtp_relay',
        providerMessageId: `sandbox-mail-${Date.now()}`,
        reason: 'Sandbox dry-run accepted (no external email transmitted).',
      };
    }

    try {
      const resp = await fetch(this.providerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          from: this.fromAddress,
          to: email,
          subject: req.subject.slice(0, 160),
          templateKey: req.templateKey,
          variables: req.variables,
          tags: { instituteId: req.instituteId },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) {
        return {
          accepted: false,
          provider: 'ses_smtp_relay',
          reason: `Email relay returned HTTP ${resp.status}`,
        };
      }
      const parsed = (await resp.json().catch(() => ({}))) as { id?: string; messageId?: string };
      return {
        accepted: true,
        provider: 'ses_smtp_relay',
        providerMessageId: parsed.id || parsed.messageId || `mail-${Date.now()}`,
      };
    } catch (err) {
      return {
        accepted: false,
        provider: 'ses_smtp_relay',
        reason: err instanceof Error ? err.message : 'Email provider request failed.',
      };
    }
  }
}
