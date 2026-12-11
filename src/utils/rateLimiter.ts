import type { SqlQueryExecutor } from './tenantPersistence.ts';

export interface RateLimitHitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
}

export interface RateLimitStore {
  hit(key: string, windowMs: number, max: number): Promise<RateLimitHitResult>;
}

/**
 * Parses Express `trust proxy` configuration from environment string so load-balanced
 * deployments resolve the originating client IP accurately from forwarded headers.
 */
export function parseTrustProxySetting(raw: string | undefined): boolean | number | string {
  const value = (raw ?? '').trim();
  if (!value || value === 'false' || value === '0') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) {
    const hops = Number.parseInt(value, 10);
    return hops > 0 ? hops : false;
  }
  return value;
}

/**
 * Single-process fixed-window in-memory store intended for local development and tests.
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private readonly maxBuckets: number;

  constructor(options?: { maxBuckets?: number }) {
    this.maxBuckets = options?.maxBuckets ?? 5000;
  }

  async hit(key: string, windowMs: number, max: number): Promise<RateLimitHitResult> {
    const now = Date.now();
    for (const [k, v] of this.buckets) {
      if (v.resetAt <= now) this.buckets.delete(k);
    }
    if (this.buckets.size >= this.maxBuckets && !this.buckets.has(key)) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: now + windowMs,
        retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
      };
    }
    const existing = this.buckets.get(key);
    const bucket = !existing || existing.resetAt <= now ? { count: 0, resetAt: now + windowMs } : existing;
    bucket.count += 1;
    this.buckets.set(key, bucket);

    const allowed = bucket.count <= max;
    const remaining = Math.max(0, max - bucket.count);
    const retryAfterSec = allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return {
      allowed,
      remaining,
      resetAt: bucket.resetAt,
      retryAfterSec,
    };
  }
}

/**
 * Shared PostgreSQL fixed-window rate-limit store backed by `rate_limit_counters`
 * (Migration 002) using atomic INSERT ... ON CONFLICT DO UPDATE upsert counters.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  private readonly executor: SqlQueryExecutor;
  private readonly nowFn: () => number;

  constructor(executor: SqlQueryExecutor, options?: { nowFn?: () => number }) {
    this.executor = executor;
    this.nowFn = options?.nowFn ?? Date.now;
  }

  async hit(key: string, windowMs: number, max: number): Promise<RateLimitHitResult> {
    const now = this.nowFn();
    const bucketKey = key.slice(0, 220);
    const res = await this.executor.query<{ window_start_ms: number | string; hit_count: number | string }>(
      `INSERT INTO rate_limit_counters (bucket_key, window_start_ms, hit_count, expires_at)
       VALUES ($1, $2, 1, TO_TIMESTAMP(($2::double precision + $3::double precision) / 1000.0))
       ON CONFLICT (bucket_key) DO UPDATE
       SET
         hit_count = CASE
           WHEN rate_limit_counters.window_start_ms + $3 <= $2 THEN 1
           ELSE rate_limit_counters.hit_count + 1
         END,
         window_start_ms = CASE
           WHEN rate_limit_counters.window_start_ms + $3 <= $2 THEN $2
           ELSE rate_limit_counters.window_start_ms
         END,
         expires_at = CASE
           WHEN rate_limit_counters.window_start_ms + $3 <= $2 THEN TO_TIMESTAMP(($2::double precision + $3::double precision) / 1000.0)
           ELSE rate_limit_counters.expires_at
         END
       RETURNING window_start_ms, hit_count`,
      [bucketKey, now, windowMs],
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error('PostgreSQL rate-limit store did not return counter state.');
    }
    const windowStartMs = Number(row.window_start_ms);
    const hitCount = Number(row.hit_count);
    const resetAt = windowStartMs + windowMs;
    const allowed = hitCount <= max;
    const remaining = Math.max(0, max - hitCount);
    const retryAfterSec = allowed ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000));
    return {
      allowed,
      remaining,
      resetAt,
      retryAfterSec,
    };
  }
}
