import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import type { AccessContext } from './rbac.ts';
import { TenantDataStore } from './tenantEngine.ts';
import { JsonFileTenantPersistence, PostgresTenantPersistence, type SqlQueryExecutor } from './tenantPersistence.ts';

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

test('PostgresTenantPersistence initializes schema non-destructively and verifies JSONB SHA-256 integrity', async () => {
  const rows = new Map<string, { version: number; sha256: string; snapshot_json: string }>();
  const executedSql: string[] = [];
  const fakePool: SqlQueryExecutor = {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      executedSql.push(sql);
      if (/INSERT INTO eduyield_state_snapshots/i.test(sql)) {
        const [id, version, sha256, serialized] = params as [string, number, string, string];
        rows.set(id, { version, sha256, snapshot_json: serialized });
        return { rows: [] as T[] };
      }
      if (/SELECT version, sha256, snapshot_json FROM eduyield_state_snapshots/i.test(sql)) {
        const [id] = params as [string];
        const found = rows.get(id);
        return { rows: (found ? [found] : []) as T[] };
      }
      return { rows: [] as T[] };
    },
  };

  const pgPersistence = new PostgresTenantPersistence({ executor: fakePool, instanceKey: 'pilot-mumbai' });
  await assert.rejects(
    () => pgPersistence.initializeRelationalSchema('DROP TABLE tenants;'),
    /Destructive SQL/,
  );

  const migrationSql = fs.readFileSync(path.resolve('docs/migrations/001_initial_schema.sql'), 'utf8');
  await pgPersistence.initializeRelationalSchema(migrationSql);
  assert.ok(executedSql.some((s) => /CREATE TABLE IF NOT EXISTS eduyield_state_snapshots/i.test(s)));

  const store = new TenantDataStore();
  store.createInstitute({
    ownerUserId: 'uid-pg-1',
    ownerEmail: 'pg@school.test',
    ownerName: 'PG Owner',
    name: 'Cloud SQL School',
    city: 'Mumbai',
    segment: 'School',
  });
  const saved = await pgPersistence.saveAsync(store.exportSnapshot());
  assert.equal(saved.sha256.length, 64);

  const reloaded = await pgPersistence.loadAsync();
  assert.equal(reloaded?.institutes[0].name, 'Cloud SQL School');

  // Corrupt stored JSON without updating hash -> fail closed
  const corrupted = rows.get('pilot-mumbai')!;
  corrupted.snapshot_json = corrupted.snapshot_json.replace('Cloud SQL School', 'Hacked School');
  await assert.rejects(() => pgPersistence.loadAsync(), /SHA-256 integrity mismatch/);
});
