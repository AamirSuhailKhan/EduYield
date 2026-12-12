import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp, logSafeError } from './src/server/app.ts';
import {
  resolvePgPoolConfig,
  resolveProductionPersistenceConfig,
  validateServerEnvConfig,
} from './src/utils/serverSecurity.ts';
import { TenantDataStore } from './src/utils/tenantEngine.ts';
import { InMemoryDurableJobQueue, PostgresDurableJobQueue, startDurableJobWorker } from './src/utils/durableJobQueue.ts';
import { PostgresRateLimitStore, type RateLimitStore } from './src/utils/rateLimiter.ts';
import {
  createPostgresSnapshotAdapter,
  JsonFileTenantPersistence,
  PostgresTenantPersistence,
  type SqlQueryExecutor,
  type TenantPersistenceAdapter,
} from './src/utils/tenantPersistence.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const runtimeConfig = validateServerEnvConfig(process.env);
  const persistenceConfig = resolveProductionPersistenceConfig(process.env);
  const PORT = runtimeConfig.port;

  let persistence: TenantPersistenceAdapter;
  let pgPool: import('pg').Pool | null = null;
  let flushPostgres: (() => Promise<void>) | null = null;

  if (persistenceConfig.mode === 'postgres' && persistenceConfig.databaseUrl) {
    const pgMod = await import('pg').catch(() => null);
    if (!pgMod?.Pool) {
      throw new Error(
        'DATABASE_URL is configured, but the "pg" driver could not be loaded.',
      );
    }
    const poolCfg = resolvePgPoolConfig(persistenceConfig.databaseUrl, process.env);
    const pool = new pgMod.Pool(poolCfg);
    pool.on('error', (err: Error) => {
      logSafeError('postgres_pool_idle', err);
    });
    pgPool = pool;
    const pgPersistence = new PostgresTenantPersistence({
      executor: pool,
      instanceKey: process.env.EDUYIELD_PG_INSTANCE_KEY || 'primary',
    });
    const directUrl = (process.env.DIRECT_DATABASE_URL || '').trim();
    const migrationPool =
      directUrl && directUrl !== persistenceConfig.databaseUrl
        ? new pgMod.Pool(resolvePgPoolConfig(directUrl, process.env))
        : null;
    const migrationPersistence = migrationPool
      ? new PostgresTenantPersistence({
          executor: migrationPool,
          instanceKey: process.env.EDUYIELD_PG_INSTANCE_KEY || 'primary',
        })
      : pgPersistence;
    const migrationFiles = [
      '001_initial_schema.sql',
      '002_remediation_tables.sql',
      '003_durable_ops_and_epics.sql',
      '004_erp_os_modules.sql',
      '005_accounting_hr_calendar.sql',
    ]
      .map((file) => {
        const fullPath = path.resolve(__dirname, 'docs', 'migrations', file);
        return fs.existsSync(fullPath) ? { version: file, sql: fs.readFileSync(fullPath, 'utf8') } : null;
      })
      .filter((entry): entry is { version: string; sql: string } => entry !== null);
    try {
      await migrationPersistence.applyMigrations(migrationFiles);
    } finally {
      if (migrationPool) await migrationPool.end();
    }
    const bridge = createPostgresSnapshotAdapter(pgPersistence);
    await bridge.hydrate();
    flushPostgres = () => bridge.flushPending();
    persistence = bridge;
  } else {
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'production_file_persistence_override_warning',
          message:
            'UNSAFE PRODUCTION OVERRIDE: Running single-file JSON persistence because ALLOW_FILE_PERSISTENCE=true is set. Configure DATABASE_URL for multi-instance deployment.',
        }),
      );
    }
    const dataFile = process.env.EDUYIELD_DATA_FILE || path.join(__dirname, '.data', 'eduyield-tenants.json');
    persistence = new JsonFileTenantPersistence(dataFile);
  }

  const store = new TenantDataStore(persistence);
  const rateLimitStore: RateLimitStore | undefined = pgPool ? new PostgresRateLimitStore(pgPool) : undefined;
  const durableJobQueue = pgPool ? new PostgresDurableJobQueue(pgPool) : new InMemoryDurableJobQueue();
  const pollIntervalParsed = Number(process.env.DURABLE_WORKER_POLL_MS || '60000');
  const jobWorker = startDurableJobWorker({
    jobQueue: durableJobQueue,
    intervalMs: Number.isFinite(pollIntervalParsed) ? pollIntervalParsed : 60000,
    getInstituteIds: () => store.exportSnapshot().institutes.map((inst) => inst.id),
    onRunSweep: async (job) => {
      const instituteId =
        job.instituteId ||
        (typeof job.payload.instituteId === 'string' ? job.payload.instituteId : '');
      if (!instituteId || !store.getInstitute(instituteId)) return;
      if (job.queueName === 'fees.reminder.sweep') {
        store.generateFeeReviewTasks({
          instituteId,
          actorUserId: 'system:durable_worker',
          actorRole: 'system',
        });
      }
      store.runWorkflowEngineDryRun({
        instituteId,
        templates: [],
        actorUserId: 'system:durable_worker',
        actorRole: 'system',
      });
      if (flushPostgres) {
        await flushPostgres();
      }
    },
    onError: (err, queueName) => {
      logSafeError(`durable_worker_${queueName || 'tick'}`, err);
    },
  });
  const app = createApp({
    store,
    rateLimitStore,
    durableJobQueue,
    storageBackend: pgPool ? 'postgres' : 'file',
    readinessCheck: pgPool
      ? async () => {
          await pgPool.query('SELECT 1');
        }
      : undefined,
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (!fs.existsSync(path.join(distPath, 'index.html'))) {
      throw new Error('Production build missing in dist/index.html. Run `npm run build` before starting.');
    }
    const knownSpaRoutes = new Set([
      '/',
      '/welcome',
      '/workspace',
      '/privacy',
      '/terms',
      '/trust',
      '/security',
      '/demo',
      '/pricing',
      '/schools',
      '/coaching',
      '/how-it-works',
      '/contact',
      '/about',
    ]);
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const cleanPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
      const isPublicEnquirePath = /^\/enquire\/[a-zA-Z0-9._-]+$/.test(cleanPath);
      if (!knownSpaRoutes.has(cleanPath.toLowerCase()) && !isPublicEnquirePath) {
        res.status(404);
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'server_started',
        port: PORT,
        environment: process.env.NODE_ENV || 'development',
        aiEnabled: runtimeConfig.aiEnabled,
        paymentWebhooksEnabled: runtimeConfig.paymentWebhooksEnabled,
        superAdminConfigured: runtimeConfig.superAdminConfigured,
      }),
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    jobWorker.stop();
    console.log(JSON.stringify({ level: 'info', event: 'server_shutdown', signal }));
    server.close(() => {
      const cleanup = async () => {
        if (flushPostgres) {
          await flushPostgres().catch(() => undefined);
        }
        if (pgPool?.end) {
          await pgPool.end().catch(() => undefined);
        }
      };
      void cleanup().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  logSafeError('server_startup', err);
  process.exit(1);
});
