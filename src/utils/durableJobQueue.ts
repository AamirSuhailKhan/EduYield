import { randomUUID } from 'node:crypto';
import type { DurableJobQueue, QueuedJobOptions } from '../integrations/contracts.ts';
import type { SqlQueryExecutor } from './tenantPersistence.ts';

export type { DurableJobQueue, QueuedJobOptions };

export type DurableQueueName = 'fees.reminder.sweep' | 'workflows.rule.evaluate';

export interface DurableJobQueueBackend extends DurableJobQueue {
  listJobs?(instituteId?: string): Promise<DurableJobRecord[]> | DurableJobRecord[];
  processNext?(
    queueName: DurableQueueName,
    handler: (job: DurableJobRecord) => Promise<void>,
  ): Promise<{ processed: boolean; status?: DurableJobRecord['status']; jobId?: string }>;
}

export interface DurableJobRecord {
  id: string;
  queueName: DurableQueueName;
  instituteId: string | null;
  singletonKey: string;
  payload: Record<string, unknown>;
  status: 'queued' | 'processing' | 'completed' | 'dead_letter';
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
}

/**
 * Epic 04 — PostgreSQL-backed idempotent job queue using FOR UPDATE SKIP LOCKED,
 * exponential retry backoff, and dead-letter exhaustion without external broker overhead.
 */
export class PostgresDurableJobQueue implements DurableJobQueue {
  private readonly executor: SqlQueryExecutor;
  private readonly enabledOverride?: boolean;

  constructor(executor: SqlQueryExecutor, options?: { enabled?: boolean }) {
    this.executor = executor;
    this.enabledOverride = options?.enabled;
  }

  private isEnabled(): boolean {
    if (typeof this.enabledOverride === 'boolean') return this.enabledOverride;
    return process.env.ENABLE_PG_BOSS_QUEUE === 'true';
  }

  async enqueue<TPayload extends Record<string, unknown>>(
    queueName: DurableQueueName,
    payload: TPayload,
    options: QueuedJobOptions,
  ): Promise<{ jobId: string; deduplicated?: boolean }> {
    if (!this.isEnabled()) {
      throw new Error('Durable job queue is disabled (ENABLE_PG_BOSS_QUEUE=false).');
    }
    const maxAttempts = Math.min(10, Math.max(1, Math.trunc(options.retryLimit ?? 3)));
    const delaySec = Math.max(0, Math.trunc(options.startAfterSeconds ?? 0));
    const instituteId = typeof payload.instituteId === 'string' ? payload.instituteId.slice(0, 128) : null;
    const singletonKey = options.singletonKey.trim().slice(0, 200);
    if (!singletonKey) throw new Error('Queued job requires non-empty singletonKey.');

    const res = await this.executor.query<{ id: string }>(
      `INSERT INTO eduyield_job_queue (
         id, queue_name, institute_id, singleton_key, payload_json, max_attempts, available_at
       ) VALUES (
         $1::uuid, $2, $3, $4, $5::jsonb, $6::integer, NOW() + ($7::integer * INTERVAL '1 second')
       )
       ON CONFLICT (singleton_key) DO NOTHING
       RETURNING id`,
      [randomUUID(), queueName, instituteId, singletonKey, JSON.stringify(payload), maxAttempts, delaySec],
    );

    if (res.rows[0]) {
      return { jobId: res.rows[0].id, deduplicated: false };
    }
    const existing = await this.executor.query<{ id: string }>(
      'SELECT id FROM eduyield_job_queue WHERE singleton_key = $1 LIMIT 1',
      [singletonKey],
    );
    return { jobId: existing.rows[0]?.id || singletonKey, deduplicated: true };
  }

  async claimAndRunNext(
    queueName: DurableQueueName,
    handler: (job: DurableJobRecord) => Promise<void>,
  ): Promise<{ processed: boolean; status?: DurableJobRecord['status']; jobId?: string }> {
    const claimRes = await this.executor.query<{
      id: string;
      queue_name: string;
      institute_id: string | null;
      singleton_key: string;
      payload_json: Record<string, unknown> | string;
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      created_at: string;
    }>(
      `WITH candidate AS (
         SELECT id
         FROM eduyield_job_queue
         WHERE queue_name = $1
           AND status = 'queued'
           AND available_at <= NOW()
         ORDER BY available_at ASC, created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE eduyield_job_queue q
       SET status = 'processing',
           attempts = q.attempts + 1,
           locked_at = NOW()
       FROM candidate
       WHERE q.id = candidate.id
       RETURNING q.id, q.queue_name, q.institute_id, q.singleton_key, q.payload_json,
                 q.attempts, q.max_attempts, q.last_error, q.created_at`,
      [queueName],
    );

    const row = claimRes.rows[0];
    if (!row) return { processed: false };

    const job: DurableJobRecord = {
      id: row.id,
      queueName: row.queue_name as DurableQueueName,
      instituteId: row.institute_id,
      singletonKey: row.singleton_key,
      payload: typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json,
      status: 'processing',
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      lastError: row.last_error,
      createdAt: String(row.created_at),
    };

    try {
      await handler(job);
      await this.executor.query(
        `UPDATE eduyield_job_queue SET status = 'completed', completed_at = NOW() WHERE id = $1::uuid`,
        [job.id],
      );
      return { processed: true, status: 'completed', jobId: job.id };
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err || 'Job failed')).slice(0, 500);
      if (job.attempts >= job.maxAttempts) {
        await this.executor.query(
          `UPDATE eduyield_job_queue SET status = 'dead_letter', last_error = $2 WHERE id = $1::uuid`,
          [job.id, msg],
        );
        return { processed: true, status: 'dead_letter', jobId: job.id };
      }
      const backoffSec = Math.min(300, Math.pow(2, job.attempts) * 5);
      await this.executor.query(
        `UPDATE eduyield_job_queue
         SET status = 'queued',
             last_error = $2,
             available_at = NOW() + ($3::integer * INTERVAL '1 second')
         WHERE id = $1::uuid`,
        [job.id, msg, backoffSec],
      );
      return { processed: true, status: 'queued', jobId: job.id };
    }
  }

  async processNext(
    queueName: DurableQueueName,
    handler: (job: DurableJobRecord) => Promise<void>,
  ): Promise<{ processed: boolean; status?: DurableJobRecord['status']; jobId?: string }> {
    return this.claimAndRunNext(queueName, handler);
  }

  async listJobs(instituteId?: string): Promise<DurableJobRecord[]> {
    const res = await this.executor.query<{
      id: string;
      queue_name: string;
      institute_id: string | null;
      singleton_key: string;
      payload_json: Record<string, unknown> | string;
      status: DurableJobRecord['status'];
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      created_at: string;
    }>(
      instituteId
        ? `SELECT id, queue_name, institute_id, singleton_key, payload_json, status, attempts, max_attempts, last_error, created_at
           FROM eduyield_job_queue
           WHERE institute_id = $1
           ORDER BY created_at DESC
           LIMIT 100`
        : `SELECT id, queue_name, institute_id, singleton_key, payload_json, status, attempts, max_attempts, last_error, created_at
           FROM eduyield_job_queue
           ORDER BY created_at DESC
           LIMIT 100`,
      instituteId ? [instituteId] : [],
    );
    return res.rows.map((row) => ({
      id: row.id,
      queueName: row.queue_name as DurableQueueName,
      instituteId: row.institute_id,
      singletonKey: row.singleton_key,
      payload: typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json,
      status: row.status,
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      lastError: row.last_error,
      createdAt: String(row.created_at),
    }));
  }
}

/**
 * In-memory durable-semantics queue mirror for non-Postgres development/test environments
 * keeping singleton keys, retry exhaustion, and DLQ states behind ENABLE_PG_BOSS_QUEUE.
 */
export class InMemoryDurableJobQueue implements DurableJobQueue {
  private readonly jobs: DurableJobRecord[] = [];
  private readonly enabledOverride?: boolean;

  constructor(options?: { enabled?: boolean }) {
    this.enabledOverride = options?.enabled;
  }

  private isEnabled(): boolean {
    if (typeof this.enabledOverride === 'boolean') return this.enabledOverride;
    return process.env.ENABLE_PG_BOSS_QUEUE === 'true';
  }

  async enqueue<TPayload extends Record<string, unknown>>(
    queueName: DurableQueueName,
    payload: TPayload,
    options: QueuedJobOptions,
  ): Promise<{ jobId: string; deduplicated?: boolean }> {
    if (!this.isEnabled()) {
      throw new Error('Durable job queue is disabled (ENABLE_PG_BOSS_QUEUE=false).');
    }
    const existing = this.jobs.find((j) => j.singletonKey === options.singletonKey);
    if (existing) return { jobId: existing.id, deduplicated: true };

    const rec: DurableJobRecord = {
      id: `job-${randomUUID()}`,
      queueName,
      instituteId: typeof payload.instituteId === 'string' ? payload.instituteId : null,
      singletonKey: options.singletonKey,
      payload,
      status: 'queued',
      attempts: 0,
      maxAttempts: Math.min(10, Math.max(1, options.retryLimit ?? 3)),
      lastError: null,
      createdAt: new Date().toISOString(),
    };
    this.jobs.unshift(rec);
    return { jobId: rec.id, deduplicated: false };
  }

  async processNext(
    queueName: DurableQueueName,
    handler: (job: DurableJobRecord) => Promise<void>,
  ): Promise<{ processed: boolean; status?: DurableJobRecord['status']; jobId?: string }> {
    const job = this.jobs.find((j) => j.queueName === queueName && j.status === 'queued');
    if (!job) return { processed: false };
    job.attempts += 1;
    try {
      await handler(job);
      job.status = 'completed';
      return { processed: true, status: 'completed', jobId: job.id };
    } catch (err) {
      job.lastError = err instanceof Error ? err.message : String(err);
      job.status = job.attempts >= job.maxAttempts ? 'dead_letter' : 'queued';
      return { processed: true, status: job.status, jobId: job.id };
    }
  }

  listJobs(instituteId?: string): DurableJobRecord[] {
    return this.jobs.filter((j) => !instituteId || j.instituteId === instituteId);
  }
}

export interface DurableJobWorkerOptions {
  jobQueue: DurableJobQueueBackend;
  enabled?: boolean;
  intervalMs?: number;
  maxJobsPerTick?: number;
  getInstituteIds?: () => string[];
  onRunSweep?: (job: DurableJobRecord) => Promise<void> | void;
  onError?: (err: unknown, queueName?: DurableQueueName) => void;
}

export interface DurableJobWorkerHandle {
  enabled: boolean;
  tick: () => Promise<number>;
  stop: () => void;
}

/**
 * Starts a graceful, single-flight background worker polling durable queues
 * (`fees.reminder.sweep` and `workflows.rule.evaluate`) when ENABLE_PG_BOSS_QUEUE=true.
 */
export function startDurableJobWorker(options: DurableJobWorkerOptions): DurableJobWorkerHandle {
  const isEnabled = options.enabled ?? process.env.ENABLE_PG_BOSS_QUEUE === 'true';
  if (!isEnabled || !options.jobQueue.processNext) {
    return {
      enabled: false,
      tick: async () => 0,
      stop: () => undefined,
    };
  }

  const intervalMs = Math.max(250, options.intervalMs ?? 5000);
  const maxJobsPerTick = Math.max(1, Math.min(50, options.maxJobsPerTick ?? 10));
  const queues: DurableQueueName[] = ['fees.reminder.sweep', 'workflows.rule.evaluate'];
  let stopped = false;
  let running = false;
  let lastScheduledHour = '';

  const runTick = async (): Promise<number> => {
    if (stopped || running || !options.jobQueue.processNext) return 0;
    running = true;
    let processedCount = 0;
    try {
      if (options.getInstituteIds) {
        const hourBucket = new Date().toISOString().slice(0, 13);
        if (hourBucket !== lastScheduledHour) {
          lastScheduledHour = hourBucket;
          for (const instituteId of options.getInstituteIds()) {
            if (!instituteId || stopped) continue;
            try {
              await options.jobQueue.enqueue(
                'fees.reminder.sweep',
                { instituteId, source: 'scheduled_worker' },
                { singletonKey: `auto:${instituteId}:fees.reminder.sweep:${hourBucket}`, retryLimit: 3 },
              );
            } catch (enqueueErr) {
              options.onError?.(enqueueErr, 'fees.reminder.sweep');
            }
          }
        }
      }

      for (const queueName of queues) {
        for (let i = 0; i < maxJobsPerTick; i += 1) {
          if (stopped) break;
          const result = await options.jobQueue.processNext(queueName, async (job) => {
            if (options.onRunSweep) {
              await options.onRunSweep(job);
            }
          });
          if (!result.processed) break;
          processedCount += 1;
        }
      }
    } catch (err) {
      options.onError?.(err);
    } finally {
      running = false;
    }
    return processedCount;
  };

  const timer = setInterval(() => {
    void runTick();
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    enabled: true,
    tick: runTick,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
