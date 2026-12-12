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
  const migrationFiles = ['001_initial_schema.sql', '002_remediation_tables.sql', '003_durable_ops_and_epics.sql']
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
    await waitBodyText('Explore the workspace');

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

    // 5. Verify Governance shows PostgreSQL Backend Live & Fail-Closed Production Safety Gates
    await switchTab('Settings');
    await waitBodyText('PostgreSQL Database (Transactional CAS)');
    await cdp.evaluate(sessionId, `document.querySelector('button[aria-controls="ey-panel-access"]')?.click();`);
    await waitBodyText('Production Safety Gates & External Blocker Status (Fail-Closed)');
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
    await waitBodyText('PostgreSQL Database (Transactional CAS)');
    await cdp.evaluate(sessionId, `document.querySelector('button[aria-controls="ey-panel-access"]')?.click();`);
    await waitBodyText('Recent Server Audit Events');
    await waitBodyText('lead.created');

    // 11. Direct PostgreSQL SQL Audit Query Verification (Option A CAS + Option B Normalized Tables)
    const snapCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM eduyield_state_snapshots');
    const tenantCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM tenants');
    const branchCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM branches');
    const leadCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM leads');
    const feeCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM fee_accounts');
    const payCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM payment_transactions');
    const auditCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM audit_logs');
    const jobQueueCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM eduyield_job_queue');
    const rateLimitCountRes = await executor.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM rate_limit_counters');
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
