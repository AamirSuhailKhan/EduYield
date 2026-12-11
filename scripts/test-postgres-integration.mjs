import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { PostgresRateLimitStore } from '../src/utils/rateLimiter.ts';
import { resolvePgPoolConfig } from '../src/utils/serverSecurity.ts';
import { PostgresTenantPersistence, SnapshotVersionConflictError } from '../src/utils/tenantPersistence.ts';

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('DATABASE_URL is required to run scripts/test-postgres-integration.mjs.');
  process.exit(1);
}

function makeSnapshot(label, extraLeadName) {
  const leads = extraLeadName
    ? [
        {
          id: `lead-${label}-${extraLeadName.replace(/\W+/g, '')}`,
          instituteId: 'inst-pg-ci',
          studentName: extraLeadName,
          guardianName: 'CI Guardian',
          phone: '+91 9811199887',
          courseInterest: 'NEET Target',
          source: 'Referral',
          campaign: 'PG-TwoProc',
          stage: 'New',
          temperature: 'Hot',
          decisionMaker: 'Parent',
          assignedTo: 'Owner',
          createdAt: '2026-12-11T00:00:00Z',
          firstContactedAt: null,
          responseMinutes: null,
          demoSlot: null,
          feeValue: 55000,
          lostReason: null,
          preferredLanguage: 'Hindi',
          lastNote: label,
        },
      ]
    : [];

  return {
    version: 1,
    savedAt: new Date().toISOString(),
    institutes: [
      {
        id: 'inst-pg-ci',
        name: `PG Integration (${label})`,
        city: 'Pune',
        segment: 'Coaching',
        deskMode: 'both',
        monthlyAdSpend: 10000,
        avgAdmissionValue: 55000,
        activeStudents: 120,
        retainerFee: 20000,
        performanceRate: 0,
      },
    ],
    memberships: [],
    invitations: [],
    branches: [],
    sessions: [],
    leads,
    feeAccounts: [],
    payments: [],
    webhookIdempotency: [],
    tasks: [],
    interactions: [],
    consents: [],
    outboundDailyCounts: [],
    auditLogs: [],
  };
}

if (process.argv[2] === '--worker') {
  const workerName = process.argv[3];
  const instanceKey = process.argv[4];
  const barrierFile = process.argv[5];
  const pool = new pg.Pool(resolvePgPoolConfig(databaseUrl, process.env));
  try {
    const persistence = new PostgresTenantPersistence({ executor: pool, instanceKey });
    const loaded = await persistence.loadWithVersionAsync();
    assert.ok(loaded, 'Expected seeded v1 snapshot');
    fs.writeFileSync(`${barrierFile}.${workerName}`, 'ready');
    const deadline = Date.now() + 8000;
    while (!fs.existsSync(`${barrierFile}.A`) || !fs.existsSync(`${barrierFile}.B`)) {
      if (Date.now() > deadline) throw new Error('Barrier timeout');
      await new Promise((r) => setTimeout(r, 15));
    }

    let status = 'first_commit';
    try {
      const nextSnapshot = {
        ...loaded.snapshot,
        leads: [...loaded.snapshot.leads, ...makeSnapshot(workerName, `Lead_${workerName}`).leads],
      };
      await persistence.saveAsync(nextSnapshot, { expectedVersion: loaded.version });
    } catch (err) {
      if (!(err instanceof SnapshotVersionConflictError)) throw err;
      status = 'retried_after_409';
      const refreshed = await persistence.loadWithVersionAsync();
      assert.ok(refreshed);
      const merged = {
        ...refreshed.snapshot,
        leads: [...refreshed.snapshot.leads, ...makeSnapshot(workerName, `Lead_${workerName}`).leads],
      };
      await persistence.saveAsync(merged, { expectedVersion: refreshed.version });
    }

    const rateLimiter = new PostgresRateLimitStore(pool, { nowFn: () => 1_765_500_000_000 });
    const limitHits = [];
    for (let i = 0; i < 6; i++) {
      const res = await rateLimiter.hit(`two-proc:${instanceKey}`, 60_000, 10);
      limitHits.push(res.allowed);
    }

    console.log(JSON.stringify({ workerName, status, allowedHits: limitHits.filter(Boolean).length }));
  } finally {
    await pool.end();
  }
  process.exit(0);
}

const runKey = `ci-race-${Date.now()}`;
const barrierBase = path.join(fs.mkdtempSync(path.join(process.cwd(), '.tmp-pg-race-')), 'barrier');
const coordPool = new pg.Pool(resolvePgPoolConfig(databaseUrl, process.env));

try {
  const m001 = fs.readFileSync(path.resolve('docs/migrations/001_initial_schema.sql'), 'utf8');
  const m002 = fs.readFileSync(path.resolve('docs/migrations/002_remediation_tables.sql'), 'utf8');
  const coordPersistence = new PostgresTenantPersistence({ executor: coordPool, instanceKey: runKey });
  await coordPersistence.applyMigrations([
    { version: '001_initial_schema.sql', sql: m001 },
    { version: '002_remediation_tables.sql', sql: m002 },
  ]);
  await coordPersistence.saveAsync(makeSnapshot('seed'), { expectedVersion: 0 });

  const runWorker = (id) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--experimental-strip-types', path.resolve('scripts/test-postgres-integration.mjs'), '--worker', id, runKey, barrierBase],
        { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stderr += d.toString()));
      child.on('exit', (code) => {
        if (code !== 0) {
          reject(new Error(`Worker ${id} exited with code ${code}: ${stderr || stdout}`));
          return;
        }
        resolve(JSON.parse(stdout.trim()));
      });
    });

  const [resA, resB] = await Promise.all([runWorker('A'), runWorker('B')]);
  const statuses = new Set([resA.status, resB.status]);
  assert.ok(statuses.has('first_commit'), `Expected one first_commit, got ${JSON.stringify([resA, resB])}`);
  assert.ok(statuses.has('retried_after_409'), `Expected one retried_after_409, got ${JSON.stringify([resA, resB])}`);

  const finalLoaded = await coordPersistence.loadWithVersionAsync();
  assert.equal(finalLoaded?.version, 3);
  const names = finalLoaded?.snapshot.leads.map((l) => l.studentName).sort();
  assert.deepEqual(names, ['Lead_A', 'Lead_B']);
  assert.equal(resA.allowedHits + resB.allowedHits, 10, 'Cross-process rate limit of 10 must allow exactly 10 hits across A+B');

  console.log(JSON.stringify({ ok: true, runKey, workers: [resA, resB], finalVersion: finalLoaded?.version, leads: names }));
} finally {
  fs.rmSync(path.dirname(barrierBase), { recursive: true, force: true });
  await coordPool.end();
}
