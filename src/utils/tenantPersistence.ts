import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AcademicSessionRecord,
  AuditLogEntry,
  BranchRecord,
  ConsentRecord,
  CourseCatalogEntry,
  ImportJobRecord,
  ParentSupportRequest,
  PaymentIntentRecord,
  PersistedInstallmentPlan,
  PublicDemoRequest,
  RefundRecord,
  ServerPaymentReceipt,
  StaffInvitation,
  SupportTicketRecord,
  TenantSubscriptionRecord,
} from './tenantEngine.ts';
import type { TenantMembership } from './rbac.ts';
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
}

export interface BackupSnapshotMetadata {
  name: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  savedAt: string;
}

export interface BackupEnvelope {
  version: 1;
  createdAt: string;
  label: string;
  sha256: string;
  snapshot: TenantStoreSnapshot;
}

export interface SqlQueryExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface TenantPersistenceAdapter {
  load(): TenantStoreSnapshot | null;
  save(snapshot: TenantStoreSnapshot): void;
  createBackupSnapshot?(label?: string, snapshot?: TenantStoreSnapshot): BackupSnapshotMetadata;
  listBackupSnapshots?(): Array<Omit<BackupSnapshotMetadata, 'sha256'>>;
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
    const envelope: BackupEnvelope = {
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
    const envelope = JSON.parse(raw) as BackupEnvelope;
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
export class PostgresTenantPersistence {
  private readonly executor: SqlQueryExecutor;
  private readonly instanceKey: string;

  constructor(options: { executor: SqlQueryExecutor; instanceKey?: string }) {
    this.executor = options.executor;
    this.instanceKey = (options.instanceKey || 'primary').slice(0, 64);
  }

  async ensureSnapshotTable(): Promise<void> {
    await this.executor.query(`
      CREATE TABLE IF NOT EXISTS eduyield_state_snapshots (
        id VARCHAR(64) PRIMARY KEY,
        version INTEGER NOT NULL,
        sha256 VARCHAR(64) NOT NULL,
        snapshot_json JSONB NOT NULL,
        saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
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

  async loadAsync(): Promise<TenantStoreSnapshot | null> {
    const res = await this.executor.query<{
      version: number;
      sha256: string;
      snapshot_json: TenantStoreSnapshot | string;
    }>('SELECT version, sha256, snapshot_json FROM eduyield_state_snapshots WHERE id = $1 LIMIT 1', [
      this.instanceKey,
    ]);
    const row = res.rows[0];
    if (!row) return null;
    const parsed = (
      typeof row.snapshot_json === 'string' ? JSON.parse(row.snapshot_json) : row.snapshot_json
    ) as TenantStoreSnapshot;
    const actualSha = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
    if (actualSha !== row.sha256) {
      throw new Error('PostgreSQL snapshot SHA-256 integrity mismatch.');
    }
    return validateSnapshotShape(parsed, `postgres:${this.instanceKey}`);
  }

  async saveAsync(snapshot: TenantStoreSnapshot): Promise<{ sha256: string }> {
    const validated = validateSnapshotShape(snapshot, `postgres:${this.instanceKey}`);
    const serialized = JSON.stringify(validated);
    const sha256 = createHash('sha256').update(serialized).digest('hex');
    await this.executor.query(
      `INSERT INTO eduyield_state_snapshots (id, version, sha256, snapshot_json, saved_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE
       SET version = EXCLUDED.version,
           sha256 = EXCLUDED.sha256,
           snapshot_json = EXCLUDED.snapshot_json,
           saved_at = NOW()`,
      [this.instanceKey, validated.version, sha256, serialized],
    );
    return { sha256 };
  }
}
