// Full-Stack End-to-End Chrome Verification:
// Real Google Chrome -> Vite Production Bundle -> Express API -> Firebase Auth Emulator -> Real PostgreSQL 17 (PGlite) + Durable Job Worker
// Run via: npx firebase-tools@13.35.1 emulators:exec --only auth --project demo-eduyield "npx tsx scripts/e2e-fullstack-postgres-chrome.ts"
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';
import { build as viteBuild } from 'vite';
import { createApp } from '../src/server/app.ts';
import { PostgresDurableJobQueue, startDurableJobWorker } from '../src/utils/durableJobQueue.ts';
import { PostgresRateLimitStore } from '../src/utils/rateLimiter.ts';
import { TenantDataStore } from '../src/utils/tenantEngine.ts';
import {
  createPostgresSnapshotAdapter,
  PostgresTenantPersistence,
  type SqlPoolClient,
  type SqlQueryExecutor,
} from '../src/utils/tenantPersistence.ts';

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
    release() {},
  };
  return {
    query: client.query.bind(client),
    async connect() {
      return client;
    },
  };
}

function findBrowserExecutable(): string | null {
  const candidates = [
    process.env.EDUYIELD_BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

class CdpClient {
  ws: WebSocket;
  nextId = 1;
  pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  async connect() {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('CDP timeout')), 8000);
      this.ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
      this.ws.addEventListener('error', (e: any) => { clearTimeout(t); reject(new Error(e?.message || 'WS error')); }, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`${msg.error.code}: ${msg.error.message}`));
          else entry.resolve(msg.result);
        }
      }
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 25000): Promise<any> {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async evaluate(sessionId: string, expression: string): Promise<any> {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(`Browser JS exception: ${res.exceptionDetails.text || ''} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result?.value;
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function waitForDevToolsWsUrl(chromeProc: ReturnType<typeof spawn>, userDataDir: string): Promise<string> {
  const activePortFile = path.join(userDataDir, 'DevToolsActivePort');
  let stderrBuf = '';
  chromeProc.stderr?.on('data', (d) => { stderrBuf += d.toString(); });
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (chromeProc.exitCode !== null) throw new Error(`Chrome exited early (${chromeProc.exitCode}): ${stderrBuf}`);
    if (fs.existsSync(activePortFile)) {
      try {
        const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
        if (lines.length >= 2 && /^\d+$/.test(lines[0])) return `ws://127.0.0.1:${lines[0]}${lines[1]}`;
      } catch {
        // Retry if Chrome is still flushing DevToolsActivePort on Windows
      }
    }
    const match = stderrBuf.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+/);
    if (match) return match[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for Chrome CDP endpoint. stderr=${stderrBuf}`);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get free port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function main() {
  const chromePath = findBrowserExecutable();
  if (!chromePath) throw new Error('Chrome/Chromium binary not found locally.');

  const rawAuthHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (!rawAuthHost) {
    throw new Error('FIREBASE_AUTH_EMULATOR_HOST is required. Run inside `firebase emulators:exec --only auth`.');
  }
  const projectId = process.env.VITE_FIREBASE_PROJECT_ID || 'demo-eduyield';
  const authBaseUrl = rawAuthHost.startsWith('http') ? rawAuthHost : `http://${rawAuthHost}`;
  process.env.VITE_FIREBASE_PROJECT_ID = projectId;
  process.env.ENABLE_RELATIONAL_SYNC = 'true';
  process.env.ENABLE_PG_BOSS_QUEUE = 'true';

  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-fullstack-e2e-'));
  const tmpDist = path.join(workRoot, 'dist');
  const pgDir = path.join(workRoot, 'pgdata');
  const chromeDir = path.join(workRoot, 'chrome');
  const shotDir = process.env.CHROME_E2E_SHOT_DIR || '';
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
  fs.mkdirSync(pgDir, { recursive: true });
  fs.mkdirSync(chromeDir, { recursive: true });

  // 1. Build frontend production bundle configured against Auth Emulator
  process.env.VITE_FIREBASE_API_KEY = 'demo-api-key';
  process.env.VITE_FIREBASE_AUTH_DOMAIN = `${projectId}.firebaseapp.com`;
  process.env.VITE_FIREBASE_APP_ID = '1:00000:web:eduyield';
  process.env.VITE_FIREBASE_AUTH_EMULATOR_HOST = authBaseUrl;

  await viteBuild({
    configFile: path.resolve('vite.config.ts'),
    logLevel: 'silent',
    build: { outDir: tmpDist, emptyOutDir: true },
  });

  // 2. Boot persistent PostgreSQL 17 (PGlite WASM + disk storage) + Migrations + Option B Relational Sync
  const db = new PGlite(pgDir);
  const executor = wrapPgliteExecutor(db);
  const pgPersistence = new PostgresTenantPersistence({
    executor,
    instanceKey: 'fullstack-e2e',
  });
  const migrationFiles = [
    '001_initial_schema.sql',
    '002_remediation_tables.sql',
    '003_durable_ops_and_epics.sql',
    '004_erp_os_modules.sql',
    '005_accounting_hr_calendar.sql',
  ]
    .map((file) => ({
      version: file,
      sql: fs.readFileSync(path.resolve('docs', 'migrations', file), 'utf8'),
    }));
  await pgPersistence.applyMigrations(migrationFiles);

  const pgBridge = createPostgresSnapshotAdapter(pgPersistence);
  await pgBridge.hydrate();
  const store = new TenantDataStore(pgBridge);
  const rateLimitStore = new PostgresRateLimitStore(executor);
  const durableJobQueue = new PostgresDurableJobQueue(executor, { enabled: true });

  const jobWorker = startDurableJobWorker({
    jobQueue: durableJobQueue,
    enabled: true,
    intervalMs: 60_000,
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
      await pgBridge.flushPending();
    },
  });

  const app = createApp({
    store,
    rateLimitStore,
    durableJobQueue,
    isProduction: true,
    storageBackend: 'postgres',
    firebaseAuthDomain: `${projectId}.firebaseapp.com`,
    authEmulatorOrigin: authBaseUrl,
    enableAi: false,
    enablePaymentWebhooks: false,
    readinessCheck: async () => {
      await executor.query('SELECT 1');
    },
  });

  app.use(express.static(tmpDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(tmpDist, 'index.html'));
  });

  const port = await getFreePort();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const readyRes = await fetch(`${baseUrl}/api/ready`);
  assert.equal(readyRes.status, 200, 'Expected /api/ready to return 200 with healthy PostgreSQL connection');

  const chromeProc = spawn(chromePath, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--remote-debugging-port=0',
    `--user-data-dir=${chromeDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  let cdp: CdpClient | null = null;
  const consoleErrors: string[] = [];
  const pageExceptions: string[] = [];
  const unexpectedHttpErrors: Array<{ url: string; status: number }> = [];
  let allowDuplicate409 = false;

  const shot = async (sessionId: string, name: string) => {
    if (!shotDir) return;
    const { data } = await cdp!.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, sessionId);
    fs.writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
  };

  try {
    const wsUrl = await waitForDevToolsWsUrl(chromeProc, chromeDir);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    }, sessionId);

    cdp.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.method === 'Runtime.exceptionThrown') {
        pageExceptions.push(msg.params?.exceptionDetails?.exception?.description || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a: any) => a.value ?? a.description ?? '').join(' ');
        if (!allowDuplicate409 || !text.includes('409')) {
          consoleErrors.push(text);
        }
      } else if (msg.method === 'Network.responseReceived') {
        const status = msg.params?.response?.status;
        const url = msg.params?.response?.url || '';
        if (status >= 400 && url.startsWith(baseUrl) && !(allowDuplicate409 && status === 409)) {
          unexpectedHttpErrors.push({ url, status });
        }
      }
    });

    const waitBodyText = async (needle: string, timeoutMs = 8000) => {
      const result = await cdp!.evaluate(sessionId, `
        const deadline = Date.now() + ${timeoutMs};
        while (Date.now() < deadline) {
          if ((document.body.innerText || '').includes(${JSON.stringify(needle)})) return { ok: true, text: '' };
          await new Promise(r => setTimeout(r, 100));
        }
        return { ok: false, text: (document.body.innerText || '').slice(0, 600) };
      `);
      assert.equal(
        result.ok,
        true,
        `Timed out waiting for "${needle}" on page. Body=${JSON.stringify(result.text)} consoleErrors=${JSON.stringify(consoleErrors)} httpErrors=${JSON.stringify(unexpectedHttpErrors)}`,
      );
    };

    // 3. Navigate to Landing Page -> Register Staff User via Chrome AuthModal -> Firebase Auth Emulator
    const founderEmail = `founder-${Date.now()}@nalanda-e2e.edu.in`;
    await cdp.send('Page.navigate', { url: `${baseUrl}/` }, sessionId);
    await waitBodyText('Explore workspace');

    await cdp.evaluate(sessionId, `
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Sign in');
      btn?.click();
    `);
    await waitBodyText('Email Sign-In');

    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const dlg = document.querySelector('[role="dialog"]');
      const createToggle = Array.from(dlg.querySelectorAll('button')).find(b => b.textContent?.includes('Create / activate'));
      createToggle?.click();
      await new Promise(r => setTimeout(r, 80));
      setNative(dlg.querySelector('input[type="email"]'), ${JSON.stringify(founderEmail)});
      setNative(dlg.querySelector('input[type="password"]'), 'NalandaPass#2026');
      dlg.querySelector('button[type="submit"]')?.click();
    `);
    await waitBodyText('Verify your email address');

    // Fetch verification OOB code from Firebase Auth Emulator and apply via IdentityToolkit endpoint (real verification link flow)
    const oobRes = await fetch(`${authBaseUrl}/emulator/v1/projects/${projectId}/oobCodes`);
    assert.equal(oobRes.ok, true);
    const oobPayload = (await oobRes.json()) as {
      oobCodes?: Array<{ email: string; requestType: string; oobCode?: string; oobLink?: string }>;
    };
    const verifyEntry = oobPayload.oobCodes?.find(
      (c) => c.email === founderEmail && c.requestType === 'VERIFY_EMAIL' && c.oobCode,
    );
    assert.ok(verifyEntry?.oobCode, 'Email verification oobCode must exist in Firebase Auth Emulator');
    const confirmEmailRes = await fetch(`${authBaseUrl}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oobCode: verifyEntry.oobCode }),
    });
    assert.equal(confirmEmailRes.ok, true, `IdentityToolkit oobCode verification failed: ${await confirmEmailRes.clone().text()}`);

    // Click "I've verified my email — Continue" directly inside Chrome without signing out
    await cdp.evaluate(sessionId, `
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('verified my email'));
      btn?.click();
    `);

    // 4. Create Real Institute Workspace in PostgreSQL (`POST /api/tenants`)
    await waitBodyText('Create a clean, private institute workspace', 10000);
    await shot(sessionId, '01_fullstack_onboarding_create_tenant');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const form = document.querySelector('form');
      const inputs = Array.from(form.querySelectorAll('input'));
      setNative(inputs[0], 'Nalanda E2E School');
      setNative(inputs[1], 'Nagpur');
      const sel = form.querySelector('select');
      if (sel) setNative(sel, 'School');
      form.querySelector('button[type="submit"]')?.click();
    `);
    await waitBodyText('Nalanda E2E School', 10000);
    const hasSignOut = await cdp.evaluate(sessionId, `return document.body.innerText.includes('Sign Out') && !document.body.innerText.includes('Demo only — sample data');`);
    assert.equal(hasSignOut, true, 'Must render authenticated private workspace with Demo banner removed');

    const switchTab = async (label: string) => {
      await cdp!.evaluate(sessionId, `
        const btn = Array.from(document.querySelectorAll('nav button, aside button')).find(b => b.getClientRects().length > 0 && b.textContent?.includes(${JSON.stringify(label)}));
        btn?.click();
      `);
      await cdp!.evaluate(sessionId, `
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          if (!document.body.innerText.includes('Loading workspace module')) break;
          await new Promise(r => setTimeout(r, 100));
        }
        await new Promise(r => setTimeout(r, 200));
      `);
    };

    // 5. Verify Governance shows Fail-Closed Production Safety Gates (access tab first) & PostgreSQL Backend Live (health tab)
    await switchTab('Settings');
    await waitBodyText('Production Safety Gates & External Blocker Status (Fail-Closed)');
    await cdp.evaluate(sessionId, `document.querySelector('button[aria-controls="ey-panel-health"]')?.click();`);
    await waitBodyText('PostgreSQL Database (Transactional CAS)');
    await shot(sessionId, '02_fullstack_governance_postgres');

    // 6. Admissions Desk: Add Lead -> Verify HTTP 409 Duplicate Phone Guard -> Log Timeline Note
    await switchTab('Admissions');
    await waitBodyText('Track enquiries, contact families');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const addBtn = Array.from(document.querySelectorAll('button')).find(b => /Add Lead/i.test(b.textContent || ''));
      addBtn?.click();
      await new Promise(r => setTimeout(r, 150));
      setNative(document.getElementById('lead-student'), 'Aarav Postgres Lead');
      setNative(document.getElementById('lead-guardian'), 'Meera Postgres');
      setNative(document.getElementById('lead-phone'), '9876501234');
      setNative(document.getElementById('lead-course'), 'Class 10 Foundation');
      setNative(document.getElementById('lead-value'), '50000');
      document.querySelector('[role="dialog"] button[type="submit"]')?.click();
    `);
    await waitBodyText('Aarav Postgres Lead');

    allowDuplicate409 = true;
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const addBtn = Array.from(document.querySelectorAll('button')).find(b => /Add Lead/i.test(b.textContent || ''));
      addBtn?.click();
      await new Promise(r => setTimeout(r, 150));
      setNative(document.getElementById('lead-student'), 'Duplicate Variant Lead');
      setNative(document.getElementById('lead-guardian'), 'Meera Postgres');
      setNative(document.getElementById('lead-phone'), '+91 9876501234');
      setNative(document.getElementById('lead-course'), 'Class 10 Foundation');
      setNative(document.getElementById('lead-value'), '50000');
      document.querySelector('[role="dialog"] button[type="submit"]')?.click();
    `);
    await waitBodyText('Duplicate guardian mobile in this institute');
    allowDuplicate409 = false;
    await cdp.evaluate(sessionId, `
      const dlg = document.querySelector('[role="dialog"]');
      Array.from(dlg.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Cancel')?.click();
    `);
    await shot(sessionId, '03_fullstack_admissions_postgres');

    // 7. Fee Desk: Add Fee Account + Record Payment in PostgreSQL
    await switchTab('Fees');
    await waitBodyText('Review outstanding fees');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const addFeeBtn = Array.from(document.querySelectorAll('button')).find(b => /Add Fee Account/i.test(b.textContent || ''));
      addFeeBtn?.click();
      await new Promise(r => setTimeout(r, 150));
      setNative(document.getElementById('fee-stu'), 'Aarav Postgres Lead');
      setNative(document.getElementById('fee-guard'), 'Meera Postgres');
      setNative(document.getElementById('fee-phone'), '9876501234');
      setNative(document.getElementById('fee-batch'), 'Class 10 Foundation');
      setNative(document.getElementById('fee-total'), '50000');
      setNative(document.getElementById('fee-paid'), '0');
      document.querySelector('[role="dialog"] button[type="submit"]')?.click();
    `);
    await waitBodyText('Aarav Postgres Lead');

    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const payBtn = Array.from(document.querySelectorAll('button')).find(b => /Record Pay/i.test(b.textContent || ''));
      payBtn?.click();
      await new Promise(r => setTimeout(r, 150));
      setNative(document.getElementById('pay-amount'), '5000');
      setNative(document.getElementById('pay-ref'), 'UTRPGSQL01');
      document.querySelector('[role="dialog"] button[type="submit"]')?.click();
    `);
    await waitBodyText('₹45,000');
    await shot(sessionId, '04_fullstack_fees_postgres');

    // 8. Playbooks & AI: Add Custom Workflow Rule + Run Server Workflow Evaluation Engine
    await switchTab('Automation');
    await cdp.evaluate(sessionId, `document.querySelector('button[aria-controls="ey-panel-rules"]')?.click();`);
    await waitBodyText('Workflow Automation Engine');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const ruleInp = document.querySelector('input[placeholder="New workflow rule name..."]');
      const triggerSel = ruleInp?.parentElement?.querySelector('select');
      setNative(ruleInp, 'New Lead Auto-Task E2E');
      if (triggerSel) setNative(triggerSel, 'lead.created');
      const addRuleBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(b => b.textContent?.includes('Add Rule'));
      addRuleBtn?.click();
    `);
    await waitBodyText('New Lead Auto-Task E2E');

    await cdp.evaluate(sessionId, `
      const evalBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Evaluate All Triggers'));
      evalBtn?.click();
    `);
    await new Promise((r) => setTimeout(r, 400));
    await shot(sessionId, '05_fullstack_workflow_engine');

    // 9. Import & Audit: Toggle onboarding checklist (PUT /api/tenants/:id/onboarding CAS v0 -> v1)
    await switchTab('Import');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('.studio-mode-tabs button')).find(b=>b.textContent?.includes('Launch checklist'))?.click();`);
    await waitBodyText('Persisted per-tenant checklist (server revision v0)');
    await cdp.evaluate(sessionId, `
      const cb = document.querySelector('input[type="checkbox"]');
      cb?.click();
    `);
    await waitBodyText('Persisted per-tenant checklist (server revision v1)');

    // 9B. Students SIS + Class Creation + Calendar + Attendance + Finance Expense + HR Payroll in PostgreSQL
    await switchTab('Students');
    await waitBodyText('Student Directory');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Classes & Sections'))?.click();
      await new Promise(r => setTimeout(r, 120));
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Add Class'))?.click();
      await new Promise(r => setTimeout(r, 120));
      const dlg = document.querySelector('[role="dialog"]');
      setNative(dlg.querySelector('input[placeholder*="Class"]'), 'Class 10-A');
      dlg.querySelector('button[type="submit"]')?.click();
    `);
    await waitBodyText('Class 10-A');

    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Student Directory'))?.click();
      await new Promise(r => setTimeout(r, 120));
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Enroll Student'))?.click();
      await new Promise(r => setTimeout(r, 120));
      const dlg = document.querySelector('[role="dialog"]');
      setNative(dlg.querySelector('input[placeholder="Student full name"]'), 'Aarav Postgres Student');
      setNative(dlg.querySelector('input[placeholder="Parent / Guardian name"]'), 'Meera Postgres');
      setNative(dlg.querySelector('input[placeholder*="mobile"]'), '9876501234');
      const sel = dlg.querySelector('select');
      if (sel?.options?.[1]) setNative(sel, sel.options[1].value);
      dlg.querySelector('button[type="submit"]')?.click();
    `);
    await waitBodyText('Aarav Postgres Student');

    await switchTab('Academics');
    await waitBodyText('Class Attendance Roster');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Calendar')?.click();
      await new Promise(r => setTimeout(r, 120));
      setNative(document.querySelector('input[placeholder="Event or Holiday title"]'), 'Republic Break E2E');
      Array.from(document.querySelectorAll('button[type="submit"]')).find(b => b.textContent?.includes('Save Calendar Event'))?.click();
    `);
    await waitBodyText('Republic Break E2E');

    await cdp.evaluate(sessionId, `
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim().toLowerCase() === 'attendance')?.click();
    `);
    await waitBodyText('Academic Holiday');
    await cdp.evaluate(sessionId, `
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Mark All Present'))?.click();
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Submit Attendance'))?.click();
    `);
    await waitBodyText('Status: SUBMITTED');

    await switchTab('Operations');
    await waitBodyText('Leave Requests & Substitution Queue');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Finance & Accounting'))?.click();
      await new Promise(r => setTimeout(r, 120));
      setNative(document.querySelector('input[placeholder="Amount INR"]'), '4500');
      setNative(document.querySelector('input[placeholder="Vendor / Payee"]'), 'MSEB E2E Utility');
      Array.from(document.querySelectorAll('button[type="submit"]')).find(b => b.textContent?.includes('Save Expense Voucher'))?.click();
    `);
    await waitBodyText('MSEB E2E Utility');
    await waitBodyText('Balanced Double-Entry (Dr = Cr)');

    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('HR & Payroll'))?.click();
      await new Promise(r => setTimeout(r, 120));
      setNative(document.querySelector('input[placeholder="Staff full name"]'), 'Meera Joshi');
      setNative(document.querySelector('input[placeholder="Staff institutional email"]'), 'meera@nalanda.test');
      setNative(document.querySelector('input[placeholder*="Designation"]'), 'TGT Science');
      Array.from(document.querySelectorAll('button[type="submit"]')).find(b => b.textContent?.includes('Save Salary Profile'))?.click();
    `);
    await waitBodyText('Meera Joshi');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNative(document.querySelector('input[aria-label="Payroll run month"]'), '2026-12');
      Array.from(document.querySelectorAll('button[type="submit"]')).find(b => b.textContent?.includes('Generate Draft Run'))?.click();
    `);
    await waitBodyText('2026-12');

    // 9C. Public Enquiry Page (/enquire/:id) -> Real PostgreSQL Lead Submission & Hard Reload Check
    const nalandaId = store.exportSnapshot().institutes[0]?.id;
    assert.ok(nalandaId, 'Expected Nalanda E2E School institute ID');
    await cdp.send('Page.navigate', { url: `${baseUrl}/enquire/${encodeURIComponent(nalandaId)}` }, sessionId);
    await waitBodyText('Nalanda E2E School');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNative(document.getElementById('pub-stu-name'), 'Meghna Public Enquiry');
      setNative(document.getElementById('pub-guard-name'), 'Prakash Public');
      setNative(document.getElementById('pub-phone'), '+91 98200 66554');
      const courseEl = document.getElementById('pub-course');
      if (courseEl) {
        if (courseEl.tagName === 'SELECT') {
          const opt = Array.from(courseEl.options).find(o => o.value.includes('Class 10')) || courseEl.options[0];
          if (opt) setNative(courseEl, opt.value);
        } else {
          setNative(courseEl, 'Class 10 CBSE');
        }
      }
      document.querySelector('form button[type="submit"]')?.click();
    `);
    await waitBodyText('Enquiry Submitted');

    // 10. Trigger Durable Background Worker Sweep & Flush Postgres Snapshot + Option B Tables
    const processedByWorker = await jobWorker.tick();
    await pgBridge.flushPending();

    // 11. Hard Reload Chrome Tab to Prove PostgreSQL Backend Persistence (Not Client React State!)
    await cdp.send('Page.navigate', { url: 'about:blank' }, sessionId);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.send('Page.navigate', { url: `${baseUrl}/workspace` }, sessionId);
    await waitBodyText('Nalanda E2E School', 10000);
    await switchTab('Admissions');
    await waitBodyText('Aarav Postgres Lead');
    await waitBodyText('Meghna Public Enquiry');
    await switchTab('Fees');
    await waitBodyText('₹45,000');
    await switchTab('Automation');
    await cdp.evaluate(sessionId, `document.querySelector('button[aria-controls="ey-panel-rules"]')?.click();`);
    await waitBodyText('New Lead Auto-Task E2E');
    await switchTab('My tasks');
    await waitBodyText('Aarav Postgres Lead');
    await shot(sessionId, '06_fullstack_tasks_persisted');
    await switchTab('Import');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('.studio-mode-tabs button')).find(b=>b.textContent?.includes('Launch checklist'))?.click();`);
    await waitBodyText('Persisted per-tenant checklist (server revision v1)');
    await switchTab('Settings');
    await waitBodyText('Recent Server Audit Events');
    await waitBodyText('lead.created');
    await cdp.evaluate(sessionId, `document.querySelector('button[aria-controls="ey-panel-health"]')?.click();`);
    await waitBodyText('PostgreSQL Database (Transactional CAS)');
    await switchTab('Students');
    await waitBodyText('Aarav Postgres Student');
    await switchTab('Academics');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Calendar')?.click();`);
    await waitBodyText('Republic Break E2E');
    await switchTab('Operations');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Finance & Accounting'))?.click();`);
    await waitBodyText('MSEB E2E Utility');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('HR & Payroll'))?.click();`);
    await waitBodyText('Meera Joshi');

    // 10b. Deep Fee Concession + Refund & Academics Exam Draft -> Marks Entry -> Publish -> Family Portal visibility
    await switchTab('Fees');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Full ledger'))?.click();`);
    await cdp.evaluate(sessionId, `
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !document.querySelector('button[aria-label^="Approve concession for"]')) {
        await new Promise(r => setTimeout(r, 100));
      }
      const btn = document.querySelector('button[aria-label^="Approve concession for"]');
      if (!btn) throw new Error('Approve concession button missing on Fee Full ledger');
      btn.click();
      while (Date.now() < deadline && !document.querySelector('[role="dialog"][aria-label="Approve fee concession"]')) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (!document.querySelector('[role="dialog"][aria-label="Approve fee concession"]')) {
        throw new Error('Approve fee concession dialog did not open');
      }
    `);
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const dlg = document.querySelector('[role="dialog"][aria-label="Approve fee concession"]');
      setNative(document.getElementById('conc-amount'), '1500');
      setNative(document.getElementById('conc-reason'), 'Merit scholarship waiver E2E');
      const appr = document.getElementById('conc-approver');
      if (appr) setNative(appr, 'Principal E2E');
      const submitBtn = Array.from(dlg.querySelectorAll('button')).find(b => b.type === 'submit' || b.textContent?.includes('Apply'));
      submitBtn?.click();
    `);
    await cdp.evaluate(sessionId, `
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && document.querySelector('[role="dialog"][aria-label="Approve fee concession"]')) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (document.querySelector('[role="dialog"][aria-label="Approve fee concession"]')) throw new Error('Concession modal did not close');
    `);

    await cdp.evaluate(sessionId, `
      const deadline = Date.now() + 8000;
      const btn = document.querySelector('button[aria-label^="Approve refund for"]');
      if (!btn) throw new Error('Approve refund button missing on paid fee account');
      btn.click();
      while (Date.now() < deadline && !document.querySelector('[role="dialog"][aria-label="Record approved refund"]')) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (!document.querySelector('[role="dialog"][aria-label="Record approved refund"]')) {
        throw new Error('Record approved refund dialog did not open');
      }
    `);
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const dlg = document.querySelector('[role="dialog"][aria-label="Record approved refund"]');
      const refAmtEl = document.getElementById('ref-amount');
      const maxPaid = Number(refAmtEl.value) || 500;
      setNative(refAmtEl, String(Math.min(500, maxPaid)));
      setNative(document.getElementById('ref-reason'), 'Caution deposit adjustment E2E');
      setNative(document.getElementById('ref-utr'), 'REF-E2E-2026');
      dlg.querySelector('button[type="submit"]')?.click();
    `);
    await cdp.evaluate(sessionId, `
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && document.querySelector('[role="dialog"][aria-label="Record approved refund"]')) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (document.querySelector('[role="dialog"][aria-label="Record approved refund"]')) throw new Error('Refund modal did not close');
    `);

    await switchTab('Academics');
    await cdp.evaluate(sessionId, `Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Exams & Reports'))?.click();`);
    await waitBodyText('Create Assessment Term');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNative(document.querySelector('input[placeholder="e.g. Pre-Board Exam 1"]'), 'Unit Test 1 E2E');
      setNative(document.querySelector('input[placeholder="Subject"]'), 'Physics');
      setNative(document.querySelector('input[placeholder="Max marks"]'), '100');
      setNative(document.querySelector('input[placeholder="Pass marks"]'), '35');
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Create Draft Exam'))?.click();
    `);
    await waitBodyText('Unit Test 1 E2E');
    await cdp.evaluate(sessionId, `
      const sel = document.querySelector('select[aria-label="Select exam term"]');
      if (sel) {
        const opt = Array.from(sel.options).find(o => o.textContent?.includes('Unit Test 1 E2E'));
        if (opt && sel.value !== opt.value) {
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, opt.value);
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      await new Promise(r => setTimeout(r, 80));
    `);
    await waitBodyText('Save Draft Marks');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const markInput = document.querySelector('tbody input[type="number"]');
      if (!markInput) throw new Error('Exam mark input missing for enrolled student');
      setNative(markInput, '88');
      await new Promise(r => setTimeout(r, 80));
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Save Draft Marks'))?.click();
      const saveDeadline = Date.now() + 8000;
      while (Date.now() < saveDeadline) {
        if ((document.body.innerText || '').includes('Workspace action completed.') || (document.body.innerText || '').includes('Marks saved')) break;
        await new Promise(r => setTimeout(r, 100));
      }
      await new Promise(r => setTimeout(r, 250));
    `);
    await waitBodyText('Publish to Parents');
    await cdp.evaluate(sessionId, `
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Publish to Parents'))?.click();
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const txt = document.body.innerText || '';
        const hasPub = txt.toLowerCase().includes('published');
        const stillHasBtn = Array.from(document.querySelectorAll('button')).some(b => b.getClientRects().length > 0 && b.textContent?.includes('Publish to Parents'));
        if (hasPub && !stillHasBtn) return true;
        await new Promise(r => setTimeout(r, 100));
      }
      const alertTxt = document.querySelector('[role="alert"]')?.textContent || '';
      const selOpt = document.querySelector('select[aria-label="Select exam term"]')?.selectedOptions?.[0]?.textContent || '';
      throw new Error('Timed out waiting for exam to become PUBLISHED. alert=' + alertTxt + ' selOpt=' + selOpt + ' bodyTail=' + (document.body.innerText || '').slice(-600));
    `);

    await switchTab('Family portal');
    await cdp.evaluate(sessionId, `
      const sel = document.getElementById('parent-student-select');
      if (sel) {
        const opt = Array.from(sel.options).find(o => o.textContent?.includes('Aarav Postgres'));
        if (opt) {
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, opt.value);
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      await new Promise(r => setTimeout(r, 200));
      Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Academics & reports'))?.click();
    `);
    await waitBodyText('Unit Test 1 E2E');
    await waitBodyText('88');

    // 10c. Two-User Invite Link (?invite=) Onboarding & Teacher RBAC Chrome Proof
    await switchTab('Settings');
    await waitBodyText('Server Tenant RBAC');
    const teacherEmail = `teacher-${Date.now()}@nalanda-e2e.edu.in`;
    await cdp.evaluate(sessionId, `
      window.__capturedInviteUrl = null;
      try {
        if (navigator.clipboard) {
          navigator.clipboard.writeText = async (txt) => { window.__capturedInviteUrl = txt; };
        }
      } catch {
        // Fallback when clipboard property is read-only
      }
      if (!navigator.clipboard || navigator.clipboard.writeText.toString().indexOf('__capturedInviteUrl') === -1) {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (txt) => { window.__capturedInviteUrl = txt; } },
        });
      }
      const panel = document.getElementById('ey-panel-access');
      const form = panel.querySelector('form input[type="email"]')?.closest('form');
      if (!form) throw new Error('Invite staff form missing');
      const emailInput = form.querySelector('input[type="email"]');
      const roleSelect = form.querySelector('select');
      const setInp = (el, val) => {
        const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setInp(emailInput, ${JSON.stringify(teacherEmail)});
      if (roleSelect) setInp(roleSelect, 'Teacher');
      form.querySelector('button[type="submit"]')?.click();
    `);
    await waitBodyText(`Created invitation for ${teacherEmail} (Teacher)`);
    const capturedInviteUrl = await cdp.evaluate(sessionId, `
      const copyBtn = Array.from(document.querySelectorAll('#ey-panel-access button')).find(b => b.textContent?.includes('Copy Invite Link'));
      if (!copyBtn) throw new Error('Copy Invite Link button missing');
      copyBtn.click();
      await new Promise(r => setTimeout(r, 80));
      return window.__capturedInviteUrl;
    `);
    assert.ok(
      typeof capturedInviteUrl === 'string' && capturedInviteUrl.includes('/workspace?invite='),
      `Expected invite share URL with ?invite= token, got ${String(capturedInviteUrl)}`,
    );

    // Sign out Owner and onboard Teacher #2 directly via ?invite= URL in Chrome
    await cdp.evaluate(sessionId, `
      const outBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Sign Out'));
      if (!outBtn) throw new Error('Sign Out button missing');
      outBtn.click();
    `);
    await cdp.evaluate(sessionId, `
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && document.body.innerText.includes('Sign Out')) {
        await new Promise(r => setTimeout(r, 100));
      }
    `);

    await cdp.send('Page.navigate', { url: capturedInviteUrl }, sessionId);
    await cdp.evaluate(sessionId, `
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const signInBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Sign in');
        if (signInBtn) { signInBtn.click(); return true; }
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('Timed out waiting for Sign in button on invite link');
    `);
    await waitBodyText('Email Sign-In');
    await cdp.evaluate(sessionId, `
      const setNative = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const dlg = document.querySelector('[role="dialog"]');
      Array.from(dlg.querySelectorAll('button')).find(b => b.textContent?.includes('Create / activate'))?.click();
      await new Promise(r => setTimeout(r, 80));
      setNative(dlg.querySelector('input[type="email"]'), ${JSON.stringify(teacherEmail)});
      setNative(dlg.querySelector('input[type="password"]'), 'TeacherPass#2026');
      dlg.querySelector('button[type="submit"]')?.click();
    `);
    await waitBodyText('Verify your email address');

    const teacherOobRes = await fetch(`${authBaseUrl}/emulator/v1/projects/${projectId}/oobCodes`);
    assert.equal(teacherOobRes.ok, true);
    const teacherOobPayload = (await teacherOobRes.json()) as {
      oobCodes?: Array<{ email: string; requestType: string; oobCode?: string }>;
    };
    const teacherVerify = teacherOobPayload.oobCodes?.find(
      (c) => c.email === teacherEmail && c.requestType === 'VERIFY_EMAIL' && c.oobCode,
    );
    assert.ok(teacherVerify?.oobCode, 'Teacher email verification oobCode must exist');
    const teacherVerifyApply = await fetch(
      `${authBaseUrl}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oobCode: teacherVerify.oobCode }),
      },
    );
    assert.equal(teacherVerifyApply.ok, true);

    await cdp.evaluate(sessionId, `
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('verified my email'));
      btn?.click();
    `);
    await waitBodyText('Join team', 10000);
    await cdp.evaluate(sessionId, `
      const tokInp = document.querySelector('input[placeholder*="invitation token"]');
      if (!tokInp || String(tokInp.value || '').trim().length < 16) {
        throw new Error('Expected ?invite= URL query to prefill token input, got: ' + String(tokInp?.value || ''));
      }
      const btn = Array.from(document.querySelectorAll('button')).find(
        b => b.textContent?.trim() === 'Join team' || b.textContent?.trim() === 'Accept Invitation',
      );
      if (!btn || btn.disabled) throw new Error('Join team / Accept Invitation button missing or disabled');
      btn.click();
    `);
    await waitBodyText('Nalanda E2E School', 10000);
    await waitBodyText('Your access role');
    const teacherUiCheck = await cdp.evaluate(sessionId, `
      const roleText = (document.getElementById('role-switcher')?.textContent || document.getElementById('role-switcher')?.value || '').trim();
      const navBtns = Array.from(document.querySelectorAll('nav button, aside button'))
        .filter(b => b.getClientRects().length > 0)
        .map(b => (b.textContent || '').trim());
      const opsBtn = Array.from(document.querySelectorAll('nav button, aside button')).find(b => b.getClientRects().length > 0 && b.textContent?.includes('Operations'));
      opsBtn?.click();
      const opDeadline = Date.now() + 8000;
      while (Date.now() < opDeadline) {
        const txt = document.body.innerText || '';
        if (!txt.includes('Loading workspace module') && txt.includes('Leave Requests')) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const bodyTxt = document.body.innerText || '';
      if (!bodyTxt.includes('Leave Requests')) throw new Error('OperationsView failed to mount for Teacher role');
      return {
        roleText,
        navBtns,
        hasAdmissionsNav: navBtns.some(t => t.includes('Admissions')),
        hasFeesNav: navBtns.some(t => t.includes('Fees')),
        hasFinanceTab: bodyTxt.includes('Finance & Accounting'),
        hasPayrollTab: bodyTxt.includes('HR & Payroll'),
      };
    `);
    assert.equal(teacherUiCheck.roleText, 'Teacher', `Expected #role-switcher to show Teacher, got ${JSON.stringify(teacherUiCheck)}`);
    assert.equal(teacherUiCheck.hasAdmissionsNav, false, `Teacher must not see Admissions nav tab. Info=${JSON.stringify(teacherUiCheck)}`);
    assert.equal(teacherUiCheck.hasFeesNav, false, `Teacher must not see Fees nav tab. Info=${JSON.stringify(teacherUiCheck)}`);
    assert.equal(teacherUiCheck.hasFinanceTab, false, `Teacher must not see Finance & Accounting in Operations. Info=${JSON.stringify(teacherUiCheck)}`);
    assert.equal(teacherUiCheck.hasPayrollTab, false, `Teacher must not see HR & Payroll in Operations. Info=${JSON.stringify(teacherUiCheck)}`);
    await shot(sessionId, '07_fullstack_teacher_rbac');

    const teacherSignInRes = await fetch(
      `${authBaseUrl}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: teacherEmail, password: 'TeacherPass#2026', returnSecureToken: true }),
      },
    );
    assert.equal(teacherSignInRes.ok, true, 'Teacher auth signInWithPassword must succeed');
    const teacherAuthJson = (await teacherSignInRes.json()) as { idToken: string };
    const createdSnapBeforeTeacher = await pgPersistence.loadWithVersionAsync();
    const activeTenantIdForTeacher = createdSnapBeforeTeacher?.snapshot.institutes?.[0]?.id;
    assert.ok(activeTenantIdForTeacher, 'Expected active tenant ID in PostgreSQL');
    assert.ok((createdSnapBeforeTeacher?.snapshot.memberships?.length ?? 0) >= 2, 'Expected Owner + Teacher memberships persisted in PostgreSQL');
    const teacherPayrollRes = await fetch(`${baseUrl}/api/tenants/${activeTenantIdForTeacher}/payroll`, {
      headers: { Authorization: `Bearer ${teacherAuthJson.idToken}` },
    });
    assert.equal(teacherPayrollRes.status, 403, `Expected Teacher GET /payroll to return 403, got ${teacherPayrollRes.status}`);

    // 11. Direct PostgreSQL SQL Audit Query Verification (Option A CAS + Option B 001..005 Normalized Tables)
    const snapCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM eduyield_state_snapshots');
    const tenantCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM tenants');
    const branchCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM branches');
    const leadCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM leads');
    const feeCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM fee_accounts');
    const payCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM payment_transactions');
    const auditCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM audit_logs');
    const jobQueueCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM eduyield_job_queue');
    const rateLimitCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM rate_limit_counters');
    const erpClassRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_classes_batches');
    const erpStuRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_students');
    const erpAttRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_attendance_sessions');
    const erpEvtRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_academic_events');
    const erpExpRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_expenses');
    const erpPayProfRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_payroll_profiles');
    const erpPayRunRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_payroll_runs');
    const erpPayItemRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM erp_payroll_items');
    const persistedSnap = await pgPersistence.loadWithVersionAsync();

    const sqlCounts = {
      snapshots: Number(snapCountRes.rows[0]?.cnt || 0),
      snapshotVersion: persistedSnap?.version ?? 0,
      tenants: Number(tenantCountRes.rows[0]?.cnt || 0),
      branches: Number(branchCountRes.rows[0]?.cnt || 0),
      leads: Number(leadCountRes.rows[0]?.cnt || 0),
      feeAccounts: Number(feeCountRes.rows[0]?.cnt || 0),
      paymentTransactions: Number(payCountRes.rows[0]?.cnt || 0),
      auditLogs: Number(auditCountRes.rows[0]?.cnt || 0),
      workflowRulesSaved: persistedSnap?.snapshot.workflowRules?.length ?? 0,
      workflowExecutionsRecorded: persistedSnap?.snapshot.workflowExecutions?.length ?? 0,
      durableJobs: Number(jobQueueCountRes.rows[0]?.cnt || 0),
      rateLimitCounters: Number(rateLimitCountRes.rows[0]?.cnt || 0),
      erpClassesBatches: Number(erpClassRes.rows[0]?.cnt || 0),
      erpStudents: Number(erpStuRes.rows[0]?.cnt || 0),
      erpAttendanceSessions: Number(erpAttRes.rows[0]?.cnt || 0),
      erpAcademicEvents: Number(erpEvtRes.rows[0]?.cnt || 0),
      erpExpenses: Number(erpExpRes.rows[0]?.cnt || 0),
      erpPayrollProfiles: Number(erpPayProfRes.rows[0]?.cnt || 0),
      erpPayrollRuns: Number(erpPayRunRes.rows[0]?.cnt || 0),
      erpPayrollItems: Number(erpPayItemRes.rows[0]?.cnt || 0),
    };

    assert.ok(sqlCounts.snapshots >= 1 && sqlCounts.snapshotVersion >= 1, 'Expected CAS snapshot version >= 1 in PostgreSQL');
    assert.ok(sqlCounts.tenants >= 1, 'Expected tenant row in PostgreSQL tenants table');
    assert.ok(sqlCounts.branches >= 1, 'Expected default branch row in PostgreSQL branches table');
    assert.ok(sqlCounts.leads >= 1, 'Expected lead row in PostgreSQL leads table');
    assert.ok(sqlCounts.feeAccounts >= 1, 'Expected fee account row in PostgreSQL fee_accounts table');
    assert.ok(sqlCounts.paymentTransactions >= 1, 'Expected payment transaction row in PostgreSQL payment_transactions table');
    assert.ok(sqlCounts.auditLogs >= 1, 'Expected audit log rows in PostgreSQL audit_logs table');
    assert.ok(sqlCounts.workflowRulesSaved >= 1, 'Expected saved workflow rule in PostgreSQL snapshot');
    assert.ok(sqlCounts.workflowExecutionsRecorded >= 1, 'Expected workflow execution record in PostgreSQL snapshot');
    assert.ok(sqlCounts.durableJobs >= 1 && processedByWorker >= 1, 'Expected durable job worker execution in eduyield_job_queue');
    assert.ok(sqlCounts.rateLimitCounters >= 1, 'Expected Postgres rate-limit counters from Chrome API calls');
    assert.ok(sqlCounts.erpClassesBatches >= 1, 'Expected normalized erp_classes_batches row in PostgreSQL');
    assert.ok(sqlCounts.erpStudents >= 1, 'Expected normalized erp_students row in PostgreSQL');
    assert.ok(sqlCounts.erpAttendanceSessions >= 1, 'Expected normalized erp_attendance_sessions row in PostgreSQL');
    assert.ok(sqlCounts.erpAcademicEvents >= 1, 'Expected normalized erp_academic_events row in PostgreSQL');
    assert.ok(sqlCounts.erpExpenses >= 1, 'Expected normalized erp_expenses row in PostgreSQL');
    assert.ok(sqlCounts.erpPayrollProfiles >= 1, 'Expected normalized erp_payroll_profiles row in PostgreSQL');
    assert.ok(sqlCounts.erpPayrollRuns >= 1, 'Expected normalized erp_payroll_runs row in PostgreSQL');
    assert.ok(sqlCounts.erpPayrollItems >= 1, 'Expected normalized erp_payroll_items row in PostgreSQL');
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageExceptions.length, 0, `Unexpected page exceptions: ${pageExceptions.join('; ')}`);
    assert.equal(unexpectedHttpErrors.length, 0, `Unexpected HTTP errors: ${JSON.stringify(unexpectedHttpErrors)}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          chromeAuthEmulatorVerified: true,
          postgresHardReloadSurvived: true,
          durableWorkerJobsProcessed: processedByWorker,
          sqlCounts,
          consoleErrors,
          pageExceptions,
          unexpectedHttpErrors,
        },
        null,
        2,
      ),
    );
  } finally {
    jobWorker.stop();
    if (cdp) cdp.close();
    if (chromeProc.exitCode === null) chromeProc.kill('SIGTERM');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 250));
    try {
      fs.rmSync(workRoot, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp handle race on cleanup
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
