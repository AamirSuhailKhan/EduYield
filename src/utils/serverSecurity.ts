import { createHmac, timingSafeEqual } from 'node:crypto';

export interface PiiScreenResult {
  hasPii: boolean;
  reasons: string[];
}

/**
 * Screens de-identified operator payloads before sending text to external AI providers.
 * Blocks phone numbers (10-12 digit Indian/international patterns), email addresses,
 * and 12-digit Aadhaar-formatted numeric identifiers.
 */
export function screenTextForPii(text: string): PiiScreenResult {
  const reasons: string[] = [];
  const normalized = text || '';

  // Match 10-digit Indian mobile numbers (starting 6-9) or +91 prefixed phone numbers
  const phoneRegex = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\b\d{10}\b/;
  if (phoneRegex.test(normalized)) {
    reasons.push('Contains a phone number pattern.');
  }

  // Match email addresses
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  if (emailRegex.test(normalized)) {
    reasons.push('Contains an email address.');
  }

  // Match 12-digit spaced/unspaced Aadhaar-like numeric IDs (avoid matching currency with ₹/Rs)
  const aadhaarRegex = /(?<![₹\d])\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b(?!\d)/;
  if (aadhaarRegex.test(normalized)) {
    reasons.push('Contains a 12-digit identifier pattern.');
  }

  return {
    hasPii: reasons.length > 0,
    reasons,
  };
}

/**
 * Redacts phone numbers, emails, and bearer tokens from operational log strings.
 */
export function redactLogText(input: string): string {
  return String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, '[REDACTED_PHONE]');
}

/**
 * Verifies an HMAC-SHA256 webhook signature (e.g., Razorpay X-Razorpay-Signature)
 * using constant-time buffer comparison. Never trusts unverified payloads.
 */
export function verifyHmacSha256Signature(params: {
  rawBody: string | Buffer;
  signatureHex: string | undefined;
  secret: string | undefined;
}): boolean {
  const { rawBody, signatureHex, secret } = params;
  if (!secret || !signatureHex) return false;
  const cleanedSig = signatureHex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanedSig)) return false;

  const expectedHex = createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(cleanedSig, 'hex');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export interface NormalizedPaymentWebhookEvent {
  provider: 'razorpay';
  eventId: string;
  eventType: string;
  paymentId: string;
  orderId: string | null;
  amountPaise: number;
  currency: string;
  status: 'captured' | 'authorized' | 'failed' | 'refunded' | 'unknown';
  idempotencyKey: string;
}

/**
 * Parses and normalizes a verified Razorpay webhook payload without trusting client state.
 */
export function parseRazorpayWebhookPayload(
  payload: unknown,
  headerEventId?: string,
): NormalizedPaymentWebhookEvent {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid webhook JSON payload.');
  }
  const obj = payload as Record<string, unknown>;
  const eventType = typeof obj.event === 'string' ? obj.event : '';
  const nested = obj.payload as Record<string, unknown> | undefined;
  const paymentWrapper = nested?.payment as Record<string, unknown> | undefined;
  const entity = paymentWrapper?.entity as Record<string, unknown> | undefined;

  if (!eventType || !entity || typeof entity.id !== 'string') {
    throw new Error('Missing required payment entity fields in webhook.');
  }

  const amountPaise = Number(entity.amount);
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new Error('Webhook payment amount must be a positive integer in paise.');
  }

  const currency = typeof entity.currency === 'string' ? entity.currency : 'INR';
  const rawStatus = typeof entity.status === 'string' ? entity.status : '';
  const status: NormalizedPaymentWebhookEvent['status'] =
    rawStatus === 'captured' || rawStatus === 'authorized' || rawStatus === 'failed' || rawStatus === 'refunded'
      ? rawStatus
      : 'unknown';

  const eventId = (headerEventId || '').trim() || `${eventType}:${entity.id}`;
  return {
    provider: 'razorpay',
    eventId,
    eventType,
    paymentId: entity.id,
    orderId: typeof entity.order_id === 'string' ? entity.order_id : null,
    amountPaise,
    currency,
    status,
    idempotencyKey: `razorpay:${eventId}`,
  };
}

/** Express `trust proxy` value. `true` is rejected because it trusts any client-supplied X-Forwarded-For. */
export type TrustProxySetting = false | number | 'loopback';

/**
 * Parses TRUST_PROXY. Behind a load balancer, req.ip is the balancer's address unless proxy
 * hops are declared, which would collapse users into one rate-limit bucket.
 * Accepts: unset/"false"/"0" (no proxy), "loopback", or integer hop counts 1..10.
 * Rejects "true", negative counts, wildcards, and arbitrary values.
 */
export function parseTrustProxy(raw: string | undefined): TrustProxySetting {
  const value = (raw || '').trim().toLowerCase();
  if (value === '' || value === 'false' || value === '0') return false;
  if (value === 'loopback') return 'loopback';
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    if (hops >= 1 && hops <= 10) return hops;
  }
  throw new Error(
    'Invalid TRUST_PROXY: use "false", "loopback", or a hop count (1-10). "true" is not allowed because clients can spoof X-Forwarded-For.',
  );
}

export interface RuntimeEnvSummary {
  port: number;
  aiEnabled: boolean;
  paymentWebhooksEnabled: boolean;
  superAdminConfigured: boolean;
  legacyFirestoreFallback: boolean;
  trustProxy: TrustProxySetting;
}

function isPlaceholderSecret(val: string | undefined): boolean {
  const s = (val || '').trim();
  if (!s) return true;
  return /^(MY_|YOUR_|REPLACE_|CHANGEME|<)/i.test(s) || s.includes('...');
}

/**
 * Validates server runtime configuration on startup (Directive §29) so enabled
 * sensitive gates fail fast rather than running with missing or placeholder secrets.
 */
export function validateServerEnvConfig(env: Record<string, string | undefined>): RuntimeEnvSummary {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid PORT: expected an integer between 1 and 65535.');
  }

  const aiEnabled = env.ENABLE_AI === 'true';
  if (aiEnabled) {
    if (isPlaceholderSecret(env.GEMINI_API_KEY) || !env.GEMINI_MODEL?.trim()) {
      throw new Error('ENABLE_AI=true requires valid non-placeholder GEMINI_API_KEY and GEMINI_MODEL.');
    }
  }

  const paymentWebhooksEnabled = env.ENABLE_PAYMENT_WEBHOOKS === 'true';
  if (paymentWebhooksEnabled) {
    const secret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (isPlaceholderSecret(secret) || secret.length < 16) {
      throw new Error(
        'ENABLE_PAYMENT_WEBHOOKS=true requires a valid non-placeholder RAZORPAY_WEBHOOK_SECRET (>= 16 chars).',
      );
    }
  }

  const superAdminConfigured = Boolean(
    env.EDUYIELD_SUPER_ADMIN_UIDS &&
      env.EDUYIELD_SUPER_ADMIN_UIDS.split(',')
        .map((s) => s.trim())
        .filter(Boolean).length > 0,
  );

  const legacyFirestoreFallback =
    env.LEGACY_FIRESTORE_FALLBACK === 'true' || env.VITE_LEGACY_FIRESTORE_FALLBACK === 'true';

  const trustProxy = parseTrustProxy(env.TRUST_PROXY);

  if (env.NODE_ENV === 'production') {
    resolveProductionPersistenceConfig(env);
  }

  return {
    port,
    aiEnabled,
    paymentWebhooksEnabled,
    superAdminConfigured,
    legacyFirestoreFallback,
    trustProxy,
  };
}

export interface PersistenceConfigSummary {
  mode: 'postgres' | 'file';
  databaseUrl?: string;
  allowFileFallback: boolean;
}

/**
 * Enforces B2 production persistence rules: NODE_ENV=production requires DATABASE_URL
 * unless ALLOW_FILE_PERSISTENCE=true is explicitly set for temporary debugging.
 */
export function resolveProductionPersistenceConfig(
  env: Record<string, string | undefined>,
): PersistenceConfigSummary {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (databaseUrl) {
    if (isPlaceholderSecret(databaseUrl) || !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
      throw new Error('DATABASE_URL must be a valid non-placeholder postgresql:// connection string.');
    }
    return {
      mode: 'postgres',
      databaseUrl,
      allowFileFallback: false,
    };
  }

  const allowFileFallback = env.ALLOW_FILE_PERSISTENCE === 'true';
  if (env.NODE_ENV === 'production' && !allowFileFallback) {
    throw new Error(
      'Production startup refused: DATABASE_URL is required in NODE_ENV=production unless ALLOW_FILE_PERSISTENCE=true is explicitly set.',
    );
  }

  return {
    mode: 'file',
    allowFileFallback,
  };
}

export interface PgPoolRuntimeConfig {
  connectionString: string;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  ssl: false | { rejectUnauthorized: boolean };
}

/**
 * Resolves bounded PostgreSQL pool configuration with explicit TLS verification controls
 * for managed cloud deployments (e.g. Cloud SQL / Neon / RDS in asia-south1).
 */
export function resolvePgPoolConfig(
  databaseUrl: string,
  env: Record<string, string | undefined>,
): PgPoolRuntimeConfig {
  const maxRaw = Number(env.PG_POOL_MAX || 10);
  const max = Number.isInteger(maxRaw) && maxRaw >= 1 && maxRaw <= 100 ? maxRaw : 10;
  const wantsSsl =
    env.DATABASE_SSL === 'true' || /[?&]sslmode=(require|verify-ca|verify-full)\b/i.test(databaseUrl);

  return {
    connectionString: databaseUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: wantsSsl
      ? { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }
      : false,
  };
}

/**
 * Validates an optional Sentry DSN so telemetry fails closed if misconfigured
 * and never transmits to non-HTTPS targets.
 */
export function validateSentryDsn(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || isPlaceholderSecret(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.username || !parsed.pathname || parsed.pathname === '/') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Verifies a Cloudflare Turnstile response token cleanly when ENABLE_PUBLIC_CAPTCHA=true.
 * Fails closed whenever captcha enforcement is enabled without a valid secret or token.
 */
export async function verifyPublicTurnstileToken(params: {
  token: string | undefined;
  remoteIp: string | undefined;
  secretKey?: string;
  enabled?: boolean;
  fetchFn?: typeof fetch;
}): Promise<{ ok: boolean; reason?: string }> {
  const isEnabled = params.enabled ?? process.env.ENABLE_PUBLIC_CAPTCHA === 'true';
  if (!isEnabled) return { ok: true };

  const secret = (params.secretKey ?? process.env.TURNSTILE_SECRET_KEY ?? '').trim();
  if (isPlaceholderSecret(secret)) {
    return { ok: false, reason: 'Public captcha enforcement enabled without TURNSTILE_SECRET_KEY.' };
  }
  const cleanToken = (params.token || '').trim();
  if (!cleanToken) {
    return { ok: false, reason: 'Complete the anti-spam verification check before submitting.' };
  }

  const fn = params.fetchFn ?? fetch;
  try {
    const body = new URLSearchParams({ secret, response: cleanToken });
    if (params.remoteIp) body.set('remoteip', params.remoteIp);
    const res = await fn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json().catch(() => ({}))) as { success?: boolean };
    if (!res.ok || !data.success) {
      return { ok: false, reason: 'Anti-spam verification failed. Please retry.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Anti-spam verification service temporarily unavailable.' };
  }
}
