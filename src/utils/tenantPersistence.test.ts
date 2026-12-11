import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import type { AccessContext } from './rbac.ts';
import { TenantDataStore } from './tenantEngine.ts';
import {
  JsonFileTenantPersistence,
  PostgresTenantPersistence,
  SnapshotVersionConflictError,
  type SqlQueryExecutor,
} from './tenantPersistence.ts';

const TOKENS: Record<string, AccessContext> = {
  'tok-owner': { userId: 'uid-owner', email: 'owner@school.test', emailVerified: true },
  'tok-staff': { userId: 'uid-staff', email: 'staff@school.test', emailVerified: true },
  'tok-super-mfa': { userId: 'uid-super', email: 'super@eduyield.in', emailVerified: true, mfaVerified: true },
};

async function startTempServer(dataFile: string, secret: string) {
  const store = new TenantDataStore(new JsonFileTenantPersistence(dataFile));
  const app = createApp({
    store,
    enableAi: false,
    enablePaymentWebhooks: true,
    razorpayWebhookSecret: secret,
    superAdminUserIds: ['uid-super'],
    verifyToken: async (token) => {
      const actor = TOKENS[token];
      if (!actor) throw Object.assign(new Error('Invalid session.'), { statusCode: 401 });
      return actor;
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('JsonFileTenantPersistence survives full server restart preserving RBAC revocation, ledger, and webhook idempotency', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-persist-'));
  const dataFile = path.join(tmpDir, 'tenants.json');
  const secret = 'persist-test-secret';

  try {
    let instId = '';
    let accId = '';
    const webhookBody = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_persist_1',
            order_id: 'ord_persist_1',
            amount: 1000000, // ₹10,000
            currency: 'INR',
            status: 'captured',
            notes: {} as Record<string, string>,
          },
        },
      },
    };
    let rawWebhook = '';
    let webhookSig = '';

    // Server lifecycle 1
    const s1 = await startTempServer(dataFile, secret);
    try {
      const createInst = await fetch(`${s1.baseUrl}/api/tenants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner' },
        body: JSON.stringify({ name: 'Persistent Academy', city: 'Pune', segment: 'Coaching' }),
      });
      assert.equal(createInst.status, 201);
      instId = ((await createInst.json()) as { institute: { id: string } }).institute.id;

      // Invite & accept staff, then revoke before shutdown
      const inv = await fetch(`${s1.baseUrl}/api/tenants/${instId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner' },
        body: JSON.stringify({ email: 'staff@school.test', role: 'Accountant' }),
      });
      const { inviteToken } = (await inv.json()) as { inviteToken: string };

      const accInv = await fetch(`${s1.baseUrl}/api/invites/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-staff' },
        body: JSON.stringify({ token: inviteToken }),
      });
      assert.equal(accInv.status, 200);

      const rev = await fetch(`${s1.baseUrl}/api/tenants/${instId}/members/uid-staff/revoke`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-owner' },
      });
      assert.equal(rev.status, 200);

      // Create fee account and apply webhook payment
      const feeRes = await fetch(`${s1.baseUrl}/api/tenants/${instId}/fee-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner' },
        body: JSON.stringify({
          studentName: 'Aarav',
          guardianName: 'Rajesh',
          phone: '9876543210',
          classBatch: 'NEET',
          totalFee: 40000,
          paidAmount: 5000,
          dueDate: '2026-12-15',
        }),
      });
      accId = ((await feeRes.json()) as { account: { id: string } }).account.id;

      webhookBody.payload.payment.entity.notes = { instituteId: instId, accountId: accId };
      rawWebhook = JSON.stringify(webhookBody);
      webhookSig = createHmac('sha256', secret).update(rawWebhook).digest('hex');

      const wh1 = await fetch(`${s1.baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': webhookSig,
          'x-razorpay-event-id': 'evt_persist_1',
        },
        body: rawWebhook,
      });
      assert.equal(wh1.status, 202);
    } finally {
      await s1.close();
    }

    assert.equal(fs.existsSync(dataFile), true);

    // Server lifecycle 2 (fresh store hydrated from disk)
    const s2 = await startTempServer(dataFile, secret);
    try {
      const health = (await (await fetch(`${s2.baseUrl}/api/health`)).json()) as { persistenceMode: string };
      assert.equal(health.persistenceMode, 'configured');

      // Revoked staff remains blocked after restart
      const revokedRead = await fetch(`${s2.baseUrl}/api/tenants/${instId}/fee-accounts`, {
        headers: { Authorization: 'Bearer tok-staff' },
      });
      assert.equal(revokedRead.status, 403);

      // Owner sees persisted ₹15,000 paidAmount (₹5,000 opening + ₹10,000 webhook) & receipt
      const feesRead = await fetch(`${s2.baseUrl}/api/tenants/${instId}/fee-accounts`, {
        headers: { Authorization: 'Bearer tok-owner' },
      });
      assert.equal(feesRead.status, 200);
      const feesJson = (await feesRead.json()) as {
        accounts: Array<{ id: string; paidAmount: number; reconciliationStatus: string }>;
        receipts: Array<{ id: string }>;
      };
      const persistedAcc = feesJson.accounts.find((a) => a.id === accId)!;
      assert.equal(persistedAcc.paidAmount, 15000);
      assert.equal(persistedAcc.reconciliationStatus, 'Matched');
      assert.equal(feesJson.receipts.length, 1);

      // Replaying same webhook event after restart must STILL deduplicate!
      const whReplay = await fetch(`${s2.baseUrl}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': webhookSig,
          'x-razorpay-event-id': 'evt_persist_1',
        },
        body: rawWebhook,
      });
      assert.equal(whReplay.status, 202);
      const replayJson = (await whReplay.json()) as { duplicate: boolean };
      assert.equal(replayJson.duplicate, true);
    } finally {
      await s2.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('JsonFileTenantPersistence backup/restore & HTTP /api/admin/backups enforce SHA-256 verification and MFA', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-bak-'));
  const dataFile = path.join(tmpDir, 'tenants.json');
  try {
    const srv = await startTempServer(dataFile, 'sec');
    let backupFileName = '';
    try {
      const createInst = await fetch(`${srv.baseUrl}/api/tenants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-owner' },
        body: JSON.stringify({ name: 'Backup Academy', city: 'Jaipur', segment: 'School' }),
      });
      assert.equal(createInst.status, 201);

      // Non-SuperAdmin rejected (403)
      const nonAdmin = await fetch(`${srv.baseUrl}/api/admin/backups`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-owner' },
      });
      assert.equal(nonAdmin.status, 403);

      // MFA SuperAdmin creates SHA-256 verified backup (201)
      const okBak = await fetch(`${srv.baseUrl}/api/admin/backups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-super-mfa' },
        body: JSON.stringify({ label: 'predeploy' }),
      });
      assert.equal(okBak.status, 201);
      const bakJson = (await okBak.json()) as { backup: { name: string; sha256: string } };
      assert.ok(bakJson.backup.sha256.length === 64);
      backupFileName = bakJson.backup.name;

      const listRes = await fetch(`${srv.baseUrl}/api/admin/backups`, {
        headers: { Authorization: 'Bearer tok-super-mfa' },
      });
      assert.equal(listRes.status, 200);
      assert.equal(((await listRes.json()) as { backups: Array<{ name: string }> }).backups.length, 1);
    } finally {
      await srv.close();
    }

    const persistence = new JsonFileTenantPersistence(dataFile);
    const listed = persistence.listBackupSnapshots();
    assert.equal(listed[0].name, backupFileName);

    // Overwrite live file cleanly & prove restore recovers original institute
    const storeOverwrite = new TenantDataStore(persistence);
    storeOverwrite.createInstitute({
      ownerUserId: 'uid-owner',
      ownerEmail: 'owner@school.test',
      ownerName: 'Owner',
      name: 'Post-Backup Extra',
      city: 'Delhi',
      segment: 'Coaching',
    });
    assert.equal(persistence.load()!.institutes.length, 2);

    const restored = persistence.restoreFromBackupFile(listed[0].filePath);
    assert.equal(restored.institutes.length, 1);
    assert.equal(restored.institutes[0].name, 'Backup Academy');

    // Tampering with snapshot inside backup fails SHA-256 verification
    const rawEnvelope = JSON.parse(fs.readFileSync(listed[0].filePath, 'utf8')) as {
      snapshot: { institutes: Array<{ name: string }> };
    };
    rawEnvelope.snapshot.institutes[0].name = 'Tampered Academy';
    const tamperedPath = path.join(tmpDir, 'tampered.json');
    fs.writeFileSync(tamperedPath, JSON.stringify(rawEnvelope), 'utf8');
    assert.throws(() => persistence.restoreFromBackupFile(tamperedPath), /SHA-256 digest mismatch/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PostgresTenantPersistence enforces transactional version CAS, idempotent migrations, and SHA-256 integrity', async () => {
  const rows = new Map<string, { version: number; sha256: string; snapshot_json: string }>();
  const migrations = new Map<string, string>();
  const executedSql: string[] = [];

  function createTransactionalExecutor(): SqlQueryExecutor {
    return {
      async connect() {
        let txStage = new Map<string, { version: number; sha256: string; snapshot_json: string }>();
        let txMigrations = new Map<string, string>();
        let inTx = false;
        const exec = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          executedSql.push(sql);
          if (/^BEGIN$/i.test(sql.trim())) {
            inTx = true;
            txStage = new Map(Array.from(rows.entries(), ([k, v]) => [k, { ...v }]));
            txMigrations = new Map(migrations);
            return { rows: [] as T[] };
          }
          if (/^COMMIT$/i.test(sql.trim())) {
            rows.clear();
            for (const [k, v] of txStage) rows.set(k, v);
            migrations.clear();
            for (const [k, v] of txMigrations) migrations.set(k, v);
            inTx = false;
            return { rows: [] as T[] };
          }
          if (/^ROLLBACK$/i.test(sql.trim())) {
            inTx = false;
            return { rows: [] as T[] };
          }
          const activeRows = inTx ? txStage : rows;
          const activeMigrations = inTx ? txMigrations : migrations;
          if (/SELECT version, checksum FROM eduyield_schema_migrations/i.test(sql)) {
            return {
              rows: Array.from(activeMigrations.entries(), ([version, checksum]) => ({ version, checksum })) as T[],
            };
          }
          if (/INSERT INTO eduyield_schema_migrations/i.test(sql)) {
            const [version, checksum] = params as [string, string];
            activeMigrations.set(version, checksum);
            return { rows: [] as T[] };
          }
          if (/SELECT version FROM eduyield_state_snapshots/i.test(sql)) {
            const [id] = params as [string];
            const found = activeRows.get(id);
            return { rows: (found ? [{ version: found.version }] : []) as T[] };
          }
          if (/INSERT INTO eduyield_state_snapshots/i.test(sql)) {
            const [id, version, sha256, serialized] = params as [string, number, string, string];
            activeRows.set(id, { version, sha256, snapshot_json: serialized });
            return { rows: [] as T[] };
          }
          if (/SELECT version, sha256, snapshot_json FROM eduyield_state_snapshots/i.test(sql)) {
            const [id] = params as [string];
            const found = activeRows.get(id);
            return { rows: (found ? [found] : []) as T[] };
          }
          return { rows: [] as T[] };
        };
        return {
          query: exec,
          release() {},
        };
      },
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const client = await this.connect!();
        return client.query<T>(sql, params);
      },
    };
  }

  const fakePool = createTransactionalExecutor();
  const writerA = new PostgresTenantPersistence({ executor: fakePool, instanceKey: 'pilot-mumbai' });
  const writerB = new PostgresTenantPersistence({ executor: fakePool, instanceKey: 'pilot-mumbai' });

  await assert.rejects(
    () => writerA.initializeRelationalSchema('DROP TABLE tenants;'),
    /Destructive SQL/,
  );

  const sql001 = fs.readFileSync(path.resolve('docs/migrations/001_initial_schema.sql'), 'utf8');
  const sql002 = fs.readFileSync(path.resolve('docs/migrations/002_remediation_tables.sql'), 'utf8');
  const firstMigrate = await writerA.applyMigrations([
    { version: '001_initial_schema.sql', sql: sql001 },
    { version: '002_remediation_tables.sql', sql: sql002 },
  ]);
  assert.deepEqual(firstMigrate.applied, ['001_initial_schema.sql', '002_remediation_tables.sql']);
  assert.deepEqual(firstMigrate.skipped, []);

  // Re-running identical migrations skips cleanly without re-executing DDL
  const secondMigrate = await writerA.applyMigrations([
    { version: '001_initial_schema.sql', sql: sql001 },
    { version: '002_remediation_tables.sql', sql: sql002 },
  ]);
  assert.deepEqual(secondMigrate.applied, []);
  assert.deepEqual(secondMigrate.skipped, ['001_initial_schema.sql', '002_remediation_tables.sql']);

  const storeA = new TenantDataStore();
  const createdA = storeA.createInstitute({
    ownerUserId: 'uid-pg-1',
    ownerEmail: 'pg@school.test',
    ownerName: 'PG Owner',
    name: 'Cloud SQL School',
    city: 'Mumbai',
    segment: 'School',
  });
  const savedV1 = await writerA.saveAsync(storeA.exportSnapshot());
  assert.equal(savedV1.version, 1);
  assert.equal(savedV1.sha256.length, 64);

  // Simulate second instance loading v1 before A writes v2
  const loadedB = await writerB.loadAsync();
  assert.equal(loadedB?.institutes[0].name, 'Cloud SQL School');

  storeA.addLead(
    {
      instituteId: createdA.institute.id,
      studentName: 'Instance A Lead',
      guardianName: 'Guardian A',
      phone: '9876500001',
      courseInterest: 'Class 6',
      source: 'Walk-in QR',
      campaign: 'Walk-in Desk',
      stage: 'New',
      temperature: 'Warm',
      decisionMaker: 'Parent',
      assignedTo: 'Counsellor',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 45000,
      lostReason: null,
      preferredLanguage: 'English',
      lastNote: 'Enquired at gate.',
    },
    'uid-pg-1',
    'Institution Owner',
  );
  const savedV2 = await writerA.saveAsync(storeA.exportSnapshot());
  assert.equal(savedV2.version, 2);

  // Stale writerB write loses CAS race and must throw 409 without overwriting A's lead
  await assert.rejects(
    () => writerB.saveAsync(loadedB!),
    (err: unknown) =>
      err instanceof SnapshotVersionConflictError &&
      err.statusCode === 409 &&
      err.expectedVersion === 1 &&
      err.actualVersion === 2,
  );
  assert.equal((await writerB.loadAsync())!.leads.length, 1);

  // After reloading latest state, writerB retries and succeeds at version 3 preserving both updates
  const refreshedB = await writerB.loadAsync();
  assert.ok(refreshedB);
  const storeB = new TenantDataStore({
    load: () => refreshedB,
    save: () => undefined,
  });
  storeB.addLead(
    {
      instituteId: createdA.institute.id,
      studentName: 'Instance B Lead',
      guardianName: 'Guardian B',
      phone: '9876500002',
      courseInterest: 'Class 7',
      source: 'Google Ads',
      campaign: 'Search 2026',
      stage: 'New',
      temperature: 'Hot',
      decisionMaker: 'Parent',
      assignedTo: 'Counsellor',
      firstContactedAt: null,
      responseMinutes: null,
      demoSlot: null,
      feeValue: 50000,
      lostReason: null,
      preferredLanguage: 'Hindi',
      lastNote: 'Online callback.',
    },
    'uid-pg-1',
    'Institution Owner',
  );
  const savedV3 = await writerB.saveAsync(storeB.exportSnapshot());
  assert.equal(savedV3.version, 3);
  assert.equal((await writerA.loadAsync())!.leads.length, 2);

  // Corrupt stored JSON without updating hash -> fail closed
  const corrupted = rows.get('pilot-mumbai')!;
  corrupted.snapshot_json = corrupted.snapshot_json.replace('Cloud SQL School', 'Hacked School');
  await assert.rejects(() => writerA.loadAsync(), /SHA-256 integrity mismatch/);
});

test('server.ts refuses to boot in NODE_ENV=production without DATABASE_URL or ALLOW_FILE_PERSISTENCE=true', () => {
  const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
  const res = spawnSync(process.execPath, [tsxCli, path.resolve('server.ts')], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: '',
      ALLOW_FILE_PERSISTENCE: '',
    },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.notEqual(res.status, 0);
  assert.match(`${res.stdout}\n${res.stderr}`, /DATABASE_URL is required|Production startup refused/);
});
