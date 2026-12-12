import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { parseXlsxBufferToCsv } from '../utils/xlsxImport.ts';
import { attachTelemetryMiddleware, TelemetryTracker } from '../utils/telemetry.ts';
import { buildProductionCsp } from './csp.ts';
import { checkLeadIntakeFields } from '../utils/leadIntake.ts';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import {
  parseRazorpayWebhookPayload,
  parseTrustProxy,
  type TrustProxySetting,
  redactLogText,
  screenTextForPii,
  verifyHmacSha256Signature,
  verifyPublicTurnstileToken,
} from '../utils/serverSecurity.ts';
import {
  ConfiguredMessagingAdapter,
  ConfiguredPaymentGatewayAdapter,
  ConfiguredTelephonyWebhookVerifier,
  verifyMetaHubSignature256,
} from '../integrations/adapters.ts';
import { ConfiguredEmailAdapter } from '../integrations/emailAdapter.ts';
import {
  buildB2bCreditNoteDesignOnly,
  buildB2bInvoiceDraftDesignOnly,
  exportB2bAccountingCsv,
  type TdsSectionCode,
} from '../utils/b2bBillingEngine.ts';
import {
  createDefaultLaunchGates,
  evaluateProductionSafetyGates,
  LAUNCH_BLOCKER_IDS,
  LAUNCH_GATE_STATUSES,
  sanitizeLaunchGatesForTenant,
  transitionLaunchGate,
  type LaunchBlockerId,
  type LaunchGateStatus,
} from '../utils/launchGateRegistry.ts';
import { InMemoryDurableJobQueue, type DurableJobQueueBackend } from '../utils/durableJobQueue.ts';
import {
  buildProvisionalReportCardPdfBuffer,
  computeB2bGstQuoteDesignOnly,
  OfficialReceiptPdfRenderer,
} from '../utils/pdfReceipt.ts';
import type { AttendanceStatus, DayOfWeek, ErpStudentStatus } from '../utils/erpEngine.ts';
import type { AcademicEventType, ExpenseCategory, ExpensePaymentMode } from '../utils/accountingPayrollEngine.ts';
import { asPaise } from '../utils/pilotSafety.ts';
import {
  authorizeTenantAction,
  hasRolePermission,
  type AccessContext,
  type Permission,
  type PlatformOrTenantRole,
} from '../utils/rbac.ts';
import {
  DuplicateFeeAccountError,
  DuplicateLeadError,
  StageApprovalRequiredError,
  TenantDataStore,
  type InstituteLifecycleStatus,
} from '../utils/tenantEngine.ts';
import {
  InMemoryRateLimitStore,
  type RateLimitStore,
} from '../utils/rateLimiter.ts';
import type {
  FeeAccountRecord,
  Institute,
  LeadRecord,
  LeadStage,
  MessageTemplate,
  PaymentMode,
  ReconciliationStatus,
  TaskStatus,
  TimelineInteraction,
} from '../utils/revenueLogic.ts';

export type RequestWithRawBody = express.Request & { rawBody?: Buffer };
export type TokenVerifier = (bearerToken: string) => Promise<AccessContext>;

export interface AppOptions {
  store?: TenantDataStore;
  verifyToken?: TokenVerifier;
  enableAi?: boolean;
  geminiApiKey?: string;
  geminiModel?: string;
  enablePaymentWebhooks?: boolean;
  razorpayWebhookSecret?: string;
  superAdminUserIds?: string[];
  isProduction?: boolean;
  firebaseAuthDomain?: string;
  rateLimitStore?: RateLimitStore;
  durableJobQueue?: DurableJobQueueBackend;
  trustProxy?: TrustProxySetting;
  appCheckEnabled?: boolean;
  turnstileEnabled?: boolean;
  authEmulatorOrigin?: string;
  storageBackend?: 'postgres' | 'file' | 'memory';
  sentryDsn?: string;
  readinessCheck?: () => Promise<void>;
}

export function logSafeError(context: string, detail?: unknown) {
  const msg = detail instanceof Error ? detail.message : String(detail || '');
  console.error(JSON.stringify({ level: 'error', context, message: redactLogText(msg) }));
}

function paginateQuery<T>(
  allItems: T[],
  query: express.Request['query'],
): { items: T[]; total: number; limit: number; offset: number } {
  const rawLimit = query.limit;
  const rawOffset = query.offset;
  if (rawLimit === undefined && rawOffset === undefined) {
    return { items: allItems, total: allItems.length, limit: allItems.length, offset: 0 };
  }
  const parsedLimit = Number(rawLimit ?? 100);
  const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(500, Math.trunc(parsedLimit))) : 100;
  const parsedOffset = Number(rawOffset ?? 0);
  const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.trunc(parsedOffset)) : 0;
  return {
    items: allItems.slice(offset, offset + limit),
    total: allItems.length,
    limit,
    offset,
  };
}

function resolveAllowedBranches(queryBranchId: string | undefined, memberBranchIds: string[]): string[] | undefined {
  if (queryBranchId) return [queryBranchId];
  return memberBranchIds.length > 0 ? memberBranchIds : undefined;
}

function ensureBranchAccess(
  res: express.Response,
  memberBranchIds: string[],
  recordBranchId: string | undefined,
): boolean {
  if (memberBranchIds.length === 0) return true;
  if (!recordBranchId || !memberBranchIds.includes(recordBranchId)) {
    res.status(403).json({ error: 'Branch scope does not cover this record.' });
    return false;
  }
  return true;
}

function ensureFeeAccountBranchAccess(
  store: TenantDataStore,
  instituteId: string,
  accountId: string,
  res: express.Response,
): boolean {
  const acc = store.getFeeAccount(instituteId, accountId);
  if (!acc) return true; // Let domain method return explicit 400/not-found error cleanly
  const membership = res.locals.membership as { branchIds?: string[] } | undefined;
  return ensureBranchAccess(res, membership?.branchIds ?? [], acc.branchId);
}

export function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

/**
 * Default production/staging Firebase ID token verifier using Google Identity Toolkit.
 */
export async function verifyFirebaseBearerToken(bearer: string): Promise<AccessContext> {
  const apiKey = process.env.VITE_FIREBASE_API_KEY;
  const projectId = process.env.VITE_FIREBASE_PROJECT_ID;
  const rawEmulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  const emulatorHost =
    rawEmulatorHost && /^[a-zA-Z0-9.-]+:\d{1,5}$/.test(rawEmulatorHost) ? rawEmulatorHost : undefined;
  const effectiveApiKey = apiKey || (emulatorHost ? 'emulator-api-key' : '');
  if (!effectiveApiKey || !projectId) {
    throw Object.assign(new Error('Identity verification not configured.'), { statusCode: 503 });
  }
  const jwtParts = bearer.split('.');
  if (jwtParts.length !== 3) {
    throw Object.assign(new Error('Invalid session token format.'), { statusCode: 401 });
  }
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString()) as Record<string, unknown>;
  } catch {
    throw Object.assign(new Error('Invalid session token.'), { statusCode: 401 });
  }

  const lookupBaseUrl = emulatorHost
    ? `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:lookup`
    : 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
  const result = await fetch(`${lookupBaseUrl}?key=${encodeURIComponent(effectiveApiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: bearer }),
    signal: AbortSignal.timeout(8000),
  });
  if (!result.ok) {
    throw Object.assign(new Error('Invalid session.'), { statusCode: 401 });
  }
  const payload = (await result.json()) as {
    users?: Array<{ localId: string; email?: string; emailVerified: boolean; phoneNumber?: string; disabled?: boolean }>;
  };
  const user = payload.users?.[0];
  const signInProvider =
    claims.firebase && typeof claims.firebase === 'object' && 'sign_in_provider' in claims.firebase
      ? String((claims.firebase as { sign_in_provider?: unknown }).sign_in_provider || '')
      : '';
  const phoneAuthActive = process.env.ENABLE_PHONE_AUTH === 'true';
  const verifiedViaEmail = Boolean(user?.emailVerified);
  const verifiedViaPhone = Boolean(phoneAuthActive && signInProvider === 'phone' && user?.phoneNumber);
  if (
    !user ||
    (!verifiedViaEmail && !verifiedViaPhone) ||
    user.disabled ||
    claims.aud !== projectId ||
    claims.sub !== user.localId ||
    typeof claims.exp !== 'number' ||
    claims.exp <= Date.now() / 1000 ||
    claims.iss !== `https://securetoken.google.com/${projectId}`
  ) {
    throw Object.assign(new Error('Verified project account required.'), { statusCode: 403 });
  }

  return {
    userId: user.localId,
    email: user.email || String(claims.email || ''),
    emailVerified: true,
    mfaVerified: Boolean(
      claims.firebase &&
        typeof claims.firebase === 'object' &&
        'sign_in_second_factor' in claims.firebase,
    ),
  };
}

export function createApp(options: AppOptions = {}) {
  const store = options.store ?? new TenantDataStore();
  store.ensureLaunchGatesInitialized(createDefaultLaunchGates());
  const verifyToken = options.verifyToken ?? verifyFirebaseBearerToken;
  const isProd = options.isProduction ?? process.env.NODE_ENV === 'production';

  const app = express();
  const trustProxy = options.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY);
  if (trustProxy !== false) {
    app.set('trust proxy', trustProxy);
  }
  const limiterStore: RateLimitStore = options.rateLimitStore ?? new InMemoryRateLimitStore();
  const jobQueue: DurableJobQueueBackend = options.durableJobQueue ?? new InMemoryDurableJobQueue();
  const telemetry = new TelemetryTracker({
    sentryDsn: options.sentryDsn ?? process.env.SENTRY_DSN,
  });
  app.use(attachTelemetryMiddleware(telemetry));

  async function enforceRateLimit(
    res: express.Response,
    opts: { scope: string; key: string; windowMs: number; max: number; failClosed: boolean; message: string },
  ): Promise<boolean> {
    try {
      const hit = await limiterStore.hit(`${opts.scope}:${opts.key}`, opts.windowMs, opts.max);
      res.setHeader('X-RateLimit-Remaining', String(hit.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(hit.resetAt / 1000)));
      if (!hit.allowed) {
        res.setHeader('Retry-After', String(hit.retryAfterSec));
        res.status(429).json({ error: opts.message });
        return false;
      }
      return true;
    } catch (err) {
      logSafeError(`rate_limit_${opts.scope}`, err);
      if (opts.failClosed) {
        res.status(503).json({ error: 'Rate-limit protection temporarily unavailable. Please retry shortly.' });
        return false;
      }
      return true;
    }
  }
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf;
      },
    }),
  );

  app.disable('x-powered-by');
  const productionCsp = buildProductionCsp({
    firebaseAuthDomain: options.firebaseAuthDomain ?? process.env.VITE_FIREBASE_AUTH_DOMAIN,
    appCheckEnabled: options.appCheckEnabled ?? Boolean(process.env.VITE_FIREBASE_APP_CHECK_SITE_KEY?.trim()),
    turnstileEnabled:
      options.turnstileEnabled ??
      Boolean(process.env.VITE_TURNSTILE_SITE_KEY?.trim() || process.env.ENABLE_PUBLIC_CAPTCHA === 'true'),
    authEmulatorOrigin: options.authEmulatorOrigin ?? process.env.FIREBASE_AUTH_EMULATOR_HOST,
  });
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProd) {
      res.setHeader('Content-Security-Policy', productionCsp);
    }
    next();
  });

  const aiEnabled = () => {
    if (typeof options.enableAi === 'boolean') {
      return options.enableAi && Boolean(options.geminiApiKey ?? process.env.GEMINI_API_KEY) && Boolean(options.geminiModel ?? process.env.GEMINI_MODEL);
    }
    return (
      process.env.ENABLE_AI === 'true' &&
      Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL && process.env.VITE_FIREBASE_API_KEY && process.env.VITE_FIREBASE_PROJECT_ID)
    );
  };

  const webhooksEnabled = () => {
    const enabled = options.enablePaymentWebhooks ?? process.env.ENABLE_PAYMENT_WEBHOOKS === 'true';
    const secret = options.razorpayWebhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET;
    return Boolean(enabled && secret);
  };

  const persistenceMode = options.store ? 'configured' : 'memory';
  const storageBackend = options.storageBackend ?? (options.store ? 'file' : 'memory');

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'EduYield Revenue Desk API',
      environment: isProd ? 'production' : 'development',
      persistenceMode,
      storageBackend,
      aiEnabled: aiEnabled(),
      paymentWebhooksEnabled: webhooksEnabled(),
    });
  });

  app.get('/api/ready', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!options.readinessCheck) {
      res.json({
        ok: true,
        database: storageBackend,
        mode: persistenceMode,
      });
      return;
    }
    try {
      await options.readinessCheck();
      res.json({
        ok: true,
        database: 'connected',
        storageBackend,
      });
    } catch (err) {
      logSafeError('readiness_probe', err);
      res.status(503).json({
        ok: false,
        database: 'unavailable',
        error: 'Database readiness check failed.',
      });
    }
  });

  function resolveSafeOrigin(req: express.Request): string {
    const rawHost = String(req.header('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const rawProto = String(req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim().toLowerCase();
    const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
    if (!rawHost || !/^[a-zA-Z0-9.:-]+$/.test(rawHost)) return '';
    return `${proto}://${rawHost}`;
  }

  app.get('/robots.txt', (req, res) => {
    const origin = resolveSafeOrigin(req);
    const sitemapLine = origin ? `Sitemap: ${origin}/sitemap.xml` : 'Sitemap: /sitemap.xml';
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /workspace\n${sitemapLine}\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveSafeOrigin(req);
    const urls = [
      { loc: '/', freq: 'weekly', priority: '1.0' },
      { loc: '/welcome', freq: 'weekly', priority: '0.8' },
      { loc: '/security', freq: 'monthly', priority: '0.6' },
      { loc: '/privacy', freq: 'monthly', priority: '0.6' },
      { loc: '/terms', freq: 'monthly', priority: '0.6' },
      { loc: '/demo', freq: 'monthly', priority: '0.7' },
      { loc: '/pricing', freq: 'monthly', priority: '0.7' },
    ];
    const items = urls
      .map(
        (u) =>
          `  <url>\n    <loc>${origin}${u.loc}</loc>\n    <changefreq>${u.freq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
      )
      .join('\n');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`);
  });

  async function authenticateRequest(req: express.Request, res: express.Response): Promise<AccessContext | null> {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!bearer || bearer.length > 8192) {
      res.status(401).json({ error: 'Sign in required.' });
      return null;
    }
    try {
      const actor = await verifyToken(bearer);
      if (!actor?.userId || !actor.emailVerified) {
        res.status(403).json({ error: 'Verified account required.' });
        return null;
      }
      return actor;
    } catch (err) {
      const status =
        typeof err === 'object' && err && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 401;
      const message = err instanceof Error ? err.message : 'Authentication failed.';
      if (status >= 500) logSafeError('auth_verify', err);
      res.status(status).json({ error: status >= 500 ? 'Identity verification unavailable.' : message });
      return null;
    }
  }

  function requireTenantPermission(
    permission: Permission | ((req: express.Request) => Permission),
    opts?: { studentQueryKey?: string; studentBodyKey?: string; branchQueryKey?: string },
  ): express.RequestHandler {
    return async (req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await authenticateRequest(req, res);
      if (!actor) return;

      const instituteId = String(req.params.instituteId || '');
      const membership = store.getMembership(instituteId, actor.userId);
      const branchId = opts?.branchQueryKey ? String(req.query[opts.branchQueryKey] || '') || undefined : undefined;
      const studentId = opts?.studentQueryKey
        ? String(req.query[opts.studentQueryKey] || '') || undefined
        : opts?.studentBodyKey
          ? String((req.body as Record<string, unknown> | undefined)?.[opts.studentBodyKey] || '') || undefined
          : undefined;
      const resolvedPermission = typeof permission === 'function' ? permission(req) : permission;

      const authz = authorizeTenantAction({
        actor,
        instituteId,
        membership,
        permission: resolvedPermission,
        branchId,
        studentId,
      });

      if (!authz.allowed) {
        res.status(authz.statusCode).json({ error: authz.reason || 'Forbidden.' });
        return;
      }

      const accountStatus = store.getInstituteStatus(instituteId);
      if (accountStatus !== 'active' && req.method !== 'GET') {
        res.status(403).json({
          error: `Institution account is ${accountStatus}. Operational edits are paused; read & archive export routes remain active.`,
        });
        return;
      }

      res.locals.actor = actor;
      res.locals.membership = authz.membership;
      next();
    };
  }

  // --- Payment Webhooks (Disabled by default; HMAC-SHA256 verified + idempotent) ---
  app.post('/api/webhooks/razorpay', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const secret = options.razorpayWebhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET;
    const enabled = options.enablePaymentWebhooks ?? process.env.ENABLE_PAYMENT_WEBHOOKS === 'true';
    if (!enabled || !secret) {
      res.status(503).json({
        error: 'Payment webhooks are disabled. Complete provider onboarding and reconciliation persistence before enabling.',
      });
      return;
    }

    const rawBody = (req as RequestWithRawBody).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const signature = req.header('x-razorpay-signature');
    if (!verifyHmacSha256Signature({ rawBody, signatureHex: signature, secret })) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    try {
      const normalized = parseRazorpayWebhookPayload(req.body, req.header('x-razorpay-event-id'));
      const notes = ((req.body as Record<string, unknown>)?.payload as Record<string, unknown> | undefined)
        ?.payment as Record<string, unknown> | undefined;
      const entityNotes = (notes?.entity as Record<string, unknown> | undefined)?.notes as
        | Record<string, unknown>
        | undefined;
      const instituteId = typeof entityNotes?.instituteId === 'string' ? entityNotes.instituteId : '';
      const accountId = typeof entityNotes?.accountId === 'string' ? entityNotes.accountId : '';
      const intentId = typeof entityNotes?.intentId === 'string' ? entityNotes.intentId : undefined;

      let reconciledResult: { duplicate: boolean; receiptId?: string; intentStatus?: string } | null = null;
      if (instituteId && accountId && store.getInstitute(instituteId)) {
        const applied = store.applyWebhookPayment({ event: normalized, instituteId, accountId, intentId });
        reconciledResult = {
          duplicate: applied.duplicate,
          receiptId: applied.receipt?.id,
          intentStatus: applied.intent?.status,
        };
      }

      const unreconciledCapture = normalized.status === 'captured' && !reconciledResult;
      if (unreconciledCapture) {
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'webhook_captured_unreconciled',
            provider: normalized.provider,
            paymentId: normalized.paymentId,
            reason: 'missing_or_unknown_tenant_notes',
          }),
        );
      }

      res.status(202).json({
        accepted: true,
        reconciled: Boolean(reconciledResult?.receiptId),
        duplicate: Boolean(reconciledResult?.duplicate),
        intentStatus: reconciledResult?.intentStatus ?? null,
        reconciliationReason: unreconciledCapture ? 'missing_or_unknown_tenant_notes' : null,
        event: {
          provider: normalized.provider,
          idempotencyKey: normalized.idempotencyKey,
          eventType: normalized.eventType,
          paymentId: normalized.paymentId,
          status: normalized.status,
        },
      });
    } catch (err) {
      logSafeError('webhook_parse', err);
      res.status(400).json({ error: 'Invalid payment webhook payload.' });
    }
  });

  // --- Shared Rate-Limited Endpoints (InMemory dev / Postgres rate_limit_counters prod) ---
  app.use('/api/tenants', async (req, res, next) => {
    if (req.method === 'GET') {
      next();
      return;
    }
    const ok = await enforceRateLimit(res, {
      scope: 'tenant_write',
      key: req.ip || 'unknown',
      windowMs: 60000,
      max: 120,
      failClosed: false,
      message: 'Too many write requests. Slow down and retry shortly.',
    });
    if (!ok) return;
    next();
  });

  app.post('/api/public/demo-request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (cleanString(req.body?.websiteUrl, 80)) {
      res.status(400).json({ error: 'Invalid demo booking request.' });
      return;
    }
    const ok = await enforceRateLimit(res, {
      scope: 'public_demo',
      key: req.ip || 'unknown',
      windowMs: 600000,
      max: 5,
      failClosed: true,
      message: 'Too many demo requests from this network. Please retry shortly.',
    });
    if (!ok) return;

    const captcha = await verifyPublicTurnstileToken({
      token: typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined,
      remoteIp: req.ip,
    });
    if (!captcha.ok) {
      res.status(400).json({ error: captcha.reason || 'Anti-spam verification failed.' });
      return;
    }

    try {
      const created = store.submitPublicDemoRequest({
        contactName: cleanString(req.body?.contactName, 120),
        roleTitle: cleanString(req.body?.roleTitle, 80),
        institutionName: cleanString(req.body?.institutionName, 140),
        city: cleanString(req.body?.city, 80),
        segment: (['Coaching', 'School', 'Preschool', 'Skill Institute'].includes(req.body?.segment)
          ? req.body.segment
          : 'Coaching') as Institute['segment'],
        contactChannel: cleanString(req.body?.contactChannel, 160),
        monthlyEnquiries: cleanString(req.body?.monthlyEnquiries, 60),
        preferredDesk: (['admissions', 'fees', 'both'].includes(req.body?.preferredDesk)
          ? req.body.preferredDesk
          : 'both') as Institute['deskMode'],
        notes: cleanString(req.body?.notes, 500),
      });
      res.status(201).json({
        requestId: created.id,
        receivedAt: created.createdAt,
        message: 'Pilot demo enquiry recorded. EduYield onboarding team will reach out via official channels.',
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid demo request.' });
    }
  });

  // Public Institution Admission Enquiry Page & Lead Capture (Zero auth required; strictly rate-limited & tenant-checked)
  app.get('/api/public/enquire/:instituteId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const instituteId = cleanString(req.params.instituteId, 128);
    const inst = store.getInstitute(instituteId);
    if (!inst || store.getInstituteStatus(instituteId) !== 'active') {
      res.status(404).json({ error: 'Public enquiry form not available for this institute.' });
      return;
    }
    res.json({
      institute: {
        id: inst.id,
        name: inst.name,
        city: inst.city,
        segment: inst.segment,
      },
      branches: store.listBranches(instituteId).map((b) => ({ id: b.id, name: b.name, city: b.city })),
      courses: store.listCourses(instituteId).map((c) => ({ id: c.id, name: c.name, batchCode: c.batchCode })),
    });
  });

  app.post('/api/public/enquire/:instituteId', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const instituteId = cleanString(req.params.instituteId, 128);
    const inst = store.getInstitute(instituteId);
    if (!inst || store.getInstituteStatus(instituteId) !== 'active') {
      res.status(404).json({ error: 'Public enquiry form not available for this institute.' });
      return;
    }
    if (cleanString(req.body?.websiteUrl, 80)) {
      res.status(400).json({ error: 'Invalid enquiry payload.' });
      return;
    }
    const ok = await enforceRateLimit(res, {
      scope: 'public_enquire',
      key: `${req.ip || 'unknown'}:${instituteId}`,
      windowMs: 600000,
      max: 10,
      failClosed: true,
      message: 'Too many enquiries submitted recently. Please retry in a few minutes.',
    });
    if (!ok) return;

    const captcha = await verifyPublicTurnstileToken({
      token: typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined,
      remoteIp: req.ip,
    });
    if (!captcha.ok) {
      res.status(400).json({ error: captcha.reason || 'Anti-spam check failed.' });
      return;
    }

    const preferredLanguage = (['English', 'Hindi', 'Hinglish'].includes(String(req.body?.preferredLanguage))
      ? req.body.preferredLanguage
      : 'English') as 'English' | 'Hindi' | 'Hinglish';
    const requestedBranchId = cleanString(req.body?.branchId, 128);
    const validBranch = requestedBranchId
      ? store.listBranches(instituteId).find((b) => b.id === requestedBranchId)?.id
      : store.listBranches(instituteId)[0]?.id;

    try {
      const lead = store.addLead(
        {
          instituteId,
          ...(validBranch ? { branchId: validBranch } : {}),
          studentName: cleanString(req.body?.studentName, 120),
          guardianName: cleanString(req.body?.guardianName, 120),
          phone: cleanString(req.body?.phone, 24),
          courseInterest: cleanString(req.body?.courseInterest, 100) || 'General Admission',
          source: 'Walk-in QR',
          campaign: 'Public Admission Form',
          stage: 'New',
          temperature: 'Warm',
          decisionMaker: 'Parent',
          assignedTo: 'Counselor Desk',
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: inst.avgAdmissionValue || 45000,
          lostReason: null,
          preferredLanguage,
          lastNote: cleanString(req.body?.notes, 500) || 'Submitted via public admission enquiry link.',
        },
        'public:enquiry_form',
        'Public Form',
        { allowDuplicate: false },
      );
      res.status(201).json({
        ok: true,
        duplicate: false,
        reference: lead.id,
        message: `Thank you! Admission enquiry recorded cleanly for ${inst.name}.`,
      });
    } catch (err) {
      if (err instanceof DuplicateLeadError) {
        try {
          store.addInteractionNote({
            instituteId,
            entityId: err.existingLeadId,
            entityType: 'lead',
            channel: 'Audit',
            outcome: 'Follow-up inquiry received',
            summary: `Parent re-submitted enquiry via public form: ${cleanString(req.body?.notes, 200) || 'Requested callback'}.`,
            actorUserId: 'public:enquiry_form',
            actorRole: 'Public Form',
          });
        } catch {
          // Ignore follow-up note failures cleanly
        }
        res.status(200).json({
          ok: true,
          duplicate: true,
          reference: err.existingLeadId,
          message: `We already have an active enquiry for this mobile number with ${inst.name} — our counsellor will follow up shortly.`,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to submit enquiry.' });
    }
  });

  // --- Super Administrator Cross-Tenant Health Routes (MFA Verified + Explicit Allowlist Required) ---
  const superAdminSet = new Set(
    (
      options.superAdminUserIds ??
      (process.env.EDUYIELD_SUPER_ADMIN_UIDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  );

  async function requireSuperAdmin(req: express.Request, res: express.Response): Promise<AccessContext | null> {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await authenticateRequest(req, res);
    if (!actor) return null;
    if (!actor.mfaVerified) {
      res.status(403).json({ error: 'Multi-factor authentication required for Super Administrator access.' });
      return null;
    }
    const hasPlatformGrant =
      superAdminSet.has(actor.userId) ||
      store
        .listInstitutesForUser(actor.userId)
        .some((entry) => entry.membership.role === 'EduYield Super Administrator');
    if (!hasPlatformGrant) {
      res.status(403).json({ error: 'EduYield Super Administrator role required.' });
      return null;
    }
    return actor;
  }

  app.get('/api/admin/overview', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    res.json({
      summary: store.getPlatformAdminSummary(actor.userId),
      telemetry: telemetry.getSnapshot(),
    });
  });

  app.get('/api/admin/telemetry', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    res.json({
      telemetry: telemetry.getSnapshot(),
      recentErrors: telemetry.listRecentErrors(),
    });
  });

  app.get('/api/admin/demo-requests', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    res.json({ requests: store.listPublicDemoRequests() });
  });

  app.get('/api/admin/backups', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    res.json({ backups: store.listVerifiedBackups() });
  });

  app.post('/api/admin/backups', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    try {
      const backup = store.createVerifiedBackup(actor.userId, cleanString(req.body?.label, 32) || 'admin');
      res.status(201).json({ backup });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create verified backup.' });
    }
  });

  app.patch('/api/admin/institutes/:instituteId/status', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    try {
      const status = req.body?.status as InstituteLifecycleStatus;
      if (!['active', 'suspended', 'offboarding'].includes(status)) {
        res.status(400).json({ error: 'Invalid institute lifecycle status.' });
        return;
      }
      const updated = store.setInstituteStatus({
        instituteId: String(req.params.instituteId),
        status,
        reason: cleanString(req.body?.reason, 240),
        actorUserId: actor.userId,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update institute status.' });
    }
  });

  // --- Multi-Tenant Workspace, RBAC & Onboarding Routes ---
  app.get('/api/tenants', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    const institutes = store.listInstitutesForUser(actor.userId);
    const isPlatformSuperAdmin = Boolean(
      actor.mfaVerified &&
        (superAdminSet.has(actor.userId) ||
          institutes.some((entry) => entry.membership.role === 'EduYield Super Administrator')),
    );
    res.json({ institutes, isPlatformSuperAdmin });
  });

  app.post('/api/tenants', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    try {
      const created = store.createInstitute({
        ownerUserId: actor.userId,
        ownerEmail: actor.email,
        ownerName: cleanString(req.body?.ownerName, 120) || 'Owner',
        name: cleanString(req.body?.name, 140),
        city: cleanString(req.body?.city, 80),
        segment: (['Coaching', 'School', 'Preschool', 'Skill Institute'].includes(req.body?.segment)
          ? req.body.segment
          : 'Coaching') as Institute['segment'],
        deskMode: (['admissions', 'fees', 'both'].includes(req.body?.deskMode)
          ? req.body.deskMode
          : 'both') as Institute['deskMode'],
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid institute details.' });
    }
  });

  app.post('/api/invites/accept', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ok = await enforceRateLimit(res, {
      scope: 'invite_accept',
      key: req.ip || 'unknown',
      windowMs: 900000,
      max: 10,
      failClosed: true,
      message: 'Too many invitation verification attempts. Retry later.',
    });
    if (!ok) return;
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    try {
      const membership = store.acceptInvitation({
        rawToken: cleanString(req.body?.token, 120),
        userId: actor.userId,
        userEmail: actor.email,
        displayName: cleanString(req.body?.displayName, 120) || actor.email,
      });
      res.json({ membership });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to accept invitation.' });
    }
  });

  app.get('/api/tenants/:instituteId/workspace', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    const instituteId = String(req.params.instituteId || '');
    const membership = store.getMembership(instituteId, actor.userId);
    const primaryLinkedStudent = membership?.linkedStudentIds?.[0];
    const hasAccess =
      Boolean(membership) &&
      (authorizeTenantAction({ actor, instituteId, membership, permission: 'tenant:view' }).allowed ||
        (Boolean(primaryLinkedStudent) &&
          authorizeTenantAction({
            actor,
            instituteId,
            membership,
            permission: 'parent:self_view',
            studentId: primaryLinkedStudent,
          }).allowed));
    if (!membership || !hasAccess) {
      res.status(403).json({ error: 'Access denied for this institute workspace.' });
      return;
    }
    const institute = store.getInstitute(instituteId);
    if (!institute) {
      res.status(404).json({ error: 'Institute not found.' });
      return;
    }

    const canViewLeads = hasRolePermission(membership.role, 'leads:view');
    const canViewFees = hasRolePermission(membership.role, 'fees:view');
    const canWorkTasks = hasRolePermission(membership.role, 'tasks:work');
    const canViewStudents = hasRolePermission(membership.role, 'students:view');
    const canViewAcademics = hasRolePermission(membership.role, 'academics:view');
    const canViewOperations = hasRolePermission(membership.role, 'operations:view');
    const isParent = membership.role === 'Parent';
    const linkedStudentIds = membership.linkedStudentIds ?? [];
    const scopedBranches = membership.branchIds.length > 0 ? membership.branchIds : undefined;
    const moduleEntitlements = store.getModuleEntitlements(instituteId);

    const leads = canViewLeads ? store.listLeads(instituteId, scopedBranches) : [];
    const feeAccounts = canViewFees
      ? store.listFeeAccounts(instituteId, undefined, scopedBranches)
      : isParent
        ? store.listFeeAccounts(instituteId, linkedStudentIds)
        : [];
    const payments = canViewFees
      ? store.listReceipts(instituteId)
      : isParent
        ? store.listReceipts(instituteId).filter((r) => linkedStudentIds.includes(r.accountId))
        : [];
    const tasks = canWorkTasks
      ? store.listTasks(instituteId).filter((task) => (task.desk === 'fees' ? canViewFees : canViewLeads))
      : [];
    const visibleEntityIds = new Set<string>([
      ...leads.map((lead) => lead.id),
      ...feeAccounts.map((acc) => acc.id),
      ...(canWorkTasks && !isParent ? ['shift-handover'] : []),
    ]);
    const interactions = store
      .listInteractions(instituteId)
      .filter((item) => visibleEntityIds.has(item.entityId));
    const parentRequests = canViewFees
      ? store.listParentRequests(instituteId)
      : isParent
        ? store.listParentRequests(instituteId, linkedStudentIds)
        : [];
    const refunds = canViewFees
      ? store.listRefunds(instituteId)
      : isParent
        ? store.listRefunds(instituteId).filter((r) => linkedStudentIds.includes(r.accountId))
        : [];

    const parentAcademics = isParent ? store.getParentAcademicView(instituteId, linkedStudentIds) : null;

    res.json({
      institute,
      accountStatus: store.getInstituteStatus(instituteId),
      membership,
      moduleEntitlements,
      branches: isParent ? [] : store.listBranches(instituteId),
      sessions: isParent ? [] : store.listSessions(instituteId),
      leads,
      feeAccounts,
      tasks,
      interactions,
      payments,
      parentRequests,
      refunds,
      classesBatches:
        isParent ? [] : canViewAcademics || canViewStudents ? store.listClassesBatches(instituteId, scopedBranches) : [],
      erpStudents:
        isParent ? parentAcademics?.students ?? [] : canViewStudents ? store.listStudents(instituteId, scopedBranches) : [],
      attendanceSessions: isParent ? [] : canViewAcademics ? store.listAttendanceSessions(instituteId, scopedBranches) : [],
      timetableSlots: isParent ? parentAcademics?.timetableSlots ?? [] : canViewAcademics ? store.listTimetableSlots(instituteId) : [],
      substitutions: isParent ? [] : canViewAcademics ? store.listSubstitutions(instituteId) : [],
      homeworkAssignments: isParent ? parentAcademics?.homework ?? [] : canViewAcademics ? store.listHomework(instituteId) : [],
      examTerms:
        isParent
          ? (parentAcademics?.publishedReports ?? []).map((r) => r.term)
          : canViewAcademics
            ? store.listExamTerms(instituteId)
            : [],
      examMarks:
        isParent
          ? (parentAcademics?.publishedReports ?? []).map((r) => r.mark)
          : canViewAcademics
            ? store.listExamMarks(instituteId)
            : [],
      staffLeaves: isParent ? [] : canViewOperations ? store.listStaffLeaves(instituteId) : [],
      libraryBooks: isParent ? [] : canViewOperations ? store.listLibraryBooks(instituteId) : [],
      libraryLoans: isParent ? [] : canViewOperations ? store.listLibraryLoans(instituteId) : [],
      transportRoutes: isParent ? [] : canViewOperations ? store.listTransportRoutes(instituteId) : [],
      transportAllocations: isParent ? [] : canViewOperations ? store.listTransportAllocations(instituteId) : [],
      academicEvents: isParent
        ? (parentAcademics?.academicEvents ?? [])
        : canViewAcademics
          ? store.listAcademicEvents(instituteId)
          : [],
      expenses:
        !isParent && hasRolePermission(membership.role, 'accounting:view') ? store.listExpenses(instituteId) : [],
      accountingPeriodLocks:
        !isParent && hasRolePermission(membership.role, 'accounting:view')
          ? store.listAccountingPeriodLocks(instituteId)
          : [],
      trialBalance:
        !isParent && hasRolePermission(membership.role, 'accounting:view') ? store.getTrialBalance(instituteId) : null,
      payrollProfiles:
        !isParent && hasRolePermission(membership.role, 'payroll:view') ? store.listPayrollProfiles(instituteId) : [],
      payrollRuns:
        !isParent && hasRolePermission(membership.role, 'payroll:view') ? store.listPayrollRuns(instituteId) : [],
    });
  });

  app.get('/api/tenants/:instituteId/members', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ members: store.listMemberships(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/invites', requireTenantPermission('staff:invite'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: PlatformOrTenantRole };
      const { invitation, rawToken } = store.createInvitation({
        instituteId: String(req.params.instituteId),
        email: cleanString(req.body?.email, 200),
        role: req.body?.role as PlatformOrTenantRole,
        branchIds: Array.isArray(req.body?.branchIds) ? req.body.branchIds.slice(0, 50).map(String) : [],
        linkedStudentIds: Array.isArray(req.body?.linkedStudentIds)
          ? req.body.linkedStudentIds.slice(0, 20).map(String)
          : undefined,
        invitedBy: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          status: invitation.status,
          expiresAt: invitation.expiresAt,
        },
        inviteToken: rawToken,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid invitation.' });
    }
  });

  app.post('/api/tenants/:instituteId/members/:userId/revoke', requireTenantPermission('staff:revoke'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const updated = store.revokeMembership({
        instituteId: String(req.params.instituteId),
        targetUserId: String(req.params.userId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ membership: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to revoke membership.' });
    }
  });

  app.patch('/api/tenants/:instituteId/members/:userId', requireTenantPermission('staff:invite'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const updated = store.updateMembership({
        instituteId: String(req.params.instituteId),
        targetUserId: String(req.params.userId),
        role: req.body?.role as PlatformOrTenantRole,
        branchIds: Array.isArray(req.body?.branchIds) ? req.body.branchIds.slice(0, 50).map(String) : undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ membership: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update membership.' });
    }
  });

  app.get('/api/tenants/:instituteId/branches', requireTenantPermission('tenant:view'), (req, res) => {
    const id = String(req.params.instituteId);
    res.json({ branches: store.listBranches(id), sessions: store.listSessions(id) });
  });

  app.post('/api/tenants/:instituteId/branches', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const branch = store.addBranch({
        instituteId: String(req.params.instituteId),
        name: cleanString(req.body?.name, 100),
        city: cleanString(req.body?.city, 80),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ branch });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid branch.' });
    }
  });

  app.get('/api/tenants/:instituteId/sessions', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ sessions: store.listSessions(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/sessions', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const session = store.addAcademicSession({
        instituteId: String(req.params.instituteId),
        label: cleanString(req.body?.label, 40),
        startDate: cleanString(req.body?.startDate, 20),
        endDate: cleanString(req.body?.endDate, 20),
        setActive: req.body?.setActive !== false,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid academic session.' });
    }
  });

  app.patch('/api/tenants/:instituteId/sessions/:sessionId/activate', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const session = store.activateAcademicSession({
        instituteId: String(req.params.instituteId),
        sessionId: String(req.params.sessionId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ session, sessions: store.listSessions(String(req.params.instituteId)) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to switch active session.' });
    }
  });

  app.get('/api/tenants/:instituteId/leads', requireTenantPermission('leads:view', { branchQueryKey: 'branchId' }), (req, res) => {
    const membership = res.locals.membership as { branchIds: string[] };
    const branchQuery = cleanString(req.query.branchId, 64) || undefined;
    const allowedBranches = resolveAllowedBranches(branchQuery, membership.branchIds);
    const paged = paginateQuery(store.listLeads(String(req.params.instituteId), allowedBranches), req.query);
    res.json({ leads: paged.items, total: paged.total, limit: paged.limit, offset: paged.offset });
  });

  app.get('/api/tenants/:instituteId/leads/duplicates', requireTenantPermission('leads:view', { branchQueryKey: 'branchId' }), (req, res) => {
    const membership = res.locals.membership as { branchIds: string[] };
    const branchQuery = cleanString(req.query.branchId, 64) || undefined;
    const allowedBranches = resolveAllowedBranches(branchQuery, membership.branchIds);
    const duplicateGroups = store.listDuplicateLeadsReport(String(req.params.instituteId), allowedBranches);
    res.json({ duplicateGroups });
  });

  app.post('/api/tenants/:instituteId/leads', requireTenantPermission('leads:write'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const body = req.body as Partial<LeadRecord> & { allowDuplicate?: boolean; duplicateReason?: string };
      const requestedBranch = cleanString(body.branchId, 64) || (membership.branchIds.length === 1 ? membership.branchIds[0] : undefined);
      if (membership.branchIds.length > 0 && (!requestedBranch || !membership.branchIds.includes(requestedBranch))) {
        res.status(403).json({ error: 'Branch scope mismatch for this user membership.' });
        return;
      }
      const intake = checkLeadIntakeFields(body);
      if (!intake.ok) {
        res.status(400).json({ error: intake.error });
        return;
      }
      const lead = store.addLead(
        {
          instituteId: String(req.params.instituteId),
          ...(requestedBranch ? { branchId: requestedBranch } : {}),
          studentName: cleanString(body.studentName, 120),
          guardianName: cleanString(body.guardianName, 120),
          phone: cleanString(body.phone, 24),
          courseInterest: cleanString(body.courseInterest, 100),
          source: intake.source,
          campaign: cleanString(body.campaign, 120) || 'Direct',
          stage: 'New',
          temperature: intake.temperature,
          decisionMaker: intake.decisionMaker,
          assignedTo: cleanString(body.assignedTo, 80) || 'Owner',
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: intake.feeValue,
          lostReason: null,
          preferredLanguage: intake.preferredLanguage,
          lastNote: cleanString(body.lastNote, 600),
        },
        actor.userId,
        membership.role,
        {
          allowDuplicate: Boolean(body.allowDuplicate),
          duplicateReason: cleanString(body.duplicateReason, 240),
        },
      );
      res.status(201).json({ lead });
    } catch (err) {
      if (err instanceof DuplicateLeadError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          existingLeadId: err.existingLeadId,
          existingLeadName: err.existingLeadName,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid lead payload.' });
    }
  });

  app.patch('/api/tenants/:instituteId/leads/bulk-assign', requireTenantPermission('leads:write'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const leadIds = Array.isArray(req.body?.leadIds) ? req.body.leadIds.slice(0, 100).map(String) : [];
      const assigneeName = cleanString(req.body?.assigneeName, 80);
      const result = store.bulkAssignLeads({
        instituteId: String(req.params.instituteId),
        leadIds,
        assigneeName,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to bulk assign leads.' });
    }
  });

  app.patch('/api/tenants/:instituteId/leads/:leadId/stage', requireTenantPermission('leads:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      const leadId = String(req.params.leadId);
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const existingLead = store.getLead(instituteId, leadId);
      if (existingLead && !ensureBranchAccess(res, membership.branchIds, existingLead.branchId)) {
        return;
      }
      const lead = store.advanceLeadStage({
        instituteId,
        leadId,
        nextStage: req.body?.nextStage as LeadStage,
        note: cleanString(req.body?.note, 600),
        demoSlot: typeof req.body?.demoSlot === 'string' ? req.body.demoSlot : undefined,
        lostReason: typeof req.body?.lostReason === 'string' ? req.body.lostReason : undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ lead });
    } catch (err) {
      if (err instanceof StageApprovalRequiredError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          fromStage: err.fromStage,
          toStage: err.toStage,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to advance lead stage.' });
    }
  });

  // --- Epic 05: Manager Approval Requests for Stage Reversals / Reopens ---
  app.get('/api/tenants/:instituteId/stage-approval-requests', requireTenantPermission('leads:view'), (req, res) => {
    res.json({ requests: store.listStageApprovalRequests(String(req.params.instituteId)) });
  });

  app.post(
    '/api/tenants/:instituteId/leads/:leadId/stage-approval-request',
    requireTenantPermission('leads:write'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const leadId = String(req.params.leadId);
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string; branchIds: string[] };
        const existingLead = store.getLead(instituteId, leadId);
        if (existingLead && !ensureBranchAccess(res, membership.branchIds, existingLead.branchId)) {
          return;
        }
        const request = store.requestLeadStageApproval({
          instituteId,
          leadId,
          toStage: req.body?.toStage as LeadStage,
          reason: cleanString(req.body?.reason, 300),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json({ request });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create stage approval request.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/stage-approval-requests/:requestId/decide',
    requireTenantPermission('leads:approve'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
        const outcome = store.decideStageApprovalRequest({
          instituteId: String(req.params.instituteId),
          requestId: String(req.params.requestId),
          decision,
          decisionNote: typeof req.body?.decisionNote === 'string' ? cleanString(req.body.decisionNote, 300) : undefined,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json(outcome);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to decide stage approval request.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/fee-accounts', requireTenantPermission('fees:view', { branchQueryKey: 'branchId' }), (req, res) => {
    const id = String(req.params.instituteId);
    const membership = res.locals.membership as { branchIds: string[] };
    const branchQuery = cleanString(req.query.branchId, 64) || undefined;
    const allowedBranches = resolveAllowedBranches(branchQuery, membership.branchIds);
    const accounts = store.listFeeAccounts(id, undefined, allowedBranches);
    const visibleAccountIds = new Set(accounts.map((a) => a.id));
    const paged = paginateQuery(accounts, req.query);
    res.json({
      accounts: paged.items,
      receipts: allowedBranches
        ? store.listReceipts(id).filter((r) => visibleAccountIds.has(r.accountId))
        : store.listReceipts(id),
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
    });
  });

  app.post('/api/tenants/:instituteId/fee-accounts', requireTenantPermission('fees:write'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const body = req.body as Partial<FeeAccountRecord>;
      const requestedBranch = cleanString(body.branchId, 64) || (membership.branchIds.length === 1 ? membership.branchIds[0] : undefined);
      if (membership.branchIds.length > 0 && (!requestedBranch || !membership.branchIds.includes(requestedBranch))) {
        res.status(403).json({ error: 'Branch scope mismatch for this user membership.' });
        return;
      }
      const account = store.addFeeAccount(
        {
          instituteId: String(req.params.instituteId),
          ...(requestedBranch ? { branchId: requestedBranch } : {}),
          studentName: cleanString(body.studentName, 120),
          guardianName: cleanString(body.guardianName, 120),
          phone: cleanString(body.phone, 24),
          classBatch: cleanString(body.classBatch, 80),
          termLabel: cleanString(body.termLabel, 60) || 'Current Term',
          totalFee: Number(body.totalFee ?? 0),
          concessionAmount: Number(body.concessionAmount ?? 0),
          concessionReason: null,
          concessionApprover: null,
          paidAmount: Number(body.paidAmount ?? 0),
          dueDate: cleanString(body.dueDate, 20),
          daysOverdue: Number(body.daysOverdue ?? 0),
          paymentMode: body.paymentMode ?? 'UPI',
          reconciliationStatus: 'Pending',
          autoPayEnrolled: Boolean(body.autoPayEnrolled),
          holdSensitive: Boolean(body.holdSensitive),
          holdReason: null,
          promiseStatus: 'None',
          promiseDate: null,
          promiseAmount: null,
          preferredLanguage: body.preferredLanguage ?? 'Hindi',
          cadenceStage: 'Manual review',
          lastOutboundAt: null,
        },
        actor.userId,
        membership.role,
        {
          allowDuplicate: Boolean((req.body as { allowDuplicate?: unknown })?.allowDuplicate),
          duplicateReason: cleanString((req.body as { duplicateReason?: unknown })?.duplicateReason, 240),
        },
      );
      res.status(201).json({ account });
    } catch (err) {
      if (err instanceof DuplicateFeeAccountError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          existingAccountId: err.existingAccountId,
          existingStudentName: err.existingStudentName,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid fee account.' });
    }
  });

  app.post('/api/tenants/:instituteId/fee-accounts/:accountId/payments', requireTenantPermission('fees:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      const accountId = String(req.params.accountId);
      if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const result = store.recordPayment({
        instituteId,
        accountId,
        amount: Number(req.body?.amount),
        mode: (req.body?.mode ?? 'UPI') as PaymentMode,
        reference: cleanString(req.body?.reference, 100),
        source: 'manual',
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Payment error.' });
    }
  });

  app.post(
    '/api/tenants/:instituteId/fee-accounts/:accountId/concessions',
    requireTenantPermission('fees:concession_approve'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const account = store.approveConcession({
          instituteId,
          accountId,
          concessionAmount: Number(req.body?.amount),
          reason: cleanString(req.body?.reason, 160),
          approver: cleanString(req.body?.approver, 80) || actor.email,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ account });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Concession error.' });
      }
    },
  );

  app.patch(
    '/api/tenants/:instituteId/fee-accounts/:accountId/hold',
    requireTenantPermission((req) => (req.body?.holdSensitive === false ? 'hold:release' : 'hold:enable')),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const account = store.toggleFeeHold({
          instituteId,
          accountId,
          holdSensitive: Boolean(req.body?.holdSensitive),
          reason: cleanString(req.body?.reason, 240),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ account });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Hold update error.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/fee-accounts/:accountId/promise',
    requireTenantPermission('fees:write'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const account = store.logFeePromise({
          instituteId,
          accountId,
          amount: Number(req.body?.amount),
          promiseDate: cleanString(req.body?.promiseDate, 20),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ account });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Promise-to-Pay error.' });
      }
    },
  );

  app.patch(
    '/api/tenants/:instituteId/fee-accounts/:accountId/reconciliation',
    requireTenantPermission('fees:reconcile'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const account = store.updateReconciliationStatus({
          instituteId,
          accountId,
          status: (['Matched', 'Pending', 'Mismatch'].includes(req.body?.status)
            ? req.body.status
            : 'Pending') as ReconciliationStatus,
          note: cleanString(req.body?.note, 240),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ account });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Reconciliation update error.' });
      }
    },
  );

  app.post(
    '/api/imports/parse-xlsx',
    express.raw({
      type: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/octet-stream',
      ],
      limit: '2mb',
    }),
    async (req, res) => {
      const ok = await enforceRateLimit(res, {
        scope: 'xlsx_parse',
        key: req.ip || 'unknown',
        windowMs: 15 * 60 * 1000,
        max: 30,
        failClosed: false,
        message: 'Too many workbook upload conversions. Please retry in a few minutes.',
      });
      if (!ok) return;
      try {
        if (!Buffer.isBuffer(req.body)) {
          res.status(400).json({ error: 'Send raw .xlsx file bytes with application/vnd.openxmlformats-officedocument.spreadsheetml.sheet content type.' });
          return;
        }
        const parsed = parseXlsxBufferToCsv(req.body);
        res.json(parsed);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse .xlsx workbook.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/imports', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ jobs: store.listImportJobs(String(req.params.instituteId)) });
  });

  app.post(
    '/api/tenants/:instituteId/imports',
    requireTenantPermission((req) => (req.body?.mode === 'fees' ? 'fees:write' : 'leads:write')),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const requestedClassification =
          req.body?.dataClassification === 'live_customer' ? 'live_customer' : store.getDataClassification(instituteId);
        const safety = evaluateProductionSafetyGates({
          gates: store.listLaunchGates(),
          dataClassification: requestedClassification,
        });
        if (requestedClassification === 'live_customer' && !safety.realStudentDataOnboardingAllowed) {
          res.status(403).json({
            error:
              'Real customer/minor student data onboarding is blocked until LB-01 (DPDP Legal Review) and LB-02 (Security/Incident Readiness) reach EXTERNALLY_VERIFIED.',
            code: 'LAUNCH_GATE_BLOCKED',
            blockers: ['LB-01', 'LB-02'],
            safetyGates: safety,
          });
          return;
        }
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const job = store.importCsvBatch({
          instituteId,
          mode: req.body?.mode === 'fees' ? 'fees' : 'leads',
          csvText: typeof req.body?.csvText === 'string' ? req.body.csvText : '',
          avgAdmissionValue: Number(req.body?.avgAdmissionValue ?? 0),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json({ job });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'CSV import failed.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/imports/:jobId/rollback',
    requireTenantPermission('tenant:manage'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const job = store.rollbackImportJob({
          instituteId: String(req.params.instituteId),
          jobId: String(req.params.jobId),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ job });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/tasks', requireTenantPermission('tasks:work'), (req, res) => {
    res.json({ tasks: store.listTasks(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/tasks', requireTenantPermission('tasks:work'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const task = store.createManualTask({
        instituteId: String(req.params.instituteId),
        desk: req.body?.desk === 'fees' ? 'fees' : 'admissions',
        entityId: typeof req.body?.entityId === 'string' ? req.body.entityId : undefined,
        studentName: cleanString(req.body?.studentName, 120),
        contactName: cleanString(req.body?.contactName, 120),
        phone: cleanString(req.body?.phone, 24),
        title: cleanString(req.body?.title, 140),
        channel: (['Call', 'WhatsApp', 'SMS', 'Principal Review'].includes(req.body?.channel)
          ? req.body.channel
          : 'Call') as 'Call' | 'WhatsApp' | 'SMS' | 'Principal Review',
        priority: (['Urgent', 'High', 'Normal'].includes(req.body?.priority)
          ? req.body.priority
          : 'High') as 'Urgent' | 'High' | 'Normal',
        assignee: cleanString(req.body?.assignee, 80) || undefined,
        dueAt: cleanString(req.body?.dueAt, 40) || undefined,
        slaMinutes: req.body?.slaMinutes !== undefined ? Number(req.body.slaMinutes) : undefined,
        preferredLanguage: (['English', 'Hindi', 'Hinglish'].includes(req.body?.preferredLanguage)
          ? req.body.preferredLanguage
          : 'Hindi') as 'English' | 'Hindi' | 'Hinglish',
        notes: cleanString(req.body?.notes, 600) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ task });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create task.' });
    }
  });

  app.post('/api/tenants/:instituteId/handovers', requireTenantPermission('tasks:work'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const interaction = store.logShiftHandover({
        instituteId: String(req.params.instituteId),
        summary: cleanString(req.body?.summary, 600),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ handover: interaction });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to log shift handover.' });
    }
  });

  app.post(
    '/api/tenants/:instituteId/tasks/generate-fee-reviews',
    requireTenantPermission('tasks:work'),
    (req, res) => {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const generated = store.generateFeeReviewTasks({
        instituteId: String(req.params.instituteId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ generatedCount: generated.length, tasks: generated });
    },
  );

  app.patch(
    '/api/tenants/:instituteId/tasks/:taskId/complete',
    requireTenantPermission('tasks:work'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const task = store.completeTask({
          instituteId: String(req.params.instituteId),
          taskId: String(req.params.taskId),
          status: (['Pending', 'Completed', 'Escalated'].includes(req.body?.status)
            ? req.body.status
            : 'Completed') as TaskStatus,
          outcome: cleanString(req.body?.outcome, 120),
          notes: cleanString(req.body?.notes, 600),
          flagHold: Boolean(req.body?.flagHold),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ task });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Task completion failed.' });
      }
    },
  );

  app.get(
    '/api/tenants/:instituteId/parent/summary',
    requireTenantPermission('parent:self_view', { studentQueryKey: 'studentId' }),
    (req, res) => {
      const id = String(req.params.instituteId);
      const studentId = String(req.query.studentId || '');
      const accounts = store.listFeeAccounts(id, [studentId]);
      const receipts = store.listReceipts(id).filter((r) => r.accountId === studentId);
      const requests = store.listParentRequests(id, [studentId]);
      const preferences = accounts[0] ? store.getParentCommunicationPreferences(id, studentId) : null;
      const installments = accounts[0] ? store.getInstallmentScheduleForAccount(id, studentId) : null;
      const academics = store.getParentAcademicView(id, [studentId]);
      res.json({ accounts, receipts, requests, preferences, installments, academics });
    },
  );

  app.get(
    '/api/tenants/:instituteId/parent/preferences',
    requireTenantPermission('parent:self_view', { studentQueryKey: 'studentId' }),
    (req, res) => {
      try {
        const preferences = store.getParentCommunicationPreferences(
          String(req.params.instituteId),
          String(req.query.studentId || ''),
        );
        res.json({ preferences });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to read preferences.' });
      }
    },
  );

  app.put(
    '/api/tenants/:instituteId/parent/preferences',
    requireTenantPermission('parent:dispute_request', { studentBodyKey: 'studentAccountId' }),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const preferences = store.updateParentCommunicationPreferences({
          instituteId: String(req.params.instituteId),
          studentAccountId: cleanString(req.body?.studentAccountId, 128),
          whatsappOptIn: Boolean(req.body?.whatsappOptIn),
          smsOptIn: Boolean(req.body?.smsOptIn),
          voiceOptIn: Boolean(req.body?.voiceOptIn),
          actorUserId: actor.userId,
        });
        res.json({ preferences });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save preferences.' });
      }
    },
  );

  app.get(
    '/api/tenants/:instituteId/fee-accounts/:accountId/installments',
    requireTenantPermission('fees:view'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const result = store.getInstallmentScheduleForAccount(instituteId, accountId);
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to load installment plan.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/fee-accounts/:accountId/installments',
    requireTenantPermission('fees:write'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const result = store.saveInstallmentPlan({
          instituteId,
          accountId,
          count: Number(req.body?.count),
          startDate: cleanString(req.body?.startDate, 20),
          intervalDays: Number(req.body?.intervalDays ?? 30),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save installment plan.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/export-archive', requireTenantPermission('tenant:export'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const archive = store.exportInstitutionArchive({
        instituteId: String(req.params.instituteId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(archive);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to export institution archive.' });
    }
  });

  app.get('/api/tenants/:instituteId/payment-intents', requireTenantPermission('fees:view'), (req, res) => {
    res.json({ intents: store.listPaymentIntents(String(req.params.instituteId)) });
  });

  app.post(
    '/api/tenants/:instituteId/fee-accounts/:accountId/payment-intents',
    requireTenantPermission('fees:write'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const intent = store.createPaymentIntent({
          instituteId,
          accountId,
          amount: Number(req.body?.amount),
          providerConfigured: webhooksEnabled(),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json({ intent });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to initiate payment intent.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/onboarding', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ onboarding: store.getOnboardingChecklist(String(req.params.instituteId)) });
  });

  app.put('/api/tenants/:instituteId/onboarding', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const expectedVersion = Number(req.body?.expectedVersion);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
        res.status(400).json({ error: 'expectedVersion must be a non-negative integer.' });
        return;
      }
      const rawItems = req.body?.items;
      if (!rawItems || typeof rawItems !== 'object' || Array.isArray(rawItems)) {
        res.status(400).json({ error: 'items must be a key/boolean map.' });
        return;
      }
      const items: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(rawItems as Record<string, unknown>)) {
        items[k] = Boolean(v);
      }
      const onboarding = store.saveOnboardingChecklist({
        instituteId: String(req.params.instituteId),
        expectedVersion,
        items,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ onboarding });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err && (err as { statusCode?: unknown }).statusCode === 409) {
        const conflictErr = err as Error & { currentVersion?: number; expectedVersion?: number };
        res.status(409).json({
          error: conflictErr.message,
          code: 'ONBOARDING_VERSION_CONFLICT',
          currentVersion: conflictErr.currentVersion ?? null,
          expectedVersion: conflictErr.expectedVersion ?? null,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save onboarding checklist.' });
    }
  });

  app.get('/api/tenants/:instituteId/courses', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ courses: store.listCourses(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/courses', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const course = store.addCourse({
        instituteId: String(req.params.instituteId),
        name: cleanString(req.body?.name, 120),
        batchCode: cleanString(req.body?.batchCode, 60),
        annualFeeInr: Number(req.body?.annualFeeInr ?? 0),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ course });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create course.' });
    }
  });

  app.post(
    '/api/tenants/:instituteId/privacy/retention-sweep',
    requireTenantPermission((req) => (req.body?.dryRun === false ? 'dsar:delete' : 'dsar:export')),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const result = store.runRetentionSweep({
          instituteId: String(req.params.instituteId),
          olderThanDays: Number(req.body?.olderThanDays ?? 180),
          dryRun: req.body?.dryRun !== false,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to run retention sweep.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/parent/requests',
    requireTenantPermission('parent:dispute_request', { studentBodyKey: 'studentAccountId' }),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const request = store.createParentRequest({
          instituteId: String(req.params.instituteId),
          studentAccountId: cleanString(req.body?.studentAccountId, 128),
          type: (['callback', 'payment_plan', 'dispute', 'assistance'].includes(req.body?.type)
            ? req.body.type
            : 'assistance') as 'callback' | 'payment_plan' | 'dispute' | 'assistance',
          message: cleanString(req.body?.message, 600),
          actorUserId: actor.userId,
        });
        res.status(201).json({ request });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to submit request.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/parent/requests', requireTenantPermission('fees:view'), (req, res) => {
    res.json({ requests: store.listParentRequests(String(req.params.instituteId)) });
  });

  app.patch(
    '/api/tenants/:instituteId/parent/requests/:requestId',
    requireTenantPermission('fees:write'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const request = store.resolveParentRequest({
          instituteId: String(req.params.instituteId),
          requestId: String(req.params.requestId),
          resolutionNote: cleanString(req.body?.resolutionNote, 400),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ request });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to resolve parent request.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/fee-accounts/:accountId/refunds',
    requireTenantPermission('fees:refund_approve'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const accountId = String(req.params.accountId);
        if (!ensureFeeAccountBranchAccess(store, instituteId, accountId, res)) return;
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const result = store.recordRefund({
          instituteId,
          accountId,
          amount: Number(req.body?.amount),
          reason: cleanString(req.body?.reason, 200),
          reference: cleanString(req.body?.reference, 80),
          approvedBy: cleanString(req.body?.approvedBy, 80) || actor.email,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Refund error.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/consent', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ consents: store.listConsents(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/consent', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const record = store.upsertConsent({
        instituteId: String(req.params.instituteId),
        guardianPhone: cleanString(req.body?.guardianPhone, 24),
        guardianName: cleanString(req.body?.guardianName, 120),
        whatsappOptIn: Boolean(req.body?.whatsappOptIn),
        smsOptIn: Boolean(req.body?.smsOptIn),
        voiceOptIn: Boolean(req.body?.voiceOptIn),
        guardianVerifiedForMinor: Boolean(req.body?.guardianVerifiedForMinor),
        optOutChannels: Array.isArray(req.body?.optOutChannels) ? req.body.optOutChannels : [],
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ consent: record });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid consent payload.' });
    }
  });

  app.get('/api/tenants/:instituteId/dsar/export', requireTenantPermission('dsar:export'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const pkg = store.exportDsarPackage({
        instituteId: String(req.params.instituteId),
        phone: String(req.query.phone || ''),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(pkg);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'DSAR export error.' });
    }
  });

  app.post('/api/tenants/:instituteId/dsar/anonymize', requireTenantPermission('dsar:delete'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const result = store.anonymizeDsarByPhone({
        instituteId: String(req.params.instituteId),
        phone: cleanString(req.body?.phone, 24),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'DSAR anonymization error.' });
    }
  });

  app.patch('/api/tenants/:instituteId/dsar/correct', requireTenantPermission('dsar:delete'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const result = store.correctDsarSubject({
        instituteId: String(req.params.instituteId),
        phone: cleanString(req.body?.phone, 24),
        studentName: typeof req.body?.studentName === 'string' ? cleanString(req.body.studentName, 120) : undefined,
        guardianName: typeof req.body?.guardianName === 'string' ? cleanString(req.body.guardianName, 120) : undefined,
        courseInterest:
          typeof req.body?.courseInterest === 'string' ? cleanString(req.body.courseInterest, 100) : undefined,
        reason: cleanString(req.body?.reason, 240),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'DSAR correction error.' });
    }
  });

  app.patch(
    '/api/tenants/:instituteId/refunds/:refundId',
    requireTenantPermission('fees:refund_approve'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const status = req.body?.status === 'failed' ? 'failed' : req.body?.status === 'processed' ? 'processed' : null;
        if (!status) {
          res.status(400).json({ error: 'Refund status must be "processed" or "failed".' });
          return;
        }
        const refund = store.transitionRefundStatus({
          instituteId: String(req.params.instituteId),
          refundId: String(req.params.refundId),
          status,
          reason: typeof req.body?.reason === 'string' ? cleanString(req.body.reason, 200) : undefined,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ refund });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Refund status transition error.' });
      }
    },
  );

  app.post('/api/tenants/:instituteId/workflows/dry-run', requireTenantPermission('workflows:run'), (req, res) => {
    const channel = (['WhatsApp', 'SMS', 'Call'].includes(req.body?.channel) ? req.body.channel : 'WhatsApp') as
      | 'WhatsApp'
      | 'SMS'
      | 'Call';
    const items = store.evaluateOutboundWorkflowDryRun(String(req.params.instituteId), channel);
    res.json({ dryRun: true, channel, evaluatedAt: new Date().toISOString(), items });
  });

  app.get('/api/tenants/:instituteId/workflow-rules', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ rules: store.listWorkflowRules(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/workflow-rules', requireTenantPermission('workflows:run'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const rule = store.upsertWorkflowRule({
        instituteId: String(req.params.instituteId),
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name: cleanString(req.body?.name, 120),
        trigger: req.body?.trigger,
        channel: (['WhatsApp', 'SMS', 'Call'].includes(req.body?.channel) ? req.body.channel : 'WhatsApp') as
          | 'WhatsApp'
          | 'SMS'
          | 'Call',
        actionType: (['create_task', 'draft_notification', 'escalate_principal'].includes(req.body?.actionType)
          ? req.body.actionType
          : 'create_task') as 'create_task' | 'draft_notification' | 'escalate_principal',
        enabled: req.body?.enabled !== false,
        cooldownHours: Number(req.body?.cooldownHours ?? 24),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ rule });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save workflow rule.' });
    }
  });

  app.get('/api/tenants/:instituteId/workflows/executions', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ executions: store.listWorkflowExecutions(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/workflows/evaluate', requireTenantPermission('workflows:run'), (req, res) => {
    const actor = res.locals.actor as AccessContext;
    const membership = res.locals.membership as { role: string };
    const templates = Array.isArray(req.body?.templates) ? (req.body.templates as MessageTemplate[]) : [];
    const executions = store.runWorkflowEngineDryRun({
      instituteId: String(req.params.instituteId),
      templates,
      actorUserId: actor.userId,
      actorRole: membership.role,
    });
    res.json({ dryRunOnly: true, executions });
  });

  app.get('/api/tenants/:instituteId/support-tickets', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ tickets: store.listSupportTickets(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/support-tickets', requireTenantPermission('support:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const ticket = store.createSupportTicket({
        instituteId: String(req.params.instituteId),
        category: (['onboarding', 'billing', 'reconciliation', 'technical', 'compliance'].includes(req.body?.category)
          ? req.body.category
          : 'technical') as 'onboarding' | 'billing' | 'reconciliation' | 'technical' | 'compliance',
        priority: (['Urgent', 'High', 'Normal'].includes(req.body?.priority) ? req.body.priority : 'Normal') as
          | 'Urgent'
          | 'High'
          | 'Normal',
        subject: cleanString(req.body?.subject, 160),
        description: cleanString(req.body?.description, 1000),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ ticket });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create support ticket.' });
    }
  });

  app.patch(
    '/api/tenants/:instituteId/support-tickets/:ticketId',
    requireTenantPermission('support:manage'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const ticket = store.resolveSupportTicket({
          instituteId: String(req.params.instituteId),
          ticketId: String(req.params.ticketId),
          status: (['open', 'in_review', 'resolved'].includes(req.body?.status) ? req.body.status : 'resolved') as
            | 'open'
            | 'in_review'
            | 'resolved',
          resolutionNote: cleanString(req.body?.resolutionNote, 400),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ ticket });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update support ticket.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/subscription', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ subscription: store.getSubscription(String(req.params.instituteId)) });
  });

  app.put('/api/tenants/:instituteId/subscription', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const subscription = store.updateSubscriptionPlan({
        instituteId: String(req.params.instituteId),
        planCode: (['PILOT_STARTER', 'GROWTH_DESK', 'ENTERPRISE_MULTI'].includes(req.body?.planCode)
          ? req.body.planCode
          : 'PILOT_STARTER') as 'PILOT_STARTER' | 'GROWTH_DESK' | 'ENTERPRISE_MULTI',
        billingCycle: (['monthly', 'quarterly', 'annual'].includes(req.body?.billingCycle)
          ? req.body.billingCycle
          : 'monthly') as 'monthly' | 'quarterly' | 'annual',
        retainerInr: Number(req.body?.retainerInr ?? 0),
        status: (['pilot', 'active', 'cancelled'].includes(req.body?.status) ? req.body.status : 'pilot') as
          | 'pilot'
          | 'active'
          | 'cancelled',
        note: cleanString(req.body?.note, 240),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ subscription });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update subscription.' });
    }
  });

  // --- Epics 01–08 Phase 3 Flag-Gated Operational Endpoints ---

  // Epic 01: Hosted payment link creation & bank UTR settlement batch reconciliation
  app.post(
    '/api/tenants/:instituteId/fee-accounts/:accountId/payment-links',
    requireTenantPermission('fees:write'),
    async (req, res) => {
      const instituteId = String(req.params.instituteId);
      const accountId = String(req.params.accountId);
      const account = store.getFeeAccount(instituteId, accountId);
      if (!account) {
        res.status(404).json({ error: 'Fee account not found in tenant.' });
        return;
      }
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      if (!ensureBranchAccess(res, membership.branchIds, account.branchId)) return;
      if (!webhooksEnabled()) {
        res.status(503).json({
          error: 'Hosted payment links are disabled (ENABLE_PAYMENT_WEBHOOKS=false). Complete merchant KYC (LB-03) first.',
        });
        return;
      }
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const safety = evaluateProductionSafetyGates({
          gates: store.listLaunchGates(),
          dataClassification: store.getDataClassification(instituteId),
        });
        if (!safety.livePaymentsAllowed && !safety.livePaymentSandboxAllowed) {
          res.status(403).json({
            error:
              'Live institution payment links require LB-03 merchant KYC external verification (or PAYMENT_SANDBOX_MODE=true for explicit sandbox testing).',
            code: 'LAUNCH_GATE_BLOCKED',
            blockers: ['LB-03'],
          });
          return;
        }
        if (safety.livePaymentsAllowed && process.env.PAYMENT_SANDBOX_MODE !== 'true') {
          const merchantCfg = store.getPaymentMerchantConfig(instituteId);
          if (!merchantCfg?.directSettlementVerified) {
            res.status(403).json({
              error:
                'Direct institution settlement bank configuration must be verified for this institute before live payment links can be created.',
              code: 'LAUNCH_GATE_BLOCKED',
              blockers: ['LB-03'],
            });
            return;
          }
        }
        const amount = Number(req.body?.amount);
        const intent = store.createPaymentIntent({
          instituteId,
          accountId,
          amount,
          providerConfigured: true,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        const adapter = new ConfiguredPaymentGatewayAdapter();
        const paymentLink = await adapter.createHostedPaymentLink({
          instituteId,
          accountId,
          intentId: intent.id,
          amountPaise: intent.amountPaise,
          guardianName: account.guardianName,
          guardianPhone: account.phone,
          receiptReference: intent.id.slice(0, 36),
        });
        res.status(201).json({ intent, paymentLink });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to generate hosted payment link.' });
      }
    },
  );

  app.get('/api/tenants/:instituteId/reconciliation/settlements', requireTenantPermission('fees:view'), (req, res) => {
    res.json({ settlements: store.listSettlementReconciliations(String(req.params.instituteId)) });
  });

  app.post(
    '/api/tenants/:instituteId/reconciliation/settlement-batch',
    requireTenantPermission('fees:reconcile'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const settlementAmountPaise = Number(req.body?.settlementAmountPaise);
        const receiptIds = Array.isArray(req.body?.receiptIds) ? req.body.receiptIds.map(String) : [];
        const record = store.recordSettlementReconciliation({
          instituteId: String(req.params.instituteId),
          utrNumber: cleanString(req.body?.utrNumber, 64),
          settlementAmountPaise,
          receiptIds,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json({ settlement: record });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to reconcile settlement batch.' });
      }
    },
  );

  // Epic 02: Approved BSP/DLT dispatch & Meta/BSP signed inbound reply/opt-out handler
  app.post('/api/tenants/:instituteId/messages/dispatch', requireTenantPermission('comms:send'), async (req, res) => {
    if (process.env.ENABLE_MESSAGING_ADAPTER !== 'true') {
      res.status(503).json({
        error: 'Messaging adapter is disabled (ENABLE_MESSAGING_ADAPTER=false). Complete Meta BSP / TRAI DLT registration (LB-05).',
      });
      return;
    }
    try {
      const instituteId = String(req.params.instituteId);
      const adapter = new ConfiguredMessagingAdapter();
      const result = await adapter.dispatchApprovedTemplate({
        instituteId,
        recipientPhone: cleanString(req.body?.recipientPhone, 24),
        approvedTemplateId: cleanString(req.body?.approvedTemplateId, 120),
        dltEntityId: typeof req.body?.dltEntityId === 'string' ? cleanString(req.body.dltEntityId, 120) : undefined,
        evaluationInput: req.body?.evaluationInput,
      });
      res.status(201).json({ dispatch: result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to dispatch approved template.' });
    }
  });

  app.post('/api/webhooks/messaging/inbound', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.ENABLE_MESSAGING_ADAPTER !== 'true') {
      res.status(503).json({ error: 'Inbound messaging webhook is disabled (ENABLE_MESSAGING_ADAPTER=false).' });
      return;
    }
    const rawBody = (req as RequestWithRawBody).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    if (
      !verifyMetaHubSignature256({
        rawBody,
        headerValue: req.header('x-hub-signature-256'),
        appSecret: process.env.META_APP_SECRET,
      })
    ) {
      res.status(401).json({ error: 'Invalid messaging webhook signature.' });
      return;
    }
    const instituteId = cleanString(req.body?.instituteId, 64);
    if (!instituteId || !store.getInstitute(instituteId)) {
      res.status(404).json({ error: 'Unknown target institute.' });
      return;
    }
    const outcome = store.applyInboundMessagingOptOutOrReply({
      instituteId,
      phone: cleanString(req.body?.phone, 24),
      channel: req.body?.channel === 'SMS' ? 'SMS' : 'WhatsApp',
      bodyText: cleanString(req.body?.text, 500),
      inboundMessageId: cleanString(req.body?.messageId, 120) || `in-${Date.now()}`,
    });
    res.status(202).json({ accepted: true, ...outcome });
  });

  // Epic 03: Signed inbound telephony & Meta Lead Ads webhooks (fail-closed + deduplicating)
  app.post('/api/webhooks/telephony', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.ENABLE_TELEPHONY_WEBHOOKS !== 'true') {
      res.status(503).json({ error: 'Telephony webhooks are disabled (ENABLE_TELEPHONY_WEBHOOKS=false).' });
      return;
    }
    const rawBody = (req as RequestWithRawBody).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const verifier = new ConfiguredTelephonyWebhookVerifier();
    let event;
    try {
      event = verifier.verifyAndNormalize({
        rawBody,
        signatureHeader: req.header('x-telephony-signature'),
        phoneRaw: cleanString(req.body?.From || req.body?.phone, 24),
        callSid: cleanString(req.body?.CallSid || req.body?.callSid, 80) || `call-${Date.now()}`,
        disposition: (req.body?.Status === 'answered' ? 'answered' : 'missed') as 'missed' | 'answered',
      });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid telephony webhook.' });
      return;
    }
    const instituteId = cleanString(req.body?.instituteId || req.query.instituteId, 64);
    let createdLeadId: string | null = null;
    let deduped = false;
    if (instituteId && store.getInstitute(instituteId)) {
      try {
        const resLead = store.addLead(
          {
            instituteId,
            studentName: cleanString(req.body?.callerName, 120) || `Caller ${event.normalizedPhone.slice(-4)}`,
            guardianName: cleanString(req.body?.callerName, 120) || 'Inbound Parent',
            phone: event.normalizedPhone,
            courseInterest: cleanString(req.body?.courseInterest, 120) || 'General Enquiry',
            source: 'Missed Call',
            campaign: 'Telephony Inbound',
            stage: 'New',
            temperature: 'Warm',
            decisionMaker: 'Parent',
            assignedTo: 'Counselor Desk',
            firstContactedAt: null,
            responseMinutes: null,
            demoSlot: null,
            feeValue: 0,
            lostReason: null,
            preferredLanguage: 'Hindi',
            lastNote: `Telephony ${event.provider} (${event.callSid}) disposition=${event.disposition}`,
          },
          'system:telephony_webhook',
          'system',
        );
        createdLeadId = resLead.id;
      } catch (err) {
        if (err instanceof DuplicateLeadError) {
          deduped = true;
          createdLeadId = err.existingLeadId;
        }
      }
    }
    res.status(202).json({ accepted: true, event, leadId: createdLeadId, deduped });
  });

  app.get('/api/webhooks/meta-leads', (req, res) => {
    if (process.env.ENABLE_META_LEAD_ADS !== 'true') {
      res.status(503).json({ error: 'Meta Lead Ads integration is disabled (ENABLE_META_LEAD_ADS=false).' });
      return;
    }
    const expectedToken = process.env.META_VERIFY_TOKEN || '';
    const token = cleanString(req.query['hub.verify_token'], 128);
    const challenge = cleanString(req.query['hub.challenge'], 128);
    const mode = cleanString(req.query['hub.mode'], 32);
    const tokenBuf = Buffer.from(token);
    const expectedBuf = Buffer.from(expectedToken);
    if (
      mode === 'subscribe' &&
      expectedBuf.length > 0 &&
      tokenBuf.length === expectedBuf.length &&
      timingSafeEqual(tokenBuf, expectedBuf)
    ) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }
    res.status(403).json({ error: 'Invalid Meta verify token.' });
  });

  app.post('/api/webhooks/meta-leads', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.ENABLE_META_LEAD_ADS !== 'true') {
      res.status(503).json({ error: 'Meta Lead Ads integration is disabled (ENABLE_META_LEAD_ADS=false).' });
      return;
    }
    const rawBody = (req as RequestWithRawBody).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    if (
      !verifyMetaHubSignature256({
        rawBody,
        headerValue: req.header('x-hub-signature-256'),
        appSecret: process.env.META_APP_SECRET,
      })
    ) {
      res.status(401).json({ error: 'Invalid Meta Lead Ads signature.' });
      return;
    }
    const instituteId = cleanString(req.body?.instituteId || req.query.instituteId, 64);
    let createdLeadId: string | null = null;
    let deduped = false;
    if (instituteId && store.getInstitute(instituteId) && req.body?.phone) {
      try {
        const resLead = store.addLead(
          {
            instituteId,
            studentName: cleanString(req.body?.studentName, 120) || 'Meta Lead',
            guardianName: cleanString(req.body?.guardianName, 120) || 'Parent / Guardian',
            phone: cleanString(req.body?.phone, 24),
            courseInterest: cleanString(req.body?.courseInterest, 120) || 'Admissions Enquiry',
            source: 'Meta Ads',
            campaign: cleanString(req.body?.campaign, 120) || 'Meta Lead Form',
            stage: 'New',
            temperature: 'Warm',
            decisionMaker: 'Parent',
            assignedTo: 'Counselor Desk',
            firstContactedAt: null,
            responseMinutes: null,
            demoSlot: null,
            feeValue: 0,
            lostReason: null,
            preferredLanguage: 'Hindi',
            lastNote: cleanString(req.body?.notes, 400) || 'Captured from Meta Lead Ads webhook.',
          },
          'system:meta_lead_ads',
          'system',
        );
        createdLeadId = resLead.id;
      } catch (err) {
        if (err instanceof DuplicateLeadError) {
          deduped = true;
          createdLeadId = err.existingLeadId;
        }
      }
    }
    res.status(202).json({ accepted: true, leadId: createdLeadId, deduped });
  });

  // Epic 04: Durable Job Queue inspection & idempotent reminder/workflow sweep enqueue
  app.get('/api/tenants/:instituteId/jobs', requireTenantPermission('workflows:run'), async (req, res) => {
    const instituteId = String(req.params.instituteId);
    const jobs = jobQueue.listJobs ? await jobQueue.listJobs(instituteId) : [];
    res.json({ jobs, enabled: process.env.ENABLE_PG_BOSS_QUEUE === 'true' });
  });

  app.post('/api/tenants/:instituteId/jobs/sweep', requireTenantPermission('workflows:run'), async (req, res) => {
    if (process.env.ENABLE_PG_BOSS_QUEUE !== 'true') {
      res.status(503).json({ error: 'Durable job queue is disabled (ENABLE_PG_BOSS_QUEUE=false).' });
      return;
    }
    try {
      const instituteId = String(req.params.instituteId);
      const queueName =
        req.body?.queueName === 'workflows.rule.evaluate' ? 'workflows.rule.evaluate' : 'fees.reminder.sweep';
      const dateBucket = new Date().toISOString().slice(0, 13);
      const singletonKey = cleanString(req.body?.singletonKey, 180) || `${instituteId}:${queueName}:${dateBucket}`;
      const queued = await jobQueue.enqueue(
        queueName,
        { instituteId, requestedAt: new Date().toISOString() },
        { singletonKey, retryLimit: 3 },
      );
      let processedResult: { processed: boolean; status?: string; jobId?: string } | null = null;
      if (req.body?.processNow === true && jobQueue.processNext) {
        processedResult = await jobQueue.processNext(queueName, async () => {
          store.runWorkflowEngineDryRun({
            instituteId,
            templates: [],
            actorUserId: 'system:durable_worker',
            actorRole: 'system',
          });
        });
      }
      res.status(201).json({ ...queued, processedResult });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to enqueue durable job.' });
    }
  });

  // Epic 06: Server-side Parent & Finance PDF Receipt Download (< 4 KB, Cache-Control: no-store)
  app.get('/api/tenants/:instituteId/receipts/:receiptId/pdf', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    const instituteId = String(req.params.instituteId);
    const receiptId = String(req.params.receiptId);
    const membership = store.getMembership(instituteId, actor.userId);
    if (!membership || membership.status !== 'active') {
      res.status(403).json({ error: 'No active membership in requested institute.' });
      return;
    }

    const canStaffView = hasRolePermission(membership.role, 'fees:view');
    const canParentView = hasRolePermission(membership.role, 'parent:self_view');
    if (!canStaffView && !canParentView) {
      res.status(403).json({ error: 'Insufficient permission to download fee receipts.' });
      return;
    }

    const details = store.getReceiptDetailsForAccess({
      instituteId,
      receiptId,
      linkedStudentIds: canStaffView ? undefined : (membership.linkedStudentIds ?? []),
    });
    if (!details) {
      res.status(404).json({ error: 'Fee receipt not found for this account.' });
      return;
    }
    if (process.env.ENABLE_PDF_RECEIPTS !== 'true') {
      res.status(503).json({ error: 'Server-side PDF receipt renderer is disabled (ENABLE_PDF_RECEIPTS=false).' });
      return;
    }

    try {
      const renderer = new OfficialReceiptPdfRenderer({ enabled: true });
      const pdfBuffer = await renderer.renderOfficialReceiptPdf({
        instituteName: details.institute.name,
        receiptId: details.receipt.id,
        studentName: details.account.studentName,
        guardianName: details.account.guardianName,
        amountPaise: asPaise(details.receipt.amount),
        reference: details.receipt.reference,
        verifiedGateway: details.receipt.verified,
        issuedAtIso: details.receipt.createdAt,
      });
      const safeFileRef = details.receipt.reference.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 48) || 'receipt';
      res.status(200);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="eduyield-${safeFileRef}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to generate PDF receipt.' });
    }
  });

  // Epic 07: B2B SaaS GST Prorated Quote Estimator (Design-Only until CA Sign-Off LB-04)
  app.post('/api/tenants/:instituteId/subscription/quote', requireTenantPermission('tenant:manage'), (req, res) => {
    if (process.env.ENABLE_B2B_BILLING !== 'true') {
      res.status(503).json({
        error: 'B2B invoice/billing generation is disabled (ENABLE_B2B_BILLING=false) until CA validates GST/TDS treatment (LB-04).',
      });
      return;
    }
    try {
      const quote = computeB2bGstQuoteDesignOnly(
        {
          monthlyRetainerInr: Number(req.body?.monthlyRetainerInr ?? 0),
          daysUsed: Number(req.body?.daysUsed ?? 30),
          daysInPeriod: Number(req.body?.daysInPeriod ?? 30),
          sameStateSupply: req.body?.sameStateSupply !== false,
          includeTdsSection194JEstimate: Boolean(req.body?.includeTdsSection194JEstimate),
        },
        { enabled: true },
      );
      res.json({ quote });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to calculate quote.' });
    }
  });

  // --- Central Production Safety Gates, Compliance Configs & B2B Billing Drafts (LB-01..LB-07) ---

  app.get('/api/tenants/:instituteId/safety-gates', requireTenantPermission('tenant:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    const dataClassification = store.getDataClassification(instituteId);
    const gates = store.listLaunchGates();
    res.json({
      dataClassification,
      safetyGates: evaluateProductionSafetyGates({ gates, dataClassification }),
      launchGates: sanitizeLaunchGatesForTenant(gates),
      paymentConfig: store.getPaymentMerchantConfig(instituteId),
      commsConfig: store.getCommsChannelConfig(instituteId),
      telemetrySummary: telemetry.getTelemetryConfigSummary(),
    });
  });

  app.put(
    '/api/tenants/:instituteId/data-classification',
    requireTenantPermission('tenant:manage'),
    (req, res) => {
      try {
        const instituteId = String(req.params.instituteId);
        const classification = req.body?.classification === 'live_customer' ? 'live_customer' : 'synthetic';
        const safety = evaluateProductionSafetyGates({
          gates: store.listLaunchGates(),
          dataClassification: classification,
        });
        if (classification === 'live_customer' && !safety.realStudentDataOnboardingAllowed) {
          res.status(403).json({
            error:
              'Cannot switch workspace to live_customer until LB-01 (DPDP Legal Review) and LB-02 (Security/Incident Readiness) are EXTERNALLY_VERIFIED.',
            code: 'LAUNCH_GATE_BLOCKED',
            blockers: ['LB-01', 'LB-02'],
          });
          return;
        }
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const saved = store.setDataClassification({
          instituteId,
          classification,
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({
          dataClassification: saved,
          safetyGates: evaluateProductionSafetyGates({ gates: store.listLaunchGates(), dataClassification: saved }),
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update data classification.' });
      }
    },
  );

  app.put(
    '/api/tenants/:instituteId/integrations/payment-config',
    requireTenantPermission('tenant:manage'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const provider = req.body?.provider === 'cashfree' ? 'cashfree' : 'razorpay';
        const sandboxMode = req.body?.sandboxMode !== false;
        const safety = evaluateProductionSafetyGates({
          gates: store.listLaunchGates(),
          dataClassification: store.getDataClassification(String(req.params.instituteId)),
        });
        if (!sandboxMode && safety.effectiveStatuses['LB-03'] !== 'EXTERNALLY_VERIFIED') {
          res.status(403).json({
            error: 'Live non-sandbox merchant configuration requires LB-03 to reach EXTERNALLY_VERIFIED.',
            code: 'LAUNCH_GATE_BLOCKED',
            blockers: ['LB-03'],
          });
          return;
        }
        const config = store.setPaymentMerchantConfig({
          instituteId: String(req.params.instituteId),
          provider,
          merchantId: cleanString(req.body?.merchantId, 80),
          settlementAccountLast4: cleanString(req.body?.settlementAccountLast4, 10),
          accountHolderName: cleanString(req.body?.accountHolderName, 120),
          sandboxMode,
          directSettlementVerified: Boolean(req.body?.directSettlementVerified),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ paymentConfig: config });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save payment merchant config.' });
      }
    },
  );

  app.put(
    '/api/tenants/:instituteId/integrations/comms-config',
    requireTenantPermission('tenant:manage'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const config = store.setCommsChannelConfig({
          instituteId: String(req.params.instituteId),
          whatsappWabaId: cleanString(req.body?.whatsappWabaId, 80),
          whatsappBspProvider: cleanString(req.body?.whatsappBspProvider, 60),
          metaBusinessVerified: Boolean(req.body?.metaBusinessVerified),
          traiDltPrincipalEntityId: cleanString(req.body?.traiDltPrincipalEntityId, 32),
          smsHeader: cleanString(req.body?.smsHeader, 11),
          verifiedEmailDomain: cleanString(req.body?.verifiedEmailDomain, 120),
          emailFromAddress: cleanString(req.body?.emailFromAddress, 160),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ commsConfig: config });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save messaging config.' });
      }
    },
  );

  app.post(
    '/api/tenants/:instituteId/comms/test-email',
    requireTenantPermission('tenant:manage'),
    async (req, res) => {
      const instituteId = String(req.params.instituteId);
      const safety = evaluateProductionSafetyGates({
        gates: store.listLaunchGates(),
        dataClassification: store.getDataClassification(instituteId),
      });
      const sandboxEmail = process.env.EMAIL_SANDBOX_MODE === 'true';
      if (!safety.liveMessagingAllowed && !sandboxEmail) {
        res.status(403).json({
          error: 'Live Email dispatch blocked until LB-05 is EXTERNALLY_VERIFIED (or EMAIL_SANDBOX_MODE=true for sandbox testing).',
          code: 'LAUNCH_GATE_BLOCKED',
          blockers: ['LB-05'],
        });
        return;
      }
      const commsCfg = store.getCommsChannelConfig(instituteId);
      const adapter = new ConfiguredEmailAdapter({
        fromDomain: commsCfg?.verifiedEmailDomain || process.env.VERIFIED_EMAIL_DOMAIN,
        fromAddress: commsCfg?.emailFromAddress || process.env.EMAIL_FROM_ADDRESS,
        dryRunTransport: sandboxEmail,
      });
      const result = await adapter.sendEmail({
        instituteId,
        toEmail: cleanString(req.body?.toEmail, 160),
        subject: cleanString(req.body?.subject, 160) || 'EduYield Transactional Notice',
        templateKey: cleanString(req.body?.templateKey, 64) || 'receipt_confirmation',
        variables: {},
        isTransactionalReceipt: req.body?.isTransactionalReceipt !== false,
      });
      res.status(result.accepted ? 200 : 400).json(result);
    },
  );

  app.get('/api/tenants/:instituteId/billing/drafts', requireTenantPermission('tenant:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    const safety = evaluateProductionSafetyGates({
      gates: store.listLaunchGates(),
      dataClassification: store.getDataClassification(instituteId),
    });
    res.json({
      drafts: store.listB2bInvoiceDrafts(instituteId),
      creditNotes: store.listB2bCreditNotes(instituteId),
      officialGstInvoicingAllowed: safety.officialGstInvoicingAllowed,
    });
  });

  app.post('/api/tenants/:instituteId/billing/drafts', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      const inst = store.getInstitute(instituteId);
      if (!inst) {
        res.status(404).json({ error: 'Institute not found.' });
        return;
      }
      const safety = evaluateProductionSafetyGates({
        gates: store.listLaunchGates(),
        dataClassification: store.getDataClassification(instituteId),
      });
      if (req.body?.issueOfficialTaxInvoice === true && !safety.officialGstInvoicingAllowed) {
        res.status(403).json({
          error:
            'Official B2B GST tax invoice issuance is blocked until ENABLE_B2B_BILLING=true and LB-04 (Chartered Accountant Tax Sign-off) reaches EXTERNALLY_VERIFIED.',
          code: 'LAUNCH_GATE_BLOCKED',
          blockers: ['LB-04'],
        });
        return;
      }
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const tdsSection = (['194J', '194C', 'NONE'].includes(req.body?.tdsSection)
        ? req.body.tdsSection
        : 'NONE') as TdsSectionCode;
      const draft = buildB2bInvoiceDraftDesignOnly(
        {
          instituteId,
          instituteName: inst.name,
          billingPeriod: cleanString(req.body?.billingPeriod, 24) || new Date().toISOString().slice(0, 7),
          retainerPaise: Number(req.body?.retainerPaise ?? 0),
          outcomeFeePaise: Number(req.body?.outcomeFeePaise ?? 0),
          outcomeNotes: cleanString(req.body?.outcomeNotes, 240),
          sacCode: cleanString(req.body?.sacCode, 12) || '998314',
          gstRatePercent: typeof req.body?.gstRatePercent === 'number' ? req.body.gstRatePercent : 18,
          interStateIgst: Boolean(req.body?.interStateIgst),
          issuerGstin: cleanString(req.body?.issuerGstin, 20),
          recipientGstin: cleanString(req.body?.recipientGstin, 20),
          tdsSection,
          tdsRatePercent: typeof req.body?.tdsRatePercent === 'number' ? req.body.tdsRatePercent : undefined,
        },
        {
          actorUserId: actor.userId,
          billingFlagEnabled: process.env.ENABLE_B2B_BILLING === 'true',
          caTaxApprovalVerified: safety.officialGstInvoicingAllowed,
        },
      );
      store.saveB2bInvoiceDraft(draft, actor.userId, membership.role);
      res.status(201).json({ draft });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to build B2B billing draft.' });
    }
  });

  app.post('/api/tenants/:instituteId/billing/credit-notes', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      const invoiceDraftId = cleanString(req.body?.invoiceDraftId, 120);
      const invoice = store.getB2bInvoiceDraft(instituteId, invoiceDraftId);
      if (!invoice) {
        res.status(404).json({ error: 'Target B2B invoice draft not found.' });
        return;
      }
      const safety = evaluateProductionSafetyGates({
        gates: store.listLaunchGates(),
        dataClassification: store.getDataClassification(instituteId),
      });
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const creditNote = buildB2bCreditNoteDesignOnly({
        invoice,
        creditBasePaise: Number(req.body?.creditBasePaise ?? 0),
        reason: cleanString(req.body?.reason, 240),
        actorUserId: actor.userId,
        billingFlagEnabled: process.env.ENABLE_B2B_BILLING === 'true',
        caTaxApprovalVerified: safety.officialGstInvoicingAllowed,
      });
      store.saveB2bCreditNote(creditNote, actor.userId, membership.role);
      res.status(201).json({ creditNote });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to build B2B credit note.' });
    }
  });

  app.get('/api/tenants/:instituteId/billing/export.csv', requireTenantPermission('tenant:manage'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    const csv = exportB2bAccountingCsv({
      drafts: store.listB2bInvoiceDrafts(instituteId),
      creditNotes: store.listB2bCreditNotes(instituteId),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="eduyield-b2b-accounting-${instituteId.slice(0, 24)}.csv"`);
    res.send(csv);
  });

  app.get('/api/admin/launch-gates', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    res.json({
      gates: store.listLaunchGates(),
      auditTrail: store.listLaunchGateAuditTrail(),
      telemetrySummary: telemetry.getTelemetryConfigSummary(),
    });
  });

  app.put('/api/admin/launch-gates/:blockerId', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    const rawId = String(req.params.blockerId).toUpperCase();
    if (!LAUNCH_BLOCKER_IDS.includes(rawId as LaunchBlockerId)) {
      res.status(400).json({ error: `Unknown launch blocker ID: ${rawId}` });
      return;
    }
    const nextStatus = String(req.body?.status || '').toUpperCase();
    if (!LAUNCH_GATE_STATUSES.includes(nextStatus as LaunchGateStatus)) {
      res.status(400).json({ error: `Unsupported launch gate status: ${nextStatus}` });
      return;
    }
    try {
      const gateMap = store.getLaunchGateMap();
      const auditTrail = store.listLaunchGateAuditTrail();
      const { updated, auditEntry } = transitionLaunchGate({
        gates: gateMap,
        auditTrail,
        blockerId: rawId as LaunchBlockerId,
        nextStatus: nextStatus as LaunchGateStatus,
        actorUserId: actor.userId,
        actorRole: 'EduYield Super Administrator',
        actorMfaVerified: Boolean(actor.mfaVerified),
        responsibleOwner: typeof req.body?.responsibleOwner === 'string' ? req.body.responsibleOwner : undefined,
        reviewer: typeof req.body?.reviewer === 'string' ? req.body.reviewer : undefined,
        evidenceReference: typeof req.body?.evidenceReference === 'string' ? req.body.evidenceReference : undefined,
        reviewDateIso: typeof req.body?.reviewDateIso === 'string' ? req.body.reviewDateIso : undefined,
        expirationDateIso:
          req.body?.expirationDateIso === null || typeof req.body?.expirationDateIso === 'string'
            ? req.body.expirationDateIso
            : undefined,
        remainingActions: Array.isArray(req.body?.remainingActions)
          ? req.body.remainingActions.map(String)
          : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      });
      store.saveLaunchGateUpdate(updated, auditEntry);
      if (updated.status === 'REJECTED' || updated.status === 'EXPIRED') {
        void telemetry.dispatchSecurityAlert({
          severity: 'critical',
          category: 'launch_gate_revocation',
          summary: `${updated.blockerId} transitioned to ${updated.status} (note: ${auditEntry.note})`,
          actorUserId: actor.userId,
        });
      }
      res.json({ gate: updated, auditEntry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update launch gate.' });
    }
  });

  // Epic 08: Customer-Approved Time-Limited Super Admin Support Grants & Read-Only Diagnostics
  app.get('/api/tenants/:instituteId/support-grants', requireTenantPermission('tenant:view'), (req, res) => {
    res.json({ grants: store.listSupportImpersonationGrants(String(req.params.instituteId)) });
  });

  app.post('/api/tenants/:instituteId/support-grants', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const grant = store.createSupportImpersonationGrant({
        instituteId: String(req.params.instituteId),
        supportTicketId: cleanString(req.body?.supportTicketId, 128),
        grantedToSuperAdminUid: cleanString(req.body?.grantedToSuperAdminUid, 128),
        ttlMinutes: typeof req.body?.ttlMinutes === 'number' ? req.body.ttlMinutes : 60,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ grant });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to issue support grant.' });
    }
  });

  app.post(
    '/api/tenants/:instituteId/support-grants/:grantId/revoke',
    requireTenantPermission('tenant:manage'),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const grant = store.revokeSupportImpersonationGrant({
          instituteId: String(req.params.instituteId),
          grantId: String(req.params.grantId),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.json({ grant });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to revoke support grant.' });
      }
    },
  );

  app.get('/api/admin/tenants/:instituteId/diagnostics', async (req, res) => {
    const actor = await requireSuperAdmin(req, res);
    if (!actor) return;
    const instituteId = String(req.params.instituteId);
    const inst = store.getInstitute(instituteId);
    if (!inst) {
      res.status(404).json({ error: 'Institute not found.' });
      return;
    }
    if (process.env.ENABLE_SUPPORT_IMPERSONATION !== 'true') {
      res.status(503).json({ error: 'Support impersonation diagnostics are disabled (ENABLE_SUPPORT_IMPERSONATION=false).' });
      return;
    }
    const activeGrant = store.getActiveSupportGrant(instituteId, actor.userId);
    if (!activeGrant) {
      res.status(403).json({
        error: 'Active customer-approved SupportImpersonationGrant required for tenant read-only diagnostics.',
      });
      return;
    }
    const jobs = jobQueue.listJobs ? await jobQueue.listJobs(instituteId) : [];
    res.json({
      scope: activeGrant.scope,
      grantId: activeGrant.grantId,
      supportTicketId: activeGrant.supportTicketId,
      expiresAtIso: activeGrant.expiresAtIso,
      institute: {
        id: inst.id,
        name: inst.name,
        segment: inst.segment,
        accountStatus: store.getInstituteStatus(instituteId),
      },
      counts: {
        leads: store.listLeads(instituteId).length,
        feeAccounts: store.listFeeAccounts(instituteId).length,
        receipts: store.listReceipts(instituteId).length,
        openTickets: store.listSupportTickets(instituteId).filter((t) => t.status !== 'resolved').length,
        jobsQueued: jobs.filter((j) => j.status === 'queued').length,
      },
    });
  });

  app.get('/api/tenants/:instituteId/impact', requireTenantPermission('tenant:view'), (req, res) => {
    res.json(store.buildImpactSummary(String(req.params.instituteId)));
  });

  app.get('/api/tenants/:instituteId/audit-logs', requireTenantPermission('audit:view'), (req, res) => {
    const paged = paginateQuery(store.listAuditLogs(String(req.params.instituteId)), req.query);
    res.json({ logs: paged.items, total: paged.total, limit: paged.limit, offset: paged.offset });
  });

  app.post(
    '/api/tenants/:instituteId/notes',
    requireTenantPermission((req) => (req.body?.entityType === 'fee' ? 'fees:write' : 'leads:write')),
    (req, res) => {
      try {
        const actor = res.locals.actor as AccessContext;
        const membership = res.locals.membership as { role: string };
        const interaction = store.addInteractionNote({
          instituteId: String(req.params.instituteId),
          entityId: cleanString(req.body?.entityId, 128),
          entityType: req.body?.entityType === 'fee' ? 'fee' : 'lead',
          channel: (['Call', 'WhatsApp', 'SMS', 'Payment', 'Audit', 'Escalation'].includes(req.body?.channel)
            ? req.body.channel
            : 'Audit') as TimelineInteraction['channel'],
          outcome: cleanString(req.body?.outcome, 120) || 'Manual Note Logged',
          summary: cleanString(req.body?.summary, 600),
          actorUserId: actor.userId,
          actorRole: membership.role,
        });
        res.status(201).json({ interaction });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save note.' });
      }
    },
  );

  // --- EduYield OS 2027 ERP Routes (SIS, Attendance, Timetable, Homework, Exams, Operations) ---
  function assertModuleEnabled(
    instituteId: string,
    mod: 'admissions' | 'fees' | 'students' | 'academics' | 'operations' | 'parent',
    res: express.Response,
  ): boolean {
    const ent = store.getModuleEntitlements(instituteId);
    if (!ent[mod]) {
      res.status(403).json({ error: `Module '${mod}' is disabled in institution settings.` });
      return false;
    }
    return true;
  }

  app.patch('/api/tenants/:instituteId/settings', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const instituteId = String(req.params.instituteId);
      const segment = ['Coaching', 'School', 'Preschool', 'Skill Institute'].includes(req.body?.segment)
        ? (req.body.segment as 'Coaching' | 'School' | 'Preschool' | 'Skill Institute')
        : undefined;
      const deskMode = ['admissions', 'fees', 'both'].includes(req.body?.deskMode)
        ? (req.body.deskMode as 'admissions' | 'fees' | 'both')
        : undefined;
      const rawEnt = (req.body?.entitlements ?? {}) as Record<string, unknown>;
      const entitlements: Record<string, boolean> = {};
      for (const key of ['admissions', 'fees', 'students', 'academics', 'operations', 'parent']) {
        if (typeof rawEnt[key] === 'boolean') entitlements[key] = rawEnt[key];
      }
      const updated = store.updateInstituteSettings({
        instituteId,
        segment,
        deskMode,
        entitlements,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update settings.' });
    }
  });

  app.get('/api/tenants/:instituteId/classes-batches', requireTenantPermission('academics:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    const membership = res.locals.membership as { branchIds: string[] };
    const branches = membership.branchIds.length > 0 ? membership.branchIds : undefined;
    res.json({ classesBatches: store.listClassesBatches(instituteId, branches) });
  });

  app.post('/api/tenants/:instituteId/classes-batches', requireTenantPermission('academics:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const branchId = cleanString(req.body?.branchId, 128) || membership.branchIds[0] || undefined;
      if (branchId && membership.branchIds.length > 0 && !membership.branchIds.includes(branchId)) {
        res.status(403).json({ error: 'Branch scope does not cover this branch.' });
        return;
      }
      const classBatch = store.createClassBatch({
        instituteId,
        branchId,
        sessionLabel: cleanString(req.body?.sessionLabel, 40) || undefined,
        mode: req.body?.mode === 'Coaching' || req.body?.mode === 'School' ? req.body.mode : undefined,
        name: cleanString(req.body?.name, 120),
        code: cleanString(req.body?.code, 40) || undefined,
        capacity: Number(req.body?.capacity ?? 40),
        annualFeeInr: Number(req.body?.annualFeeInr ?? 0),
        homeroomTeacher: cleanString(req.body?.homeroomTeacher, 120) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ classBatch });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create class/batch.' });
    }
  });

  app.get(
    '/api/tenants/:instituteId/students',
    requireTenantPermission('students:view', { branchQueryKey: 'branchId' }),
    (req, res) => {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'students', res)) return;
      const membership = res.locals.membership as { branchIds: string[] };
      const branches = membership.branchIds.length > 0 ? membership.branchIds : undefined;
      res.json({ students: store.listStudents(instituteId, branches) });
    },
  );

  app.post('/api/tenants/:instituteId/students', requireTenantPermission('students:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'students', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const branchId = cleanString(req.body?.branchId, 128) || membership.branchIds[0] || undefined;
      if (branchId && membership.branchIds.length > 0 && !membership.branchIds.includes(branchId)) {
        res.status(403).json({ error: 'Branch scope does not cover this student branch.' });
        return;
      }
      const student = store.createStudent({
        instituteId,
        branchId,
        classBatchId: cleanString(req.body?.classBatchId, 128) || undefined,
        classBatchName: cleanString(req.body?.classBatchName, 120) || undefined,
        sessionLabel: cleanString(req.body?.sessionLabel, 40) || undefined,
        studentName: cleanString(req.body?.studentName, 120),
        guardianName: cleanString(req.body?.guardianName, 120),
        guardianPhone: cleanString(req.body?.guardianPhone, 24),
        guardianEmail: cleanString(req.body?.guardianEmail, 200) || undefined,
        rollNo: cleanString(req.body?.rollNo, 32) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ student });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create student.' });
    }
  });

  app.post('/api/tenants/:instituteId/leads/:leadId/enroll', requireTenantPermission('students:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'students', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const leadId = String(req.params.leadId);
      const lead = store.listLeads(instituteId).find((l) => l.id === leadId);
      if (!lead) {
        res.status(404).json({ error: 'Lead not found in tenant.' });
        return;
      }
      if (membership.branchIds.length > 0 && (!lead.branchId || !membership.branchIds.includes(lead.branchId))) {
        res.status(403).json({ error: 'Branch scope does not cover this lead.' });
        return;
      }
      const result = store.enrollLeadIntoStudent({
        instituteId,
        leadId,
        classBatchId: cleanString(req.body?.classBatchId, 128) || undefined,
        createFeeAccount: req.body?.createFeeAccount !== false,
        totalFeeInr: typeof req.body?.totalFeeInr === 'number' ? req.body.totalFeeInr : undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(result.alreadyEnrolled ? 200 : 201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to enroll lead.';
      res.status(/Capacity reached/i.test(msg) ? 409 : 400).json({ error: msg });
    }
  });

  app.patch('/api/tenants/:instituteId/students/:studentId', requireTenantPermission('students:promote'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'students', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const status = ['active', 'promoted', 'transferred', 'withdrawn', 'graduated'].includes(req.body?.status)
        ? (req.body.status as ErpStudentStatus)
        : undefined;
      if (!status) {
        res.status(400).json({ error: 'Invalid student status.' });
        return;
      }
      const student = store.updateStudentStatus({
        instituteId,
        studentId: String(req.params.studentId),
        status,
        classBatchId: cleanString(req.body?.classBatchId, 128) || undefined,
        sessionLabel: cleanString(req.body?.sessionLabel, 40) || undefined,
        reason: cleanString(req.body?.reason, 200) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ student });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update student lifecycle.' });
    }
  });

  app.post('/api/tenants/:instituteId/students/bulk-promote', requireTenantPermission('students:promote'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'students', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const studentIds = Array.isArray(req.body?.studentIds)
        ? req.body.studentIds.map((item: unknown) => cleanString(item, 128)).filter(Boolean)
        : [];
      const result = store.bulkPromoteStudents({
        instituteId,
        studentIds,
        targetClassBatchId: cleanString(req.body?.targetClassBatchId, 128),
        targetSessionLabel: cleanString(req.body?.targetSessionLabel, 40),
        reason: cleanString(req.body?.reason, 200) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(result);
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to bulk-promote students.' });
    }
  });

  app.get('/api/tenants/:instituteId/academics/calendar', requireTenantPermission('academics:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'academics', res)) return;
    const sessionLabel = cleanString(req.query?.sessionLabel, 40) || undefined;
    res.json({ events: store.listAcademicEvents(instituteId, sessionLabel) });
  });

  app.post('/api/tenants/:instituteId/academics/calendar', requireTenantPermission('academics:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const eventType = (['Holiday', 'Exam', 'PTM', 'Workshop', 'Event'].includes(String(req.body?.eventType))
        ? req.body.eventType
        : 'Event') as AcademicEventType;
      const event = store.createAcademicEvent({
        instituteId,
        sessionLabel: cleanString(req.body?.sessionLabel, 40) || '2026-27',
        title: cleanString(req.body?.title, 160),
        eventType,
        eventDate: cleanString(req.body?.eventDate, 16),
        endDate: cleanString(req.body?.endDate, 16) || undefined,
        affectsAttendance: typeof req.body?.affectsAttendance === 'boolean' ? req.body.affectsAttendance : undefined,
        description: cleanString(req.body?.description, 300) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ event });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create academic calendar event.' });
    }
  });

  app.get('/api/tenants/:instituteId/attendance', requireTenantPermission('academics:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'academics', res)) return;
    const membership = res.locals.membership as { branchIds: string[] };
    const branches = membership.branchIds.length > 0 ? membership.branchIds : undefined;
    res.json({ sessions: store.listAttendanceSessions(instituteId, branches) });
  });

  app.put('/api/tenants/:instituteId/attendance', requireTenantPermission('attendance:mark'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      const entries = rawEntries.map((item: Record<string, unknown>) => ({
        studentId: cleanString(item?.studentId, 128),
        status: (['present', 'absent', 'late', 'excused'].includes(String(item?.status))
          ? item.status
          : 'present') as AttendanceStatus,
        note: cleanString(item?.note, 200),
      }));
      const session = store.saveAttendanceSession({
        instituteId,
        classBatchId: cleanString(req.body?.classBatchId, 128),
        schoolDate: cleanString(req.body?.schoolDate, 16),
        status: req.body?.status === 'submitted' ? 'submitted' : 'draft',
        entries,
        correctionReason: cleanString(req.body?.correctionReason, 240) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save attendance.' });
    }
  });

  app.get('/api/tenants/:instituteId/timetable', requireTenantPermission('academics:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'academics', res)) return;
    res.json({
      slots: store.listTimetableSlots(instituteId),
      substitutions: store.listSubstitutions(instituteId),
    });
  });

  app.post('/api/tenants/:instituteId/timetable', requireTenantPermission('academics:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const day = (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].includes(String(req.body?.dayOfWeek))
        ? req.body.dayOfWeek
        : '') as DayOfWeek;
      if (!day) {
        res.status(400).json({ error: 'Day of week must be Mon–Sat.' });
        return;
      }
      const slot = store.createTimetableSlot({
        instituteId,
        classBatchId: cleanString(req.body?.classBatchId, 128),
        dayOfWeek: day,
        periodNo: Number(req.body?.periodNo),
        startTime: cleanString(req.body?.startTime, 16) || '09:00',
        endTime: cleanString(req.body?.endTime, 16) || '09:45',
        subjectName: cleanString(req.body?.subjectName, 80),
        teacherName: cleanString(req.body?.teacherName, 120),
        room: cleanString(req.body?.room, 48),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ slot });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: string }).code) : undefined;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to create slot.', code });
    }
  });

  app.post('/api/tenants/:instituteId/substitutions', requireTenantPermission('academics:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const substitution = store.assignSubstitution({
        instituteId,
        slotId: cleanString(req.body?.slotId, 128),
        substituteDate: cleanString(req.body?.substituteDate, 16),
        substituteTeacher: cleanString(req.body?.substituteTeacher, 120),
        reason: cleanString(req.body?.reason, 200),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ substitution });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to assign substitution.' });
    }
  });

  app.get('/api/tenants/:instituteId/homework', requireTenantPermission('academics:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'academics', res)) return;
    res.json({ homework: store.listHomework(instituteId) });
  });

  app.post('/api/tenants/:instituteId/homework', requireTenantPermission('academics:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const homework = store.createHomework({
        instituteId,
        classBatchId: cleanString(req.body?.classBatchId, 128),
        subjectName: cleanString(req.body?.subjectName, 80),
        title: cleanString(req.body?.title, 160),
        description: cleanString(req.body?.description, 1000),
        dueDate: cleanString(req.body?.dueDate, 16),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ homework });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save homework.' });
    }
  });

  app.get('/api/tenants/:instituteId/exams', requireTenantPermission('academics:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'academics', res)) return;
    res.json({
      terms: store.listExamTerms(instituteId),
      marks: store.listExamMarks(instituteId),
    });
  });

  app.post('/api/tenants/:instituteId/exams', requireTenantPermission('academics:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const exam = store.createExamTerm({
        instituteId,
        classBatchId: cleanString(req.body?.classBatchId, 128),
        title: cleanString(req.body?.title, 120),
        subjectName: cleanString(req.body?.subjectName, 80),
        examDate: cleanString(req.body?.examDate, 16),
        maxMarks: Number(req.body?.maxMarks),
        passMarks: Number(req.body?.passMarks),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ exam });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create exam term.' });
    }
  });

  app.put('/api/tenants/:instituteId/exams/:examTermId/marks', requireTenantPermission('exams:marks_entry'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const entries = (Array.isArray(req.body?.entries) ? req.body.entries : []).map((row: Record<string, unknown>) => ({
        studentId: cleanString(row?.studentId, 128),
        marksObtained: row?.marksObtained === null || row?.marksObtained === undefined ? null : Number(row.marksObtained),
        isAbsent: Boolean(row?.isAbsent),
        remarks: cleanString(row?.remarks, 240),
      }));
      const marks = store.saveExamMarks({
        instituteId,
        examTermId: String(req.params.examTermId),
        entries,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ marks });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save exam marks.' });
    }
  });

  app.post('/api/tenants/:instituteId/exams/:examTermId/publish', requireTenantPermission('exams:publish'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'academics', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const exam = store.publishExamResults({
        instituteId,
        examTermId: String(req.params.examTermId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ exam });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to publish exam results.' });
    }
  });

  app.get('/api/tenants/:instituteId/students/:studentId/report-cards/:examTermId/pdf', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    const instituteId = String(req.params.instituteId);
    const studentId = String(req.params.studentId);
    const examTermId = String(req.params.examTermId);
    const membership = store.getMembership(instituteId, actor.userId);
    if (!membership || membership.status !== 'active') {
      res.status(403).json({ error: 'No active membership in requested institute.' });
      return;
    }

    const canStaffView = hasRolePermission(membership.role, 'academics:view');
    const isParent = membership.role === 'Parent';
    if (!canStaffView && !isParent) {
      res.status(403).json({ error: 'Insufficient permission to view report cards.' });
      return;
    }

    const term = store.listExamTerms(instituteId).find((t) => t.id === examTermId);
    if (!term) {
      res.status(404).json({ error: 'Exam term not found.' });
      return;
    }
    if (isParent) {
      const view = store.getParentAcademicView(instituteId, membership.linkedStudentIds ?? []);
      const allowedStudent = view.students.some((s) => s.id === studentId);
      if (!allowedStudent) {
        res.status(403).json({ error: 'Parent access restricted to authorized linked students.' });
        return;
      }
      if (term.status !== 'published') {
        res.status(403).json({ error: 'Unpublished draft exam results are not available to guardians.' });
        return;
      }
    }

    const student = store.listStudents(instituteId).find((s) => s.id === studentId);
    const mark = store.listExamMarks(instituteId, examTermId).find((m) => m.studentId === studentId);
    const inst = store.getInstitute(instituteId);
    if (!student || !mark || !inst) {
      res.status(404).json({ error: 'Report card record not found for student.' });
      return;
    }

    const pdf = buildProvisionalReportCardPdfBuffer({
      instituteName: inst.name,
      sessionLabel: student.sessionLabel,
      studentName: student.studentName,
      admissionNo: student.admissionNo,
      classBatchName: student.classBatchName,
      examTitle: term.title,
      subjectName: term.subjectName,
      examDate: term.examDate,
      marksObtained: mark.marksObtained,
      maxMarks: term.maxMarks,
      passMarks: term.passMarks,
      isAbsent: mark.isAbsent,
      grade: mark.grade,
      remarks: mark.remarks,
      publishedBy: term.publishedBy || 'Authorized School Reviewer',
      publishedAtIso: term.publishedAt || mark.updatedAt,
    });
    const safeAdm = student.admissionNo.replace(/[^A-Za-z0-9._-]/g, '-');
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="eduyield-report-${safeAdm}.pdf"`);
    res.send(pdf);
  });

  app.get('/api/tenants/:instituteId/operations/leaves', requireTenantPermission('operations:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'operations', res)) return;
    res.json({ leaves: store.listStaffLeaves(instituteId) });
  });

  app.post('/api/tenants/:instituteId/operations/leaves', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const leaveType = (['Casual', 'Medical', 'Academic Duty', 'Earned'].includes(String(req.body?.leaveType))
        ? req.body.leaveType
        : 'Casual') as 'Casual' | 'Medical' | 'Academic Duty' | 'Earned';
      const leave = store.createStaffLeave({
        instituteId,
        staffName: cleanString(req.body?.staffName, 120),
        staffEmail: cleanString(req.body?.staffEmail, 200) || actor.email,
        leaveType,
        startDate: cleanString(req.body?.startDate, 16),
        endDate: cleanString(req.body?.endDate, 16),
        reason: cleanString(req.body?.reason, 240),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ leave });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create leave request.' });
    }
  });

  app.patch('/api/tenants/:instituteId/operations/leaves/:leaveId', requireTenantPermission('tenant:manage'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const status = req.body?.status === 'approved' || req.body?.status === 'rejected' ? req.body.status : null;
      if (!status) {
        res.status(400).json({ error: 'Leave status must be approved or rejected.' });
        return;
      }
      const leave = store.decideStaffLeave({
        instituteId,
        leaveId: String(req.params.leaveId),
        status,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ leave });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to decide leave.' });
    }
  });

  app.get('/api/tenants/:instituteId/operations/library/books', requireTenantPermission('operations:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'operations', res)) return;
    res.json({
      books: store.listLibraryBooks(instituteId),
      loans: store.listLibraryLoans(instituteId),
    });
  });

  app.post('/api/tenants/:instituteId/operations/library/books', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const book = store.createLibraryBook({
        instituteId,
        isbn: cleanString(req.body?.isbn, 40),
        title: cleanString(req.body?.title, 180),
        author: cleanString(req.body?.author, 120),
        category: cleanString(req.body?.category, 60),
        totalCopies: Number(req.body?.totalCopies ?? 1),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ book });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to add library book.' });
    }
  });

  app.post('/api/tenants/:instituteId/operations/library/loans', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const result = store.issueLibraryBook({
        instituteId,
        bookId: cleanString(req.body?.bookId, 128),
        studentId: cleanString(req.body?.studentId, 128),
        dueDate: cleanString(req.body?.dueDate, 16),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json(result);
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to issue book.' });
    }
  });

  app.post('/api/tenants/:instituteId/operations/library/loans/:loanId/return', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const result = store.returnLibraryBook({
        instituteId,
        loanId: String(req.params.loanId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to return book.' });
    }
  });

  app.get('/api/tenants/:instituteId/operations/transport/routes', requireTenantPermission('operations:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'operations', res)) return;
    res.json({
      routes: store.listTransportRoutes(instituteId),
      allocations: store.listTransportAllocations(instituteId),
    });
  });

  app.post('/api/tenants/:instituteId/operations/transport/routes', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const route = store.createTransportRoute({
        instituteId,
        routeCode: cleanString(req.body?.routeCode, 40),
        routeName: cleanString(req.body?.routeName, 140),
        vehicleNo: cleanString(req.body?.vehicleNo, 40),
        driverName: cleanString(req.body?.driverName, 120),
        driverPhone: cleanString(req.body?.driverPhone, 24),
        capacity: Number(req.body?.capacity ?? 30),
        monthlyFeeInr: Number(req.body?.monthlyFeeInr ?? 0),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ route });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to add transport route.' });
    }
  });

  app.post('/api/tenants/:instituteId/operations/transport/allocations', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const allocation = store.allocateTransportStudent({
        instituteId,
        routeId: cleanString(req.body?.routeId, 128),
        studentId: cleanString(req.body?.studentId, 128),
        stopName: cleanString(req.body?.stopName, 120),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ allocation });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to allocate student.' });
    }
  });

  app.post('/api/tenants/:instituteId/operations/transport/allocations/:allocationId/end', requireTenantPermission('operations:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const allocation = store.endTransportAllocation({
        instituteId,
        allocationId: String(req.params.allocationId),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ allocation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to end allocation.' });
    }
  });

  // --- OS-10 Double-Entry Accounting Subledger & Period Locks ---
  app.get('/api/tenants/:instituteId/accounting/overview', requireTenantPermission('accounting:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'operations', res)) return;
    const sessionLabel = cleanString(req.query?.sessionLabel, 40) || undefined;
    res.json({
      trialBalance: store.getTrialBalance(instituteId, sessionLabel),
      expenses: store.listExpenses(instituteId),
      periodLocks: store.listAccountingPeriodLocks(instituteId),
    });
  });

  app.post('/api/tenants/:instituteId/accounting/expenses', requireTenantPermission('accounting:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const validCategories: ExpenseCategory[] = [
        'Salaries & Stipends',
        'Utilities & Rent',
        'Transport Fuel & Maintenance',
        'Academic & Library',
        'Marketing & Admissions',
        'General Admin',
      ];
      const category = (validCategories.includes(req.body?.category)
        ? req.body.category
        : 'General Admin') as ExpenseCategory;
      const validModes: ExpensePaymentMode[] = ['Bank Transfer', 'UPI', 'Cash', 'Cheque'];
      const paymentMode = (validModes.includes(req.body?.paymentMode)
        ? req.body.paymentMode
        : 'Bank Transfer') as ExpensePaymentMode;

      const expense = store.createExpense({
        instituteId,
        branchId: cleanString(req.body?.branchId, 128) || membership.branchIds[0] || undefined,
        sessionLabel: cleanString(req.body?.sessionLabel, 40) || '2026-27',
        expenseDate: cleanString(req.body?.expenseDate, 16),
        category,
        vendorName: cleanString(req.body?.vendorName, 120),
        description: cleanString(req.body?.description, 240) || undefined,
        amountInr: Number(req.body?.amountInr ?? 0),
        paymentMode,
        autoPost: Boolean(req.body?.autoPost),
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ expense, trialBalance: store.getTrialBalance(instituteId) });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to record expense voucher.' });
    }
  });

  app.patch('/api/tenants/:instituteId/accounting/expenses/:expenseId', requireTenantPermission('accounting:write'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const status = ['approved', 'posted', 'rejected'].includes(String(req.body?.status))
        ? (req.body.status as 'approved' | 'posted' | 'rejected')
        : null;
      if (!status) {
        res.status(400).json({ error: 'Expense status must be approved, posted, or rejected.' });
        return;
      }
      const expense = store.decideExpense({
        instituteId,
        expenseId: String(req.params.expenseId),
        status,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ expense, trialBalance: store.getTrialBalance(instituteId) });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to update expense voucher.' });
    }
  });

  app.post('/api/tenants/:instituteId/accounting/period-locks', requireTenantPermission('accounting:lock'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const lock = store.lockAccountingPeriod({
        instituteId,
        periodKey: cleanString(req.body?.periodKey, 10),
        note: cleanString(req.body?.note, 240) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ lock, periodLocks: store.listAccountingPeriodLocks(instituteId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to lock accounting period.' });
    }
  });

  // --- OS-10 Staff Payroll Engine (RBAC + RLS Strictly Isolated from Teacher / Parent) ---
  app.get('/api/tenants/:instituteId/payroll', requireTenantPermission('payroll:view'), (req, res) => {
    const instituteId = String(req.params.instituteId);
    if (!assertModuleEnabled(instituteId, 'operations', res)) return;
    res.json({
      profiles: store.listPayrollProfiles(instituteId),
      runs: store.listPayrollRuns(instituteId),
    });
  });

  app.post('/api/tenants/:instituteId/payroll/profiles', requireTenantPermission('payroll:manage'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string; branchIds: string[] };
      const profile = store.upsertPayrollProfile({
        instituteId,
        branchId: cleanString(req.body?.branchId, 128) || membership.branchIds[0] || undefined,
        staffName: cleanString(req.body?.staffName, 120),
        staffEmail: cleanString(req.body?.staffEmail, 200),
        designation: cleanString(req.body?.designation, 80),
        department: cleanString(req.body?.department, 64) || undefined,
        bankAccountMasked: cleanString(req.body?.bankAccountMasked, 32) || undefined,
        panMasked: cleanString(req.body?.panMasked, 16) || undefined,
        basicInr: Number(req.body?.basicInr ?? 0),
        hraInr: Number(req.body?.hraInr ?? 0),
        allowancesInr: Number(req.body?.allowancesInr ?? 0),
        pfDeductionInr: Number(req.body?.pfDeductionInr ?? 0),
        ptDeductionInr: Number(req.body?.ptDeductionInr ?? 0),
        tdsDeductionInr: Number(req.body?.tdsDeductionInr ?? 0),
        active: req.body?.active !== false,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save payroll profile.' });
    }
  });

  app.post('/api/tenants/:instituteId/payroll/runs', requireTenantPermission('payroll:manage'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const run = store.generatePayrollRun({
        instituteId,
        monthKey: cleanString(req.body?.monthKey, 10),
        sessionLabel: cleanString(req.body?.sessionLabel, 40) || '2026-27',
        unpaidLeaveDaysByEmail:
          req.body?.unpaidLeaveDaysByEmail && typeof req.body.unpaidLeaveDaysByEmail === 'object'
            ? (req.body.unpaidLeaveDaysByEmail as Record<string, number>)
            : undefined,
        note: cleanString(req.body?.note, 240) || undefined,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.status(201).json({ run });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to generate payroll run.' });
    }
  });

  app.post('/api/tenants/:instituteId/payroll/runs/:runId/status', requireTenantPermission('payroll:manage'), (req, res) => {
    try {
      const instituteId = String(req.params.instituteId);
      if (!assertModuleEnabled(instituteId, 'operations', res)) return;
      const actor = res.locals.actor as AccessContext;
      const membership = res.locals.membership as { role: string };
      const nextStatus =
        req.body?.nextStatus === 'locked' || req.body?.nextStatus === 'paid_recorded' ? req.body.nextStatus : null;
      if (!nextStatus) {
        res.status(400).json({ error: 'nextStatus must be locked or paid_recorded.' });
        return;
      }
      const run = store.transitionPayrollRunStatus({
        instituteId,
        runId: String(req.params.runId),
        nextStatus,
        actorUserId: actor.userId,
        actorRole: membership.role,
      });
      res.json({ run, trialBalance: store.getTrialBalance(instituteId) });
    } catch (err) {
      const status = typeof err === 'object' && err && 'statusCode' in err ? Number((err as { statusCode?: number }).statusCode) || 400 : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to transition payroll run.' });
    }
  });

  // --- Opt-in AI Copilot Routes ---
  app.use('/api/ai', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!aiEnabled()) {
      res.status(503).json({ error: 'AI is disabled. Configure and approve processing before enabling.' });
      return;
    }
    const actor = await authenticateRequest(req, res);
    if (!actor) return;

    const ok = await enforceRateLimit(res, {
      scope: 'ai_copilot',
      key: actor.userId,
      windowMs: 60000,
      max: 10,
      failClosed: true,
      message: 'AI rate limit reached.',
    });
    if (!ok) return;
    if (req.body?.deidentified !== true) {
      res.status(400).json({ error: 'Confirm that input is de-identified.' });
      return;
    }
    next();
  });

  function getAiClient(): GoogleGenAI {
    const apiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY;
    const modelId = options.geminiModel ?? process.env.GEMINI_MODEL;
    if (!apiKey || !modelId) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }

  function rejectIfContainsPii(res: express.Response, ...fields: string[]): boolean {
    for (const field of fields) {
      const check = screenTextForPii(field);
      if (check.hasPii) {
        res.status(400).json({
          error: `Remove personal identifiers before sending to AI (${check.reasons.join(' ')})`,
        });
        return true;
      }
    }
    return false;
  }

  app.post('/api/ai/tone-check', async (req, res) => {
    try {
      const message = cleanString(req.body?.message, 1500);
      const desk = req.body?.desk === 'admissions' ? 'admissions' : 'fees';
      const instituteName = cleanString(req.body?.instituteName, 140) || 'the institute';
      if (!message) {
        res.status(400).json({ error: 'Please provide a message to evaluate.' });
        return;
      }
      if (rejectIfContainsPii(res, message)) return;
      const modelId = options.geminiModel ?? process.env.GEMINI_MODEL ?? '';
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: modelId,
        contents: `Evaluate this ${desk} message drafted for parents/students of ${instituteName}:\n\n"${message}"`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are the EduYield Compliance & Tone Officer for Indian schools and coaching institutes. Check parent/student messages against strict conduct rules: polite, patient, zero threats, zero shaming, zero debt-recovery intimidation, no withholding exam results/TC threats, respect financial hardship, and clear next step. Return JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING },
              flags: { type: Type.ARRAY, items: { type: Type.STRING } },
              explanation: { type: Type.STRING },
              politeRewrite: { type: Type.STRING },
              hindiRewrite: { type: Type.STRING },
            },
            required: ['verdict', 'flags', 'explanation', 'politeRewrite', 'hindiRewrite'],
          },
        },
      });
      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      if (
        typeof parsed.verdict !== 'string' ||
        !Array.isArray(parsed.flags) ||
        typeof parsed.explanation !== 'string' ||
        typeof parsed.politeRewrite !== 'string' ||
        typeof parsed.hindiRewrite !== 'string'
      ) {
        throw new Error('Malformed AI tone-check schema.');
      }
      res.json(parsed);
    } catch (error) {
      logSafeError('ai_tone_check', error);
      res.status(502).json({ error: 'AI provider unavailable or returned invalid data.' });
    }
  });

  app.post('/api/ai/draft-reply', async (req, res) => {
    try {
      const parentMessage = cleanString(req.body?.parentMessage, 1500);
      const desk = req.body?.desk === 'fees' ? 'fees' : 'admissions';
      const language = ['English', 'Hindi', 'Hinglish'].includes(req.body?.language) ? req.body.language : 'English';
      const context = cleanString(req.body?.context, 400);
      if (!parentMessage) {
        res.status(400).json({ error: 'Please enter the parent or student message.' });
        return;
      }
      if (rejectIfContainsPii(res, parentMessage, context)) return;
      const modelId = options.geminiModel ?? process.env.GEMINI_MODEL ?? '';
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: modelId,
        contents: `Desk: ${desk}\nPreferred Language: ${language}\nContext: ${context || 'Standard institute outreach'}\nIncoming parent/student message: "${parentMessage}"`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You draft concise, respectful, human-approvable WhatsApp replies for Indian school/coaching operators. Follow the EduYield playbook: never pressure, acknowledge hardship with principal escalation if mentioned, offer concrete next steps, and match the requested language. Return JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              replyDraft: { type: Type.STRING },
              detectedIntent: { type: Type.STRING },
              escalateToPrincipal: { type: Type.BOOLEAN },
              recommendedNextAction: { type: Type.STRING },
            },
            required: ['replyDraft', 'detectedIntent', 'escalateToPrincipal', 'recommendedNextAction'],
          },
        },
      });
      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      if (
        typeof parsed.replyDraft !== 'string' ||
        typeof parsed.detectedIntent !== 'string' ||
        typeof parsed.escalateToPrincipal !== 'boolean' ||
        typeof parsed.recommendedNextAction !== 'string'
      ) {
        throw new Error('Malformed AI draft-reply schema.');
      }
      res.json(parsed);
    } catch (error) {
      logSafeError('ai_draft_reply', error);
      res.status(502).json({ error: 'AI provider unavailable or returned invalid data.' });
    }
  });

  app.post('/api/ai/call-summary', async (req, res) => {
    try {
      const rawNotes = cleanString(req.body?.notes, 2000);
      const desk = req.body?.desk === 'fees' ? 'fees' : 'admissions';
      if (!rawNotes) {
        res.status(400).json({ error: 'Please provide call notes to summarize.' });
        return;
      }
      if (rejectIfContainsPii(res, rawNotes)) return;
      const modelId = options.geminiModel ?? process.env.GEMINI_MODEL ?? '';
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: modelId,
        contents: `Desk: ${desk}\nRaw operator call notes:\n"${rawNotes}"`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Extract a clean CRM call summary, structured next step, any Promise-to-Pay amount/date mentioned, lead temperature (Hot/Warm/Cold), and whether the account should be flagged as a Sensitive Hold case for principal-only follow-up. Return JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              cleanSummary: { type: Type.STRING },
              nextStep: { type: Type.STRING },
              leadTemperature: { type: Type.STRING },
              hasPromiseToPay: { type: Type.BOOLEAN },
              promisedAmount: { type: Type.NUMBER },
              promisedDate: { type: Type.STRING },
              flagPrincipalHold: { type: Type.BOOLEAN },
            },
            required: ['cleanSummary', 'nextStep', 'leadTemperature', 'hasPromiseToPay', 'promisedAmount', 'promisedDate', 'flagPrincipalHold'],
          },
        },
      });
      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      if (
        typeof parsed.cleanSummary !== 'string' ||
        typeof parsed.nextStep !== 'string' ||
        typeof parsed.hasPromiseToPay !== 'boolean' ||
        typeof parsed.flagPrincipalHold !== 'boolean'
      ) {
        throw new Error('Malformed AI call-summary schema.');
      }
      res.json(parsed);
    } catch (error) {
      logSafeError('ai_call_summary', error);
      res.status(502).json({ error: 'AI provider unavailable or returned invalid data.' });
    }
  });

  app.post('/api/ai/weekly-digest', async (req, res) => {
    try {
      const instituteName = cleanString(req.body?.instituteName, 140) || 'Institute';
      const metricsSummary = cleanString(req.body?.metricsSummary, 2000);
      if (!metricsSummary) {
        res.status(400).json({ error: 'Metrics summary is required.' });
        return;
      }
      if (rejectIfContainsPii(res, metricsSummary)) return;
      const modelId = options.geminiModel ?? process.env.GEMINI_MODEL ?? '';
      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: modelId,
        contents: `Institute: ${instituteName}\nCurrent Metrics:\n${metricsSummary}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Write a sharp, grounded executive weekly review brief for an Indian school principal or coaching institute founder. No fluff or generic praise. Give a 3-sentence summary of cash-in health and 3 concrete operational actions for next week. Return JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: { type: Type.STRING },
              whatsappDigest: { type: Type.STRING },
              recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['executiveSummary', 'whatsappDigest', 'recommendedActions'],
          },
        },
      });
      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      if (
        typeof parsed.executiveSummary !== 'string' ||
        typeof parsed.whatsappDigest !== 'string' ||
        !Array.isArray(parsed.recommendedActions)
      ) {
        throw new Error('Malformed AI weekly-digest schema.');
      }
      res.json(parsed);
    } catch (error) {
      logSafeError('ai_weekly_digest', error);
      res.status(502).json({ error: 'AI provider unavailable or returned invalid data.' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });
  app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void telemetry.captureSafeError({
      context: 'express_error_handler',
      error,
      requestId: typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined,
      traceId: typeof res.locals.traceId === 'string' ? res.locals.traceId : undefined,
      path: req.path,
    });
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const statusCode = (error as { statusCode?: unknown }).statusCode;
      if (statusCode === 409) {
        res.status(409).json({
          error: error instanceof Error ? error.message : 'Write conflict. Reload and retry.',
          code: 'code' in error ? (error as { code?: unknown }).code : 'SNAPSHOT_VERSION_CONFLICT',
        });
        return;
      }
    }
    res.status(400).json({ error: 'Invalid request body' });
  });

  return app;
}
