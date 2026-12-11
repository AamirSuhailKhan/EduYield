import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function findBrowserExecutable() {
  const candidates = [
    process.env.EDUYIELD_BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to acquire free port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl, child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return;
    } catch {
      // Booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for /api/health');
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 8000);
      this.ws.addEventListener('open', () => {
        clearTimeout(t);
        resolve();
      }, { once: true });
      this.ws.addEventListener('error', (err) => {
        clearTimeout(t);
        reject(new Error(`CDP WebSocket error: ${err?.message || 'unknown'}`));
      }, { once: true });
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
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, 10000);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async evaluate(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression: `(async () => { ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    if (res.exceptionDetails) {
      throw new Error(
        `Browser JS exception: ${res.exceptionDetails.text || ''} ${res.exceptionDetails.exception?.description || ''}`,
      );
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore
    }
  }
}

async function waitForDevToolsWsUrl(chromeProc, userDataDir) {
  const activePortFile = path.join(userDataDir, 'DevToolsActivePort');
  let stderrBuf = '';
  chromeProc.stderr.on('data', (d) => {
    stderrBuf += d.toString();
  });

  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (chromeProc.exitCode !== null) {
      throw new Error(`Browser exited early (${chromeProc.exitCode}): ${stderrBuf}`);
    }
    if (fs.existsSync(activePortFile)) {
      const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
      if (lines.length >= 2 && /^\d+$/.test(lines[0])) {
        return `ws://127.0.0.1:${lines[0]}${lines[1]}`;
      }
    }
    const match = stderrBuf.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+/);
    if (match) return match[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for Chrome CDP endpoint. stderr=${stderrBuf}`);
}

async function stopChild(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

const browserExe = findBrowserExecutable();
if (!browserExe) {
  const strict = process.env.CI === 'true' || process.env.EDUYIELD_REQUIRE_BROWSER === 'true';
  console.log(
    JSON.stringify({
      ok: !strict,
      skipped: true,
      reason: 'No local Chrome/Edge binary found. Set EDUYIELD_BROWSER_PATH to enable browser checks.',
    }),
  );
  process.exit(strict ? 1 : 0);
}

const distIndex = path.resolve('dist/index.html');
if (!fs.existsSync(distIndex)) {
  throw new Error('dist/index.html missing. Run `npm run build` first.');
}

const port = await getFreePort();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-e2e-'));
const dataFile = path.join(tmpRoot, 'e2e-data.json');
const chromeProfileDir = path.join(tmpRoot, 'chrome-profile');
fs.mkdirSync(chromeProfileDir, { recursive: true });
const baseUrl = `http://127.0.0.1:${port}`;
const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');

const serverProc = spawn(process.execPath, [tsxCli, path.resolve('server.ts')], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    EDUYIELD_DATA_FILE: dataFile,
    ALLOW_FILE_PERSISTENCE: 'true',
    ENABLE_AI: 'false',
    ENABLE_PAYMENT_WEBHOOKS: 'false',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let browserProc = null;
let cdp = null;

try {
  await waitForHealth(baseUrl, serverProc);

  browserProc = spawn(
    browserExe,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${chromeProfileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const wsUrl = await waitForDevToolsWsUrl(browserProc, chromeProfileDir);
  cdp = new CdpClient(wsUrl);
  await cdp.connect();

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);

  const consoleErrors = [];
  const pageExceptions = [];

  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await cdp.send('Page.navigate', { url: `${baseUrl}/` }, sessionId);

  // Wait for Landing Page root hydration
  const landingLoaded = await cdp.evaluate(
    sessionId,
    `
      for (let i = 0; i < 60; i++) {
        if (document.body && document.body.innerText.includes('More admissions.')) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    `,
  );
  assert.equal(landingLoaded, true, 'Landing page must render headline');

  // Test Landing ProductPreview tab switch + Pricing modal pilot submission
  const landingChecks = await cdp.evaluate(
    sessionId,
    `
      const feePreviewBtn = document.querySelector('.ey-preview-nav button[aria-label="Fee desk"]');
      feePreviewBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
      const feePreviewRendered = document.body.innerText.includes('Collection ratio');

      const requestButtons = Array.from(document.querySelectorAll('#pricing button'));
      const pricingCta = requestButtons.find((b) => b.textContent?.includes('Request pilot proposal'));
      if (!pricingCta) throw new Error('Pricing Request pilot proposal CTA not found');
      pricingCta.click();
      await new Promise((r) => setTimeout(r, 120));

      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog || !dialog.textContent?.includes('Book an Institutional Pilot Demo')) {
        throw new Error('Pilot Demo modal did not open from pricing card');
      }

      const inputs = dialog.querySelectorAll('form input');
      // inputs: [0]=honeypot, [1]=contactName, [2]=roleTitle, [3]=institutionName, [4]=city, [5]=contactChannel
      const setReactInput = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setReactInput(inputs[1], 'Dr. Meera Nair');
      setReactInput(inputs[3], 'Saraswati Vidya Mandir');
      setReactInput(inputs[4], 'Nagpur');
      setReactInput(inputs[5], 'meera@svm.test');

      dialog.querySelector('form button[type="submit"]').click();
      let submitted = false;
      for (let i = 0; i < 40; i++) {
        if (dialog.textContent?.includes('Reference:')) {
          submitted = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      const closeBtn = dialog.querySelector('button[aria-label="Close demo dialog"]');
      closeBtn?.click();
      return { feePreviewRendered, submitted, overflow1440: document.documentElement.scrollWidth - window.innerWidth };
    `,
  );
  assert.equal(landingChecks.feePreviewRendered, true, 'Landing ProductPreview tabs must switch');
  assert.equal(landingChecks.submitted, true, 'Landing pilot demo form must persist to /api/public/demo-request');
  assert.ok(landingChecks.overflow1440 <= 1, `Landing 1440px overflow=${landingChecks.overflow1440}`);

  const persistedAfterDemo = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.equal(persistedAfterDemo.publicDemoRequests.length, 1);

  const landingMobileOverflows = [];
  for (const vp of [
    { width: 390, height: 844 },
    { width: 320, height: 700 },
  ]) {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: true },
      sessionId,
    );
    await new Promise((r) => setTimeout(r, 120));
    const mobOverflow = await cdp.evaluate(
      sessionId,
      `return document.documentElement.scrollWidth - window.innerWidth;`,
    );
    if (mobOverflow > 2) landingMobileOverflows.push({ width: vp.width, overflow: mobOverflow });
  }
  assert.equal(
    landingMobileOverflows.length,
    0,
    `Landing mobile horizontal overflow: ${JSON.stringify(landingMobileOverflows)}`,
  );

  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await new Promise((r) => setTimeout(r, 80));

  // Navigate to Workspace via "Explore the workspace" button and verify all 8 modules
  const workspaceLoaded = await cdp.evaluate(
    sessionId,
    `
      const exploreBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Explore the workspace'),
      );
      if (!exploreBtn) throw new Error('Explore the workspace button missing');
      exploreBtn.click();
      for (let i = 0; i < 60; i++) {
        if (document.body.innerText.includes('Monthly Impact')) {
          return true;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    `,
  );
  assert.equal(workspaceLoaded, true, 'Workspace Overview must load in browser');

  // Verify every tab across 1440px and 390px and 320px viewports
  const viewports = [
    { width: 1440, height: 900, mobile: false },
    { width: 390, height: 844, mobile: true },
    { width: 320, height: 700, mobile: true },
  ];

  const tabsToVerify = [
    { label: 'Overview', marker: 'Monthly Impact' },
    { label: 'Admissions Desk', marker: 'Admissions Recovery Desk' },
    { label: 'Fee Desk', marker: 'Fee Collection Desk' },
    { label: 'Task Queue', marker: 'Operator Task Queue' },
    { label: 'Playbooks & AI', marker: 'Playbooks, Templates & AI Copilot' },
    { label: 'Import & Audit', marker: 'Data Import & Onboarding Readiness' },
    { label: 'Parent Portal', marker: 'Parent & Guardian Fee Portal' },
    { label: 'Governance & RBAC', marker: 'Server Runtime' },
  ];

  const overflows = [];
  for (const vp of viewports) {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile },
      sessionId,
    );

    if (vp.width === 1440) {
      await cdp.send('Page.navigate', { url: `${baseUrl}/` }, sessionId);
      await cdp.evaluate(
        sessionId,
        `
          for (let i = 0; i < 40; i++) {
            if (document.body.innerText.includes('More admissions.')) break;
            await new Promise((r) => setTimeout(r, 100));
          }
          const btn = Array.from(document.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Explore the workspace'),
          );
          btn?.click();
          for (let i = 0; i < 40; i++) {
            if (document.body.innerText.includes('Monthly Impact')) break;
            await new Promise((r) => setTimeout(r, 100));
          }
        `,
      );
    }

    for (const tab of tabsToVerify) {
      const check = await cdp.evaluate(
        sessionId,
        `
          const mobileToggle = document.querySelector('button[aria-label="Open navigation menu"]');
          if (mobileToggle && mobileToggle.getClientRects().length > 0) {
            mobileToggle.click();
            await new Promise((r) => setTimeout(r, 100));
          }
          const navBtns = Array.from(
            document.querySelectorAll('nav[aria-label="Main navigation"] button, [aria-label="Workspace navigation"] button'),
          );
          const target = navBtns.find((b) => b.textContent?.includes(${JSON.stringify(tab.label)}));
          if (!target) throw new Error('Nav button not found for ' + ${JSON.stringify(tab.label)});
          target.click();
          let ok = false;
          for (let i = 0; i < 50; i++) {
            if (document.body.innerText.includes(${JSON.stringify(tab.marker)})) {
              ok = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 100));
          }
          await new Promise((r) => setTimeout(r, 120));
          return {
            ok,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        `,
      );
      assert.equal(check.ok, true, `Tab ${tab.label} failed to render "${tab.marker}" at ${vp.width}px`);
      if (check.overflow > 2) {
        overflows.push({ tab: tab.label, width: vp.width, scrollWidth: check.scrollWidth, innerWidth: check.innerWidth });
      }
      if (vp.width === 1440 && tab.label === 'Task Queue') {
        const handoverOk = await cdp.evaluate(
          sessionId,
          `
            const input = document.querySelector('input[aria-label="Shift handover summary"]');
            if (!input) throw new Error('Shift handover input missing');
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(input, 'Evening callback verification complete.');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const submit = input.closest('form')?.querySelector('button[type="submit"]');
            submit?.click();
            for (let i = 0; i < 30; i++) {
              if (document.body.innerText.includes('Recent Shift Handovers (1)')) return true;
              await new Promise((r) => setTimeout(r, 80));
            }
            return false;
          `,
        );
        assert.equal(handoverOk, true, 'Task Queue shift handover form must record and render Recent Shift Handovers (1)');
      }
    }
  }

  for (const evt of cdp.events) {
    if (evt.method === 'Runtime.exceptionThrown') {
      pageExceptions.push(evt.params?.exceptionDetails?.text || 'Uncaught exception');
    } else if (evt.method === 'Runtime.consoleAPICalled' && evt.params?.type === 'error') {
      const msg = (evt.params?.args || []).map((a) => a.value || a.description || '').join(' ');
      // Ignore expected 401/404 status only if explicitly intentional; fail on any React/runtime console errors
      consoleErrors.push(msg);
    }
  }

  console.log(
    JSON.stringify({
      ok: overflows.length === 0 && pageExceptions.length === 0 && consoleErrors.length === 0,
      browser: path.basename(browserExe),
      landingChecks,
      tabsChecked: tabsToVerify.length * viewports.length,
      overflows,
      pageExceptions,
      consoleErrors,
    }),
  );

  assert.equal(pageExceptions.length, 0, `Uncaught page exceptions: ${pageExceptions.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Browser console errors: ${consoleErrors.join('; ')}`);
  assert.equal(overflows.length, 0, `Horizontal overflow detected: ${JSON.stringify(overflows)}`);
} finally {
  cdp?.close();
  await stopChild(browserProc);
  await stopChild(serverProc);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
