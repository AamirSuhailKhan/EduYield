import { randomBytes, randomUUID } from 'node:crypto';
import type express from 'express';
import { redactLogText, validateSentryDsn } from './serverSecurity.ts';

export interface RouteMetricSummary {
  route: string;
  count: number;
  errorCount: number;
  p50Ms: number;
  p95Ms: number;
}

export interface TelemetrySnapshot {
  startedAt: string;
  totalRequests: number;
  totalErrors: number;
  sentryConfigured: boolean;
  routes: RouteMetricSummary[];
}

export interface SafeErrorReport {
  timestamp: string;
  requestId: string;
  traceId: string;
  context: string;
  path?: string;
  message: string;
  sentToSentry: boolean;
}

function normalizeRouteBucket(pathStr: string): string {
  return pathStr
    .split('?')[0]
    .replace(/\/tenants\/[^/]+/g, '/tenants/:instituteId')
    .replace(/\/leads\/[^/]+/g, '/leads/:leadId')
    .replace(/\/fee-accounts\/[^/]+/g, '/fee-accounts/:accountId')
    .replace(/\/tasks\/[^/]+/g, '/tasks/:taskId')
    .replace(/\/members\/[^/]+/g, '/members/:userId')
    .replace(/\/imports\/[^/]+/g, '/imports/:jobId')
    .replace(/\/requests\/[^/]+/g, '/requests/:requestId')
    .replace(/\/tickets\/[^/]+/g, '/tickets/:ticketId');
}

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

export class TelemetryTracker {
  private readonly startedAt = new Date().toISOString();
  private totalRequests = 0;
  private totalErrors = 0;
  private readonly routeSamples = new Map<string, { count: number; errorCount: number; latenciesMs: number[] }>();
  private readonly recentErrors: SafeErrorReport[] = [];
  private readonly sentryDsn: string | null;

  constructor(options?: { sentryDsn?: string }) {
    this.sentryDsn = validateSentryDsn(options?.sentryDsn);
  }

  recordHttpRequest(routePath: string, statusCode: number, durationMs: number): void {
    const key = normalizeRouteBucket(routePath);
    this.totalRequests += 1;
    if (statusCode >= 500) {
      this.totalErrors += 1;
    }
    const bucket = this.routeSamples.get(key) ?? { count: 0, errorCount: 0, latenciesMs: [] };
    bucket.count += 1;
    if (statusCode >= 500) bucket.errorCount += 1;
    bucket.latenciesMs.push(Math.max(0, durationMs));
    if (bucket.latenciesMs.length > 500) {
      bucket.latenciesMs.shift();
    }
    this.routeSamples.set(key, bucket);
  }

  async captureSafeError(params: {
    context: string;
    error: unknown;
    requestId?: string;
    traceId?: string;
    path?: string;
  }): Promise<SafeErrorReport> {
    const rawMsg = params.error instanceof Error ? params.error.message : String(params.error || 'Unknown error');
    const cleanMsg = redactLogText(rawMsg).slice(0, 500);
    const report: SafeErrorReport = {
      timestamp: new Date().toISOString(),
      requestId: params.requestId || randomUUID(),
      traceId: params.traceId || randomBytes(16).toString('hex'),
      context: params.context,
      path: params.path ? normalizeRouteBucket(params.path) : undefined,
      message: cleanMsg,
      sentToSentry: false,
    };

    if (this.sentryDsn) {
      try {
        const dsnUrl = new URL(this.sentryDsn);
        const projectId = dsnUrl.pathname.replace(/^\/+/, '');
        const storeUrl = `${dsnUrl.protocol}//${dsnUrl.host}/api/${encodeURIComponent(projectId)}/store/`;
        await fetch(storeUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${dsnUrl.username}`,
          },
          body: JSON.stringify({
            event_id: randomBytes(16).toString('hex'),
            timestamp: report.timestamp,
            level: 'error',
            platform: 'node',
            transaction: report.path || report.context,
            tags: { request_id: report.requestId, trace_id: report.traceId },
            message: report.message,
          }),
          signal: AbortSignal.timeout(2500),
        });
        report.sentToSentry = true;
      } catch {
        // Fail silently when external collector is unreachable
      }
    }

    this.recentErrors.unshift(report);
    if (this.recentErrors.length > 30) {
      this.recentErrors.pop();
    }
    return report;
  }

  getSnapshot(): TelemetrySnapshot {
    const routes: RouteMetricSummary[] = Array.from(this.routeSamples.entries())
      .map(([route, stats]) => {
        const sorted = [...stats.latenciesMs].sort((a, b) => a - b);
        return {
          route,
          count: stats.count,
          errorCount: stats.errorCount,
          p50Ms: percentile(sorted, 50),
          p95Ms: percentile(sorted, 95),
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 25);

    return {
      startedAt: this.startedAt,
      totalRequests: this.totalRequests,
      totalErrors: this.totalErrors,
      sentryConfigured: Boolean(this.sentryDsn),
      routes,
    };
  }

  listRecentErrors(): SafeErrorReport[] {
    return [...this.recentErrors];
  }

  getTelemetryConfigSummary(): TelemetryConfigSummary {
    return {
      sentryConfigured: Boolean(this.sentryDsn),
      alertWebhookConfigured: Boolean(process.env.ERROR_ALERT_WEBHOOK_URL?.trim()),
      encryptedBackupsConfigured: Boolean(process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY?.trim()),
      offsiteBackupConfigured: Boolean(
        process.env.EDUYIELD_OFFSITE_BACKUP_DIR?.trim() || process.env.EDUYIELD_BACKUP_BUCKET_URI?.trim(),
      ),
    };
  }

  async dispatchSecurityAlert(params: {
    severity: 'warning' | 'critical';
    category: string;
    summary: string;
    actorUserId?: string;
    instituteId?: string;
  }): Promise<{ dispatched: boolean; alert: SecurityAlertRecord }> {
    const cleanSummary = redactLogText(params.summary).slice(0, 320);
    const alert: SecurityAlertRecord = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      severity: params.severity,
      category: params.category.slice(0, 80),
      summary: cleanSummary,
      instituteId: params.instituteId?.slice(0, 80),
      dispatched: false,
    };

    const rawWebhook = process.env.ERROR_ALERT_WEBHOOK_URL?.trim();
    if (rawWebhook) {
      try {
        const parsed = new URL(rawWebhook);
        const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
        if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal)) {
          const resp = await fetch(parsed.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              service: 'eduyield-ops',
              severity: alert.severity,
              category: alert.category,
              summary: alert.summary,
              instituteId: alert.instituteId,
              timestamp: alert.timestamp,
            }),
            signal: AbortSignal.timeout(2500),
          });
          alert.dispatched = resp.ok;
        }
      } catch {
        alert.dispatched = false;
      }
    }

    return { dispatched: alert.dispatched, alert };
  }
}

export interface TelemetryConfigSummary {
  sentryConfigured: boolean;
  alertWebhookConfigured: boolean;
  encryptedBackupsConfigured: boolean;
  offsiteBackupConfigured: boolean;
}

export interface SecurityAlertRecord {
  id: string;
  timestamp: string;
  severity: 'warning' | 'critical';
  category: string;
  summary: string;
  instituteId?: string;
  dispatched: boolean;
}

export function attachTelemetryMiddleware(
  tracker: TelemetryTracker,
): express.RequestHandler {
  return (req, res, next) => {
    const reqIdHeader = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
    const requestId = /^[A-Za-z0-9._-]{8,64}$/.test(reqIdHeader) ? reqIdHeader : randomUUID();

    const incomingTrace = typeof req.headers.traceparent === 'string' ? req.headers.traceparent.trim() : '';
    const traceMatch = /^00-([a-f0-9]{32})-[a-f0-9]{16}-[a-f0-9]{2}$/i.exec(incomingTrace);
    const traceId = traceMatch ? traceMatch[1].toLowerCase() : randomBytes(16).toString('hex');
    const spanId = randomBytes(8).toString('hex');
    const traceparent = `00-${traceId}-${spanId}-01`;

    res.locals.requestId = requestId;
    res.locals.traceId = traceId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('traceparent', traceparent);

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) {
        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
        tracker.recordHttpRequest(`${req.method} ${req.path}`, res.statusCode, elapsedMs);
      }
    });

    next();
  };
}
