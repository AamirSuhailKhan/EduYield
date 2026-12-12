import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonFileTenantPersistence } from '../src/utils/tenantPersistence.ts';
import { TenantDataStore } from '../src/utils/tenantEngine.ts';

// 1. Verify atomic JSON persistence backup -> restore round-trip and corrupt snapshot fail-closed check
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-backup-verify-'));
try {
  const dbPath = path.join(tempDir, 'tenant-backup.json');
  const writerStore = new TenantDataStore(new JsonFileTenantPersistence(dbPath));
  const { institute } = writerStore.createInstitute({
    ownerUserId: 'uid-backup-owner',
    ownerEmail: 'backup@inst.test',
    ownerName: 'Backup Tester',
    name: 'Restore Drill Academy',
    city: 'Pune',
    segment: 'Coaching',
  });
  const acc = writerStore.addFeeAccount(
    {
      instituteId: institute.id,
      studentName: 'Restore Student',
      guardianName: 'Restore Guardian',
      phone: '9800009999',
      classBatch: 'Batch R1',
      termLabel: 'Term 1',
      totalFee: 30000,
      concessionAmount: 0,
      concessionReason: null,
      concessionApprover: null,
      paidAmount: 0,
      dueDate: '2026-12-20',
      daysOverdue: 0,
      paymentMode: 'UPI',
      reconciliationStatus: 'Pending',
      autoPayEnrolled: false,
      holdSensitive: false,
      holdReason: null,
      promiseStatus: 'None',
      promiseDate: null,
      promiseAmount: null,
      preferredLanguage: 'Hindi',
      cadenceStage: 'Manual review',
      lastOutboundAt: null,
    },
    'uid-backup-owner',
    'Institution Owner',
  );
  writerStore.recordPayment({
    instituteId: institute.id,
    accountId: acc.id,
    amount: 12000,
    mode: 'UPI',
    reference: 'UTR_RESTORE_01',
    source: 'manual',
    actorUserId: 'uid-backup-owner',
    actorRole: 'Institution Owner',
  });

  const persistence = new JsonFileTenantPersistence(dbPath);
  const restoredStore = new TenantDataStore(persistence);
  assert.equal(restoredStore.getInstitute(institute.id)?.name, 'Restore Drill Academy');
  assert.equal(restoredStore.listFeeAccounts(institute.id)[0].paidAmount, 12000);
  assert.equal(restoredStore.listReceipts(institute.id)[0].reference, 'UTR_RESTORE_01');

  const backupMeta = restoredStore.createVerifiedBackup('uid-backup-owner', 'ci');
  const listedBackups = restoredStore.listVerifiedBackups();
  assert.equal(listedBackups[0].name, backupMeta.name);
  const fullPath = persistence.listBackupSnapshots()[0].filePath;
  const restoredEnvelope = persistence.restoreFromBackupFile(fullPath);
  assert.equal(restoredEnvelope.institutes[0].id, institute.id);

  const badPath = path.join(tempDir, 'corrupt.json');
  fs.writeFileSync(badPath, JSON.stringify({ version: 999 }), 'utf8');
  assert.throws(() => new JsonFileTenantPersistence(badPath).load(), /Unsupported tenant store snapshot version/);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

// 2. Verify PostgreSQL migrations are non-destructive and transactional
for (const fileName of [
  '001_initial_schema.sql',
  '002_remediation_tables.sql',
  '003_durable_ops_and_epics.sql',
  '004_erp_os_modules.sql',
  '005_accounting_hr_calendar.sql',
]) {
  const migrationSql = fs.readFileSync(path.resolve('docs/migrations', fileName), 'utf8');
  assert.match(migrationSql, /^BEGIN;/m);
  assert.match(migrationSql, /^COMMIT;/m);
  assert.doesNotMatch(migrationSql.replace(/^--.*$/gm, ''), /\b(DROP\s+TABLE|TRUNCATE)\b/i);
}

// 3. Verify Firestore indexes JSON structure
const indexes = JSON.parse(fs.readFileSync(path.resolve('firestore.indexes.json'), 'utf8'));
assert.ok(Array.isArray(indexes.indexes) && indexes.indexes.length >= 4);

// 4. Verify .gitignore and scan source directories for accidental live credentials
const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
for (const entry of ['.env', '.data']) {
  assert.ok(gitignore.includes(entry), `.gitignore must ignore ${entry}`);
}

const forbiddenSecretPatterns = [
  /AIza[0-9A-Za-z_-]{30,}/,
  /rzp_live_[0-9A-Za-z]{10,}/,
  /sk_live_[0-9A-Za-z]{10,}/,
  /-----BEGIN (RSA |EC )?PRIVATE KEY-----/,
];

function walkFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (['node_modules', 'dist', '.git', '.data'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...walkFiles(full));
    else if (/\.(ts|tsx|js|mjs|cjs|rules|json|sql)$/.test(e.name)) files.push(full);
  }
  return files;
}

const scannedFiles = [...walkFiles(path.resolve('src')), path.resolve('server.ts'), path.resolve('.env.example')];
for (const file of scannedFiles) {
  const text = fs.readFileSync(file, 'utf8');
  for (const pat of forbiddenSecretPatterns) {
    assert.doesNotMatch(text, pat, `Potential hardcoded credential pattern detected in ${file}`);
  }
}

console.log(
  JSON.stringify({
    ok: true,
    backupRestoreVerified: true,
    migrationVerified: true,
    scannedFilesCount: scannedFiles.length,
  }),
);
