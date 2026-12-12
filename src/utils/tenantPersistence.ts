import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LaunchBlockerRecord, LaunchGateAuditEntry } from './launchGateRegistry.ts';
import type {
  AcademicSessionRecord,
  AuditLogEntry,
  B2bCreditNoteRecord,
  B2bInvoiceDraftRecord,
  BranchRecord,
  CommsChannelConfig,
  ConsentRecord,
  CourseCatalogEntry,
  ImportJobRecord,
  MerchantPaymentConfig,
  ParentSupportRequest,
  PaymentIntentRecord,
  PersistedInstallmentPlan,
  PersistedStageApprovalRequest,
  PersistedSupportImpersonationGrant,
  PublicDemoRequest,
  RefundRecord,
  ServerPaymentReceipt,
  SettlementReconciliationRecord,
  StaffInvitation,
  SupportTicketRecord,
  TenantDataClassification,
  TenantOnboardingChecklist,
  TenantSubscriptionRecord,
} from './tenantEngine.ts';
import type {
  ErpAttendanceSessionRecord,
  ErpClassBatchRecord,
  ErpExamMarkRecord,
  ErpExamTermRecord,
  ErpHomeworkRecord,
  ErpLibraryBookRecord,
  ErpLibraryLoanRecord,
  ErpStaffLeaveRecord,
  ErpStudentRecord,
  ErpSubstitutionRecord,
  ErpTimetableSlotRecord,
  ErpTransportAllocationRecord,
  ErpTransportRouteRecord,
  InstituteModuleEntitlements,
} from './erpEngine.ts';
import type {
  ErpAcademicEventRecord,
  ErpAccountingPeriodLockRecord,
  ErpExpenseRecord,
  ErpPayrollProfileRecord,
  ErpPayrollRunRecord,
} from './accountingPayrollEngine.ts';
import type { TenantMembership } from './rbac.ts';
import { syncSnapshotToRelationalTables } from './postgresRelationalSync.ts';
import type { FeeAccountRecord, Institute, LeadRecord, OperatorTask, TimelineInteraction } from './revenueLogic.ts';
import type { WorkflowExecutionRecord, WorkflowRuleDefinition } from './workflowEngine.ts';

export interface TenantStoreSnapshot {
  version: 1;
  savedAt: string;
  institutes: Institute[];
  memberships: Array<[string, TenantMembership]>;
  invitations: Array<[string, StaffInvitation]>;
  branches: BranchRecord[];
  sessions: AcademicSessionRecord[];
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  payments: ServerPaymentReceipt[];
  webhookIdempotency: string[];
  tasks: OperatorTask[];
  interactions: TimelineInteraction[];
  consents: Array<[string, ConsentRecord]>;
  outboundDailyCounts: Array<[string, number]>;
  auditLogs: AuditLogEntry[];
  importJobs?: ImportJobRecord[];
  parentRequests?: ParentSupportRequest[];
  refunds?: RefundRecord[];
  workflowRules?: WorkflowRuleDefinition[];
  workflowExecutions?: WorkflowExecutionRecord[];
  supportTickets?: SupportTicketRecord[];
  subscriptions?: Array<[string, TenantSubscriptionRecord]>;
  publicDemoRequests?: PublicDemoRequest[];
  installmentPlans?: Array<[string, PersistedInstallmentPlan]>;
  paymentIntents?: PaymentIntentRecord[];
  courses?: CourseCatalogEntry[];
  instituteStatuses?: Array<[string, 'active' | 'suspended' | 'offboarding']>;
  onboardingChecklists?: Array<[string, TenantOnboardingChecklist]>;
  stageApprovalRequests?: PersistedStageApprovalRequest[];
  supportGrants?: PersistedSupportImpersonationGrant[];
  settlementReconciliations?: SettlementReconciliationRecord[];
  launchGates?: LaunchBlockerRecord[];
  launchGateAuditTrail?: LaunchGateAuditEntry[];
  dataClassifications?: Array<[string, TenantDataClassification]>;
  merchantPaymentConfigs?: Array<[string, MerchantPaymentConfig]>;
  commsChannelConfigs?: Array<[string, CommsChannelConfig]>;
  b2bInvoiceDrafts?: B2bInvoiceDraftRecord[];
  b2bCreditNotes?: B2bCreditNoteRecord[];
  moduleEntitlements?: Array<[string, InstituteModuleEntitlements]>;
  classesBatches?: ErpClassBatchRecord[];
  erpStudents?: ErpStudentRecord[];
  attendanceSessions?: ErpAttendanceSessionRecord[];
  timetableSlots?: ErpTimetableSlotRecord[];
  substitutions?: ErpSubstitutionRecord[];
  homeworkAssignments?: ErpHomeworkRecord[];
  examTerms?: ErpExamTermRecord[];
  examMarks?: ErpExamMarkRecord[];
  staffLeaves?: ErpStaffLeaveRecord[];
  libraryBooks?: ErpLibraryBookRecord[];
  libraryLoans?: ErpLibraryLoanRecord[];
  transportRoutes?: ErpTransportRouteRecord[];
  transportAllocations?: ErpTransportAllocationRecord[];
  academicEvents?: ErpAcademicEventRecord[];
  expenses?: ErpExpenseRecord[];
  accountingPeriodLocks?: ErpAccountingPeriodLockRecord[];
  payrollProfiles?: ErpPayrollProfileRecord[];
  payrollRuns?: ErpPayrollRunRecord[];
}

export interface BackupSnapshotMetadata {
  name: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  savedAt: string;
  encrypted?: boolean;
}

export interface BackupEnvelope {
  version: 1;
  createdAt: string;
  label: string;
  sha256: string;
  snapshot: TenantStoreSnapshot;
}

export interface EncryptedBackupEnvelope {
  version: 2;
  encrypted: true;
  cipher: 'aes-256-gcm';
  createdAt: string;
  label: string;
  sha256: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

type AnyBackupEnvelope = BackupEnvelope | EncryptedBackupEnvelope;

function deriveBackupKey(secret: string): Buffer {
  return scryptSync(secret, 'eduyield-backup-aes256-v1', 32);
}

function encryptBackupEnvelope(params: {
  createdAt: string;
  label: string;
  sha256: string;
  snapshot: TenantStoreSnapshot;
  secret: string;
}): EncryptedBackupEnvelope {
  const key = deriveBackupKey(params.secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(params.snapshot), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    version: 2,
    encrypted: true,
    cipher: 'aes-256-gcm',
    createdAt: params.createdAt,
    label: params.label,
    sha256: params.sha256,
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptBackupEnvelope(envelope: EncryptedBackupEnvelope, secret: string): BackupEnvelope {
  if (!secret || secret.length < 16) {
    throw new Error('EDUYIELD_BACKUP_ENCRYPTION_KEY (min 16 chars) is required to restore an encrypted backup.');
  }
  if (envelope.cipher !== 'aes-256-gcm' || !envelope.iv || !envelope.authTag || !envelope.ciphertext) {
    throw new Error('Invalid encrypted EduYield backup envelope.');
  }
  const key = deriveBackupKey(secret);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  const snapshot = JSON.parse(decrypted) as TenantStoreSnapshot;
  return {
    version: 1,
    createdAt: envelope.createdAt,
    label: envelope.label,
    sha256: envelope.sha256,
    snapshot,
  };
}

export interface SqlPoolClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  release?(): void | Promise<void>;
}

export interface SqlQueryExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  connect?(): Promise<SqlPoolClient>;
}

export interface SqlMigrationFile {
  version: string;
  sql: string;
}

/**
 * Executes a callback inside an ACID SQL transaction with transaction-local
 * `app.current_institute_id` GUC (`SET LOCAL` semantics via `set_config(..., true)`),
 * compatible with Neon PgBouncer transaction pooling and PostgreSQL RLS policies.
 */
export async function withTenantTransaction<T>(
  executor: SqlQueryExecutor,
  tenantUuid: string,
  fn: (client: SqlPoolClient) => Promise<T>,
  options?: { roleName?: string },
): Promise<T> {
  const client: SqlPoolClient = executor.connect ? await executor.connect() : executor;
  let rolledBack = false;
  try {
    await client.query('BEGIN');
    if (options?.roleName) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(options.roleName)) {
        throw new Error('Invalid PostgreSQL role identifier.');
      }
      await client.query(`SET LOCAL ROLE ${options.roleName}`);
    }
    await client.query("SELECT set_config('app.current_institute_id', $1, true)", [tenantUuid]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (!rolledBack) {
      rolledBack = true;
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw err;
  } finally {
    if (client.release) {
      await client.release();
    }
  }
}

export class SnapshotVersionConflictError extends Error {
  readonly statusCode = 409;
  readonly code = 'SNAPSHOT_VERSION_CONFLICT';
  readonly expectedVersion: number;
  readonly actualVersion: number;

  constructor(expectedVersion: number, actualVersion: number) {
    super(`Snapshot version conflict: expected revision ${expectedVersion}, found ${actualVersion}.`);
    this.name = 'SnapshotVersionConflictError';
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export interface TenantPersistenceAdapter {
  load(): TenantStoreSnapshot | null;
  save(snapshot: TenantStoreSnapshot): void;
  createBackupSnapshot?(label?: string, snapshot?: TenantStoreSnapshot): BackupSnapshotMetadata;
  listBackupSnapshots?(): Array<Omit<BackupSnapshotMetadata, 'sha256'>>;
}

function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  const maybeToJson = value as { toJSON?: () => unknown };
  if (typeof maybeToJson.toJSON === 'function') {
    return canonicalJsonStringify(maybeToJson.toJSON());
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`).join(',')}}`;
}

function validateSnapshotShape(parsed: TenantStoreSnapshot, sourceLabel: string): TenantStoreSnapshot {
  if (
    !parsed ||
    parsed.version !== 1 ||
    !Array.isArray(parsed.institutes) ||
    !Array.isArray(parsed.leads) ||
    !Array.isArray(parsed.feeAccounts)
  ) {
    throw new Error(`Unsupported tenant store snapshot version in ${sourceLabel}`);
  }
  return parsed;
}

/**
 * Atomic JSON snapshot persistence using temp-file + rename so crashes never
 * leave half-written financial or membership state on disk.
 */
export class JsonFileTenantPersistence implements TenantPersistenceAdapter {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  load(): TenantStoreSnapshot | null {
    if (!fs.existsSync(this.filePath)) return null;
    const raw = fs.readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as TenantStoreSnapshot;
    return validateSnapshotShape(parsed, this.filePath);
  }

  save(snapshot: TenantStoreSnapshot): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private getBackupDir(): string {
    return path.join(path.dirname(this.filePath), 'backups');
  }

  createBackupSnapshot(label = 'manual', overrideSnapshot?: TenantStoreSnapshot): BackupSnapshotMetadata {
    const snapshot = overrideSnapshot ?? this.load();
    if (!snapshot) {
      throw new Error('Cannot create backup: no persisted or in-memory snapshot exists.');
    }
    const validated = validateSnapshotShape(snapshot, 'in-memory snapshot');
    const cleanLabel = label.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'manual';
    const createdAt = new Date().toISOString();
    const safeTs = createdAt.replace(/[:.]/g, '-');
    const serialized = JSON.stringify(validated);
    const sha256 = createHash('sha256').update(serialized).digest('hex');

    const backupDir = this.getBackupDir();
    fs.mkdirSync(backupDir, { recursive: true });
    const name = `backup-${safeTs}-${cleanLabel}.json`;
    const filePath = path.join(backupDir, name);
    const encryptionKey = process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY?.trim();
    if (encryptionKey && encryptionKey.length < 16) {
      throw new Error('EDUYIELD_BACKUP_ENCRYPTION_KEY must be at least 16 characters when configured.');
    }
    const envelope: AnyBackupEnvelope = encryptionKey
      ? encryptBackupEnvelope({
          createdAt,
          label: cleanLabel,
          sha256,
          snapshot: validated,
          secret: encryptionKey,
        })
      : {
          version: 1,
          createdAt,
          label: cleanLabel,
          sha256,
          snapshot: validated,
        };
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    const sizeBytes = fs.statSync(filePath).size;
    return { name, filePath, sizeBytes, sha256, savedAt: createdAt };
  }

  listBackupSnapshots(): Array<Omit<BackupSnapshotMetadata, 'sha256'>> {
    const backupDir = this.getBackupDir();
    if (!fs.existsSync(backupDir)) return [];
    return fs
      .readdirSync(backupDir)
      .filter((n) => n.startsWith('backup-') && n.endsWith('.json'))
      .map((name) => {
        const filePath = path.join(backupDir, name);
        const st = fs.statSync(filePath);
        return {
          name,
          filePath,
          sizeBytes: st.size,
          savedAt: st.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  restoreFromBackupFile(backupFilePath: string): TenantStoreSnapshot {
    const resolved = path.resolve(backupFilePath);
    const raw = fs.readFileSync(resolved, 'utf8');
    const parsed = JSON.parse(raw) as AnyBackupEnvelope;
    const envelope: BackupEnvelope =
      parsed && 'version' in parsed && parsed.version === 2
        ? decryptBackupEnvelope(parsed, process.env.EDUYIELD_BACKUP_ENCRYPTION_KEY?.trim() || '')
        : (parsed as BackupEnvelope);
    if (!envelope || envelope.version !== 1 || !envelope.snapshot || typeof envelope.sha256 !== 'string') {
      throw new Error('Invalid EduYield backup envelope.');
    }
    const actualSha = createHash('sha256').update(JSON.stringify(envelope.snapshot)).digest('hex');
    if (actualSha !== envelope.sha256) {
      throw new Error('Backup integrity check failed: SHA-256 digest mismatch.');
    }
    const validated = validateSnapshotShape(envelope.snapshot, resolved);
    this.save(validated);
    return validated;
  }
}

/**
 * Managed PostgreSQL 15+ persistence adapter compatible with any standard `pg.Pool`,
 * Cloud SQL Connector, or Neon serverless executor without bundling heavy drivers by default.
 */
function isTransientPgDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof SnapshotVersionConflictError) return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  if (['ECONNRESET', 'ETIMEDOUT', 'EPIPE', '57P01', '57P03'].includes(code)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /Connection terminated unexpectedly|socket hang up|read ECONNRESET/i.test(msg);
}

export class PostgresTenantPersistence {
  private readonly executor: SqlQueryExecutor;
  private readonly instanceKey: string;
  private readonly relationalSync: boolean;
  private currentVersion = 0;

  constructor(options: { executor: SqlQueryExecutor; instanceKey?: string; relationalSync?: boolean }) {
    this.executor = options.executor;
    this.instanceKey = (options.instanceKey || 'primary').slice(0, 64);
    this.relationalSync = options.relationalSync ?? process.env.ENABLE_RELATIONAL_SYNC === 'true';
  }

  getVersion(): number {
    return this.currentVersion;
  }

  private async withTransaction<T>(fn: (client: SqlPoolClient) => Promise<T>): Promise<T> {
    const client: SqlPoolClient = this.executor.connect ? await this.executor.connect() : this.executor;
    let rolledBack = false;
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      if (!rolledBack) {
        rolledBack = true;
        await client.query('ROLLBACK').catch(() => undefined);
      }
      throw err;
    } finally {
      if (client.release) {
        await client.release();
      }
    }
  }

  async ensureSnapshotTable(): Promise<void> {
    await this.executor.query(`
      CREATE TABLE IF NOT EXISTS eduyield_schema_migrations (
        version VARCHAR(80) PRIMARY KEY,
        checksum CHAR(64) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS eduyield_state_snapshots (
        id VARCHAR(64) PRIMARY KEY,
        version BIGINT NOT NULL DEFAULT 1,
        sha256 VARCHAR(64) NOT NULL,
        snapshot_json JSONB NOT NULL,
        saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE eduyield_state_snapshots
        ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
    `);
  }

  async initializeRelationalSchema(migrationSql: string): Promise<void> {
    const stripped = migrationSql.replace(/^--.*$/gm, '');
    if (/\b(DROP\s+TABLE|TRUNCATE)\b/i.test(stripped)) {
      throw new Error('Destructive SQL statements are blocked by PostgresTenantPersistence.');
    }
    await this.executor.query(migrationSql);
    await this.ensureSnapshotTable();
  }

  async applyMigrations(migrations: SqlMigrationFile[]): Promise<{ applied: string[]; skipped: string[] }> {
    for (const migration of migrations) {
      const stripped = migration.sql.replace(/^--.*$/gm, '');
      if (/\b(DROP\s+TABLE|TRUNCATE)\b/i.test(stripped)) {
        throw new Error(`Destructive SQL statements are blocked in migration ${migration.version}.`);
      }
    }

    await this.ensureSnapshotTable();
    const existingRes = await this.executor.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM eduyield_schema_migrations ORDER BY version ASC',
    );
    const existingMap = new Map(existingRes.rows.map((r) => [r.version, r.checksum]));

    const applied: string[] = [];
    const skipped: string[] = [];

    for (const migration of migrations) {
      const checksum = createHash('sha256').update(migration.sql).digest('hex');
      const existingChecksum = existingMap.get(migration.version);
      if (existingChecksum) {
        if (existingChecksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for ${migration.version}: recorded ${existingChecksum}, got ${checksum}.`,
          );
        }
        skipped.push(migration.version);
        continue;
      }

      const innerSql = migration.sql
        .replace(/^\s*BEGIN\s*;/im, '')
        .replace(/;\s*COMMIT\s*;\s*$/im, ';')
        .trim();

      await this.withTransaction(async (client) => {
        if (innerSql) {
          await client.query(innerSql);
        }
        await client.query(
          `INSERT INTO eduyield_schema_migrations (version, checksum)
           VALUES ($1, $2)
           ON CONFLICT (version) DO NOTHING`,
          [migration.version, checksum],
        );
      });
      applied.push(migration.version);
    }

    return { applied, skipped };
  }

  async loadWithVersionAsync(): Promise<{ snapshot: TenantStoreSnapshot; version: number } | null> {
    const res = await this.executor.query<{
      version: number | string;
      sha256: string;
      snapshot_json: TenantStoreSnapshot | string;
    }>('SELECT version, sha256, snapshot_json FROM eduyield_state_snapshots WHERE id = $1 LIMIT 1', [
      this.instanceKey,
    ]);
    const row = res.rows[0];
    if (!row) {
      this.currentVersion = 0;
      return null;
    }
    const parsed = (
      typeof row.snapshot_json === 'string' ? JSON.parse(row.snapshot_json) : row.snapshot_json
    ) as TenantStoreSnapshot;
    const canonicalSha = createHash('sha256').update(canonicalJsonStringify(parsed)).digest('hex');
    const rawSha = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
    if (canonicalSha !== row.sha256 && rawSha !== row.sha256) {
      throw new Error('PostgreSQL snapshot SHA-256 integrity mismatch.');
    }
    const version = Number(row.version) || 1;
    this.currentVersion = version;
    return {
      snapshot: validateSnapshotShape(parsed, `postgres:${this.instanceKey}`),
      version,
    };
  }

  async loadAsync(): Promise<TenantStoreSnapshot | null> {
    const loaded = await this.loadWithVersionAsync();
    return loaded ? loaded.snapshot : null;
  }

  async saveAsync(
    snapshot: TenantStoreSnapshot,
    options?: { expectedVersion?: number },
  ): Promise<{ sha256: string; version: number }> {
    const validated = validateSnapshotShape(snapshot, `postgres:${this.instanceKey}`);
    const serialized = JSON.stringify(validated);
    const sha256 = createHash('sha256').update(canonicalJsonStringify(validated)).digest('hex');
    const expectedVersion = options?.expectedVersion ?? this.currentVersion;

    const runTx = () =>
      this.withTransaction(async (client) => {
        const lockRes = await client.query<{ version: number | string }>(
          'SELECT version FROM eduyield_state_snapshots WHERE id = $1 FOR UPDATE',
          [this.instanceKey],
        );
        const actualVersion = lockRes.rows[0] ? Number(lockRes.rows[0].version) : 0;
        if (actualVersion !== expectedVersion) {
          throw new SnapshotVersionConflictError(expectedVersion, actualVersion);
        }
        const nextVersion = actualVersion + 1;
        await client.query(
          `INSERT INTO eduyield_state_snapshots (id, version, sha256, snapshot_json, saved_at)
           VALUES ($1, $2, $3, $4::jsonb, NOW())
           ON CONFLICT (id) DO UPDATE
           SET version = EXCLUDED.version,
               sha256 = EXCLUDED.sha256,
               snapshot_json = EXCLUDED.snapshot_json,
               saved_at = NOW()`,
          [this.instanceKey, nextVersion, sha256, serialized],
        );
        if (this.relationalSync) {
          await syncSnapshotToRelationalTables(client, validated);
        }
        return { sha256, version: nextVersion };
      });

    let result: { sha256: string; version: number };
    try {
      result = await runTx();
    } catch (err) {
      if (!isTransientPgDisconnect(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 350));
      result = await runTx();
    }

    this.currentVersion = result.version;
    return result;
  }
}

/**
 * Bridges async PostgresTenantPersistence hydration and serialized compare-and-swap writes
 * onto synchronous TenantDataStore lifecycle without breaking local file development mode.
 */
export function createPostgresSnapshotAdapter(pgPersistence: PostgresTenantPersistence): TenantPersistenceAdapter & {
  hydrate: () => Promise<TenantStoreSnapshot | null>;
  flushPending: () => Promise<void>;
} {
  let hydrated: TenantStoreSnapshot | null = null;
  let lastWriteError: Error | null = null;
  let pendingWrite: Promise<void> = Promise.resolve();

  return {
    async hydrate() {
      hydrated = await pgPersistence.loadAsync();
      return hydrated;
    },
    load() {
      return hydrated;
    },
    save(snapshot: TenantStoreSnapshot) {
      hydrated = snapshot;
      pendingWrite = pendingWrite
        .then(async () => {
          await pgPersistence.saveAsync(snapshot);
          lastWriteError = null;
        })
        .catch((err) => {
          lastWriteError = err instanceof Error ? err : new Error(String(err));
          console.error(
            JSON.stringify({
              level: 'error',
              event:
                err instanceof SnapshotVersionConflictError
                  ? 'postgres_snapshot_version_conflict'
                  : 'postgres_snapshot_write_failed',
              message: lastWriteError.message,
            }),
          );
        });
    },
    async flushPending() {
      await pendingWrite;
      if (lastWriteError) throw lastWriteError;
    },
  };
}
