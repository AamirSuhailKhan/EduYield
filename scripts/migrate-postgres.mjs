import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import dotenv from 'dotenv';
import { PostgresTenantPersistence, resolvePgPoolConfig } from '../src/utils/tenantPersistence.ts';

dotenv.config();

const MIGRATION_FILES = [
  '001_initial_schema.sql',
  '002_remediation_tables.sql',
  '003_durable_ops_and_epics.sql',
  '004_erp_os_modules.sql',
  '005_accounting_hr_calendar.sql',
];

async function runMigrations() {
  const connectionString = (process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    console.error(
      JSON.stringify({
        ok: false,
        error: 'Set DIRECT_DATABASE_URL (recommended for Neon DDL) or DATABASE_URL before running db:migrate.',
      }),
    );
    process.exit(1);
  }

  const require = createRequire(import.meta.url);
  const pgMod = require('pg');
  const pool = new pgMod.Pool(resolvePgPoolConfig(connectionString, process.env));
  try {
    const persistence = new PostgresTenantPersistence({
      executor: pool,
      instanceKey: process.env.EDUYIELD_PG_INSTANCE_KEY || 'primary',
    });
    const loaded = MIGRATION_FILES.map((version) => {
      const fullPath = path.resolve(import.meta.dirname, '..', 'docs', 'migrations', version);
      return { version, sql: fs.readFileSync(fullPath, 'utf8') };
    });
    const res = await persistence.applyMigrations(loaded);
    console.log(
      JSON.stringify({
        ok: true,
        target: connectionString.includes('-pooler') ? 'pooled' : 'direct',
        applied: res.applied,
        skipped: res.skipped,
      }),
    );
  } finally {
    await pool.end().catch(() => undefined);
  }
}

runMigrations().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
