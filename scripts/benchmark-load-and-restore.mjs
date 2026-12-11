import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/app.ts';
import { TenantDataStore } from '../src/utils/tenantEngine.ts';
import { JsonFileTenantPersistence } from '../src/utils/tenantPersistence.ts';

function percentile(values, pct) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-benchmark-'));
const dbFile = path.join(tmpDir, 'benchmark-tenants.json');

try {
  // 1. Seed 10,000 student fee + lead records and time SHA-256 backup + full restore drill
  const persistence = new JsonFileTenantPersistence(dbFile);
  const store = new TenantDataStore(persistence);
  const { institute } = store.createInstitute({
    ownerUserId: 'uid-bench-owner',
    ownerEmail: 'owner@bench.test',
    ownerName: 'Benchmark Owner',
    name: 'Scale Drill Institute',
    city: 'Mumbai',
    segment: 'Coaching',
  });

  const seedStart = performance.now();
  const leadsBatch = Array.from({ length: 5000 }, (_, i) => ({
    instituteId: institute.id,
    studentName: `Lead Student ${i}`,
    guardianName: `Guardian ${i}`,
    phone: `9${String(100000000 + i).slice(0, 9)}`,
    courseInterest: 'NEET Target',
    source: 'Meta Ads',
    campaign: 'Scale-Drill',
    stage: 'New',
    temperature: 'Warm',
    decisionMaker: 'Parent',
    assignedTo: 'Owner',
    createdAt: '2026-12-11T00:00:00Z',
    firstContactedAt: null,
    responseMinutes: null,
    demoSlot: null,
    feeValue: 60000,
    lostReason: null,
    preferredLanguage: 'Hindi',
    lastNote: 'Synthetic benchmark seed',
  }));
  const feesBatch = Array.from({ length: 5000 }, (_, i) => ({
    id: `fee-bench-${i}`,
    instituteId: institute.id,
    studentName: `Fee Student ${i}`,
    guardianName: `Fee Guardian ${i}`,
    phone: `8${String(100000000 + i).slice(0, 9)}`,
    classBatch: 'Batch A',
    termLabel: 'Term 1',
    totalFee: 50000,
    concessionAmount: 0,
    concessionReason: null,
    concessionApprover: null,
    paidAmount: 25000,
    dueDate: '2026-12-20',
    daysOverdue: 0,
    paymentMode: 'UPI',
    reconciliationStatus: 'Matched',
    autoPayEnrolled: false,
    holdSensitive: false,
    holdReason: null,
    promiseStatus: 'None',
    promiseDate: null,
    promiseAmount: null,
    preferredLanguage: 'English',
    cadenceStage: 'Manual review',
    lastOutboundAt: null,
  }));

  // Direct snapshot write to benchmark 10,000-row restore/backup scale
  const snap = persistence.load();
  assert.ok(snap);
  snap.leads.push(...leadsBatch.map((l, idx) => ({ ...l, id: `lead-bench-${idx}` })));
  snap.feeAccounts.push(...feesBatch);
  persistence.save(snap);
  const seedMs = Math.round(performance.now() - seedStart);

  const backupStart = performance.now();
  const backupMeta = persistence.createBackupSnapshot('load-10k', snap);
  const backupMs = Math.round(performance.now() - backupStart);

  const restoreStart = performance.now();
  const restored = persistence.restoreFromBackupFile(backupMeta.filePath);
  const restoreMs = Math.round(performance.now() - restoreStart);
  assert.equal(restored.leads.length, 5000);
  assert.equal(restored.feeAccounts.length, 5000);

  // 2. Boot Express API over restored 10k-record store and execute 1,000 concurrent/batched HTTP requests
  const reloadedStore = new TenantDataStore(persistence);
  const app = createApp({
    store: reloadedStore,
    verifyToken: async () => ({
      userId: 'uid-bench-owner',
      email: 'owner@bench.test',
      emailVerified: true,
      mfaVerified: true,
    }),
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const totalRequests = 1000;
    const concurrency = 50;
    const latencies = [];
    let failures = 0;

    const benchStart = performance.now();
    for (let offset = 0; offset < totalRequests; offset += concurrency) {
      const batch = Array.from({ length: Math.min(concurrency, totalRequests - offset) }, async (_, j) => {
        const idx = offset + j;
        const reqStart = performance.now();
        const url =
          idx % 2 === 0
            ? `${baseUrl}/api/health`
            : `${baseUrl}/api/tenants/${institute.id}/fee-accounts?limit=50&offset=${(idx * 10) % 4000}`;
        const res = await fetch(url, {
          headers: idx % 2 === 0 ? {} : { Authorization: 'Bearer bench-token' },
        });
        await res.arrayBuffer();
        latencies.push(performance.now() - reqStart);
        if (!res.ok) failures += 1;
      });
      await Promise.all(batch);
    }
    const benchMs = Math.round(performance.now() - benchStart);
    assert.equal(failures, 0, `Expected 0 failed HTTP requests across 1,000 load calls, got ${failures}`);

    const p50Ms = percentile(latencies, 50);
    const p95Ms = percentile(latencies, 95);
    assert.ok(p95Ms < 500, `Expected p95 latency under 500ms, got ${p95Ms}ms`);

    console.log(
      JSON.stringify({
        ok: true,
        seededRecords: 10000,
        seedMs,
        backupSizeBytes: backupMeta.sizeBytes,
        backupMs,
        restoreMs,
        totalRequests,
        concurrency,
        failures,
        totalLoadMs: benchMs,
        p50Ms,
        p95Ms,
      }),
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
