import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PostgresRateLimitStore } from './rateLimiter.ts';
import {
  createPostgresSnapshotAdapter,
  PostgresTenantPersistence,
  SnapshotVersionConflictError,
  type SqlPoolClient,
  type SqlQueryExecutor,
  type TenantStoreSnapshot,
} from './tenantPersistence.ts';

function wrapPgliteExecutor(db: PGlite): SqlQueryExecutor {
  const client: SqlPoolClient = {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
      if (!params || params.length === 0) {
        const results = await db.exec(sql);
        const last = results.at(-1);
        return { rows: (last?.rows ?? []) as T[] };
      }
      const res = await db.query<T>(sql, params);
      return { rows: res.rows };
    },
    release() {
      // Single embedded engine session
    },
  };

  return {
    query: client.query.bind(client),
    async connect() {
      return client;
    },
  };
}

function makeSnapshot(tag: string, studentName = 'Live Postgres Student'): TenantStoreSnapshot {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    institutes: [
      {
        id: 'inst-pg-live',
        name: `Live PG Institute (${tag})`,
        city: 'Mumbai',
        segment: 'School',
        deskMode: 'both',
        monthlyAdSpend: 15000,
        avgAdmissionValue: 65000,
        activeStudents: 420,
        retainerFee: 25000,
        performanceRate: 0,
      },
    ],
    memberships: [],
    invitations: [],
    branches: [],
    sessions: [],
    leads: [
      {
        id: `lead-${tag}`,
        instituteId: 'inst-pg-live',
        studentName,
        guardianName: 'Guardian Rao',
        phone: '+91 9820011223',
        courseInterest: 'Class 11 Science',
        source: 'Meta Ads',
        campaign: 'PG-CAS',
        stage: 'New',
        temperature: 'Hot',
        decisionMaker: 'Parent',
        assignedTo: 'Owner',
        createdAt: '2026-12-11T00:00:00Z',
        firstContactedAt: null,
        responseMinutes: null,
        demoSlot: null,
        feeValue: 65000,
        lostReason: null,
        preferredLanguage: 'English',
        lastNote: tag,
      },
    ],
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

test('Real PostgreSQL (PGlite): applies 001 & 002 migrations idempotently, enforces 409 CAS without lost updates, recovers queued writes, and shares rate limits', async () => {
  const db = new PGlite();
  await db.waitReady;

  try {
    const executor = wrapPgliteExecutor(db);
    const m001 = fs.readFileSync(path.resolve('docs/migrations/001_initial_schema.sql'), 'utf8');
    const m002 = fs.readFileSync(path.resolve('docs/migrations/002_remediation_tables.sql'), 'utf8');

    const pgInstanceA = new PostgresTenantPersistence({ executor, instanceKey: 'live-cluster-a' });
    const pgInstanceB = new PostgresTenantPersistence({ executor, instanceKey: 'live-cluster-a' });

    const firstMig = await pgInstanceA.applyMigrations([
      { version: '001_initial_schema.sql', sql: m001 },
      { version: '002_remediation_tables.sql', sql: m002 },
    ]);
    assert.deepEqual(firstMig.applied, ['001_initial_schema.sql', '002_remediation_tables.sql']);

    const secondMig = await pgInstanceB.applyMigrations([
      { version: '001_initial_schema.sql', sql: m001 },
      { version: '002_remediation_tables.sql', sql: m002 },
    ]);
    assert.deepEqual(secondMig.applied, []);
    assert.deepEqual(secondMig.skipped, ['001_initial_schema.sql', '002_remediation_tables.sql']);

    // Instance A initializes snapshot v1
    const v1 = await pgInstanceA.saveAsync(makeSnapshot('v1'), { expectedVersion: 0 });
    assert.equal(v1.version, 1);

    // Both A and B hydrate v1
    const aRead = await pgInstanceA.loadWithVersionAsync();
    const bRead = await pgInstanceB.loadWithVersionAsync();
    assert.equal(aRead?.version, 1);
    assert.equal(bRead?.version, 1);

    // Instance A commits v2
    const v2 = await pgInstanceA.saveAsync(makeSnapshot('v2', 'Lead From Instance A'), { expectedVersion: 1 });
    assert.equal(v2.version, 2);

    // Instance B attempts stale write against v1 -> must throw real 409 SnapshotVersionConflictError
    await assert.rejects(
      () => pgInstanceB.saveAsync(makeSnapshot('stale-b', 'Stale Overwrite'), { expectedVersion: 1 }),
      (err: unknown) => err instanceof SnapshotVersionConflictError && err.statusCode === 409 && err.actualVersion === 2,
    );

    // Instance B refreshes v2 and retries merging A's lead -> commits v3 with zero lost updates
    const bLatest = await pgInstanceB.loadWithVersionAsync();
    assert.equal(bLatest?.version, 2);
    const merged: TenantStoreSnapshot = {
      ...bLatest!.snapshot,
      leads: [...bLatest!.snapshot.leads, ...makeSnapshot('b-merged', 'Lead From Instance B').leads],
    };
    const v3 = await pgInstanceB.saveAsync(merged, { expectedVersion: bLatest!.version });
    assert.equal(v3.version, 3);

    const finalRead = await pgInstanceA.loadAsync();
    assert.equal(finalRead?.leads.length, 2);
    assert.ok(finalRead?.leads.some((l) => l.studentName === 'Lead From Instance A'));
    assert.ok(finalRead?.leads.some((l) => l.studentName === 'Lead From Instance B'));

    // Verify PostgresSnapshotAdapter recovers cleanly after an upstream version conflict
    const adapterInst = new PostgresTenantPersistence({ executor, instanceKey: 'adapter-recovery' });
    await adapterInst.ensureSnapshotTable();
    const bridge = createPostgresSnapshotAdapter(adapterInst);
    await bridge.hydrate();
    // Simulate concurrent conflict on key before adapter writes
    await adapterInst.saveAsync(makeSnapshot('external'), { expectedVersion: 0 });
    // Now reset adapter version to stale 0 to trigger conflict inside adapter queue, then resync
    const conflictBridge = createPostgresSnapshotAdapter(
      new PostgresTenantPersistence({ executor, instanceKey: 'adapter-recovery' }),
    );
    conflictBridge.save(makeSnapshot('stale-queued'));
    await assert.rejects(() => conflictBridge.flushPending(), SnapshotVersionConflictError);
    // Re-hydrate & enqueue valid follow-up write -> queue must NOT stay poisoned!
    await conflictBridge.hydrate();
    conflictBridge.save(makeSnapshot('recovered-write', 'Recovered After Conflict'));
    await conflictBridge.flushPending();
    const recovered = await adapterInst.loadAsync();
    assert.equal(recovered?.leads[0].studentName, 'Recovered After Conflict');

    // Cross-instance PostgresRateLimitStore against live SQL ON CONFLICT DO UPDATE upsert
    const fixedNow = 1_765_000_000_000;
    const limiterA = new PostgresRateLimitStore(executor, { nowFn: () => fixedNow });
    const limiterB = new PostgresRateLimitStore(executor, { nowFn: () => fixedNow + 200 });

    for (let i = 1; i <= 9; i++) {
      const hit = await limiterA.hit('tenant-api:103.5.1.10', 60_000, 10);
      assert.equal(hit.allowed, true);
      assert.equal(hit.remaining, 10 - i);
    }
    const tenthOnB = await limiterB.hit('tenant-api:103.5.1.10', 60_000, 10);
    assert.equal(tenthOnB.allowed, true);
    assert.equal(tenthOnB.remaining, 0);

    const eleventhOnA = await limiterA.hit('tenant-api:103.5.1.10', 60_000, 10);
    assert.equal(eleventhOnA.allowed, false);
    assert.equal(eleventhOnA.remaining, 0);
  } finally {
    await db.close();
  }
});
