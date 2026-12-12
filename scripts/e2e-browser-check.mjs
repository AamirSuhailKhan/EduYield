import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

function buildMinimalXlsxBase64() {
  const xml = [
    '<worksheet><sheetData>',
    '<row r="1"><c r="A1" t="inlineStr"><is><t>student</t></is></c><c r="B1" t="inlineStr"><is><t>guardian</t></is></c><c r="C1" t="inlineStr"><is><t>phone</t></is></c><c r="D1" t="inlineStr"><is><t>course</t></is></c><c r="E1" t="inlineStr"><is><t>source</t></is></c><c r="F1" t="inlineStr"><is><t>value</t></is></c></row>',
    '<row r="2"><c r="A2" t="inlineStr"><is><t>Sanya Iyer</t></is></c><c r="B2" t="inlineStr"><is><t>Karthik Iyer</t></is></c><c r="C2" t="inlineStr"><is><t>+91 97123 45678</t></is></c><c r="D2" t="inlineStr"><is><t>JEE Advanced</t></is></c><c r="E2" t="inlineStr"><is><t>Google Ads</t></is></c><c r="F2"><v>72000</v></c></row>',
    '</sheetData></worksheet>',
  ].join('');
  const nameBuf = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');
  const raw = Buffer.from(xml, 'utf8');
  const payload = deflateRawSync(raw);
  let crc = 0xffffffff;
  for (let i = 0; i < raw.length; i++) {
    crc ^= raw[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  crc = (crc ^ 0xffffffff) >>> 0;

  const lh = Buffer.alloc(30 + nameBuf.length);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);
  lh.writeUInt16LE(8, 8);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(payload.length, 18);
  lh.writeUInt32LE(raw.length, 22);
  lh.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(lh, 30);

  const cd = Buffer.alloc(46 + nameBuf.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(payload.length, 20);
  cd.writeUInt32LE(raw.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42);
  nameBuf.copy(cd, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(lh.length + payload.length, 16);

  return Buffer.concat([lh, payload, cd, eocd]).toString('base64');
}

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

  send(method, params = {}, sessionId = undefined, timeoutMs = 25000) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, timeoutMs);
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
      try {
        const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
        if (lines.length >= 2 && /^\d+$/.test(lines[0])) {
          return `ws://127.0.0.1:${lines[0]}${lines[1]}`;
        }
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
        if (document.body && document.body.innerText.includes('Make room for')) return true;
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
      const pauseBtn = Array.from(document.querySelectorAll('.motion-hero-foot button')).find((b) =>
        b.textContent?.includes('Pause motion'),
      );
      pauseBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
      const motionPausedOk =
        Boolean(document.querySelector('.ey-motion-story.motion-paused')) &&
        pauseBtn?.getAttribute('aria-pressed') === 'true';
      pauseBtn?.click();
      await new Promise((r) => setTimeout(r, 40));

      const feePreviewBtn = Array.from(document.querySelectorAll('.motion-demo-grid aside button')).find((b) =>
        b.textContent?.includes('Fees'),
      );
      feePreviewBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
      const recordSampleFeeBtn = Array.from(document.querySelectorAll('.motion-demo-content button.motion-primary')).find((b) =>
        b.textContent?.includes('Record sample ₹2,000'),
      );
      recordSampleFeeBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
      const admPreviewBtn = Array.from(document.querySelectorAll('.motion-demo-grid aside button')).find((b) =>
        b.textContent?.includes('Admissions'),
      );
      admPreviewBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
      feePreviewBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
      const preservedProgress =
        document.body.innerText.includes('Every rupee has a record.') &&
        document.body.innerText.includes('₹10,000 outstanding');
      document.querySelector('.motion-demo-content button[aria-label="Reset this sample"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const feePreviewRendered =
        motionPausedOk &&
        preservedProgress &&
        document.body.innerText.includes('₹12,000 outstanding');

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

  const landingAllViewports = [
    { width: 320, height: 700, mobile: true },
    { width: 360, height: 740, mobile: true },
    { width: 375, height: 812, mobile: true },
    { width: 390, height: 844, mobile: true },
    { width: 414, height: 896, mobile: true },
    { width: 480, height: 854, mobile: true },
    { width: 768, height: 1024, mobile: false },
    { width: 820, height: 1180, mobile: false },
    { width: 1024, height: 768, mobile: false },
    { width: 1280, height: 800, mobile: false },
    { width: 1440, height: 900, mobile: false },
    { width: 1920, height: 1080, mobile: false },
    { width: 2560, height: 1440, mobile: false },
  ];
  const landingMobileOverflows = [];
  for (const vp of landingAllViewports) {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile },
      sessionId,
    );
    await new Promise((r) => setTimeout(r, 80));
    const mobOverflow = await cdp.evaluate(
      sessionId,
      `return document.documentElement.scrollWidth - window.innerWidth;`,
    );
    if (mobOverflow > 2) landingMobileOverflows.push({ width: vp.width, overflow: mobOverflow });
  }
  assert.equal(
    landingMobileOverflows.length,
    0,
    `Landing horizontal overflow across 13 viewports: ${JSON.stringify(landingMobileOverflows)}`,
  );

  // Verify public routes (/privacy, /terms, /trust, /does-not-exist-404) & Escape key dialog closing
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  const notFoundResp = await fetch(`${baseUrl}/does-not-exist-404`);
  assert.equal(notFoundResp.status, 404, 'Unknown path must return HTTP 404 status');

  await cdp.send('Page.navigate', { url: `${baseUrl}/does-not-exist-404` }, sessionId);
  const notFoundRendered = await cdp.evaluate(
    sessionId,
    `
      for (let i = 0; i < 40; i++) {
        const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') || '';
        if (document.body.innerText.includes('Page Not Found') && robots) {
          const backBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Back to EduYield Home'));
          backBtn?.click();
          for (let j = 0; j < 40; j++) {
            if (document.body.innerText.includes('Make room for')) return { ok: true, robots };
            await new Promise((r) => setTimeout(r, 80));
          }
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      return { ok: false };
    `,
  );
  assert.equal(notFoundRendered.ok, true, '404 view must render cleanly and navigate back to Home');
  assert.equal(notFoundRendered.robots, 'noindex, nofollow');

  await cdp.send('Page.navigate', { url: `${baseUrl}/privacy` }, sessionId);
  const privacyAndEscapeOk = await cdp.evaluate(
    sessionId,
    `
      let opened = false;
      for (let i = 0; i < 40; i++) {
        if (document.body.innerText.includes('Privacy Notice (Pilot Candidate)')) { opened = true; break; }
        await new Promise((r) => setTimeout(r, 80));
      }
      if (!opened) return false;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      for (let i = 0; i < 30; i++) {
        if (!document.querySelector('[role="dialog"]')) return true;
        await new Promise((r) => setTimeout(r, 60));
      }
      return false;
    `,
  );
  assert.equal(privacyAndEscapeOk, true, '/privacy modal must open and close cleanly on Escape');

  await cdp.send('Page.navigate', { url: `${baseUrl}/` }, sessionId);
  await new Promise((r) => setTimeout(r, 120));

  // Navigate to Workspace via "Explore workspace" button and verify all 9 modules
  const workspaceLoaded = await cdp.evaluate(
    sessionId,
    `
      let exploreBtn = null;
      for (let i = 0; i < 40; i++) {
        exploreBtn = Array.from(document.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Explore workspace'),
        );
        if (exploreBtn) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!exploreBtn) throw new Error('Explore workspace button missing');
      exploreBtn.click();
      for (let i = 0; i < 60; i++) {
        if (document.body.innerText.includes("Let's get to work.")) {
          return document.querySelector('meta[name="robots"]')?.getAttribute('content') === 'noindex, nofollow';
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    `,
  );
  assert.equal(workspaceLoaded, true, 'Workspace Overview must load with noindex meta tag in browser');

  // Verify every workspace tab across 1440px, 768px, 390px and 320px viewports
  const viewports = [
    { width: 1440, height: 900, mobile: false },
    { width: 768, height: 1024, mobile: false },
    { width: 390, height: 844, mobile: true },
    { width: 320, height: 700, mobile: true },
  ];

  const tabsToVerify = [
    { label: 'Today', marker: "Let's get to work." },
    { label: 'Students', marker: 'Student Directory' },
    { label: 'Reports', marker: 'Revenue reports' },
    { label: 'Admissions', marker: 'Track enquiries, contact families' },
    { label: 'Fees', marker: 'Review outstanding fees' },
    { label: 'Academics', marker: 'Attendance, Timetable, Homework & Exams' },
    { label: 'My tasks', marker: 'See what needs attention next' },
    { label: 'Operations', marker: 'Operations, Finance & Staff Payroll' },
    { label: 'Automation', marker: 'Automation & messages' },
    { label: 'Import data', marker: 'Upload and map your records' },
    { label: 'Family portal', marker: 'Your fee statement' },
    { label: 'Settings', marker: 'Settings & security' },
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
            if (document.body.innerText.includes('Make room for')) break;
            await new Promise((r) => setTimeout(r, 100));
          }
          const btn = Array.from(document.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Explore workspace'),
          );
          btn?.click();
          for (let i = 0; i < 40; i++) {
            if (document.body.innerText.includes("Let's get to work.")) break;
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
          const target = navBtns.find((b) => b.getClientRects().length > 0 && b.textContent?.includes(${JSON.stringify(tab.label)}));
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
      if (vp.width === 1440 && tab.label === 'My tasks') {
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

  // Restore Desktop 1440x900 viewport for end-to-end interactive workflow verification
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await new Promise((r) => setTimeout(r, 150));

  // Focus-mode and quick-navigation regression coverage for the redesigned shell.
  const redesignedNavigationOk = await cdp.evaluate(sessionId, `
    const trigger = document.querySelector('button[aria-label="Find a workspace page"]');
    if (!trigger) return false;
    trigger.click();
    await new Promise(r => setTimeout(r, 100));
    const dialog = document.querySelector('[role="dialog"][aria-label="Find a workspace page"]');
    if (!dialog) return false;
    const input = dialog.querySelector('input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'templates');
    input.dispatchEvent(new Event('input', {bubbles:true}));
    await new Promise(r => setTimeout(r, 100));
    const results = Array.from(dialog.querySelectorAll('.ey-command-results button'));
    if (results.length !== 1 || !results[0].textContent.includes('Automation')) return false;
    results[0].click();
    for (let i=0;i<40 && !document.querySelector('#ey-panel-assist');i++) await new Promise(r => setTimeout(r,100));
    const assist = document.querySelector('#ey-panel-assist');
    const templates = document.querySelector('#ey-panel-templates');
    if (!assist || !templates || !assist.hidden || templates.hidden) return false;
    document.querySelector('button[aria-controls="ey-panel-assist"]').click();
    await new Promise(r => setTimeout(r,100));
    if (assist.hidden || !templates.hidden) return false;
    Array.from(document.querySelectorAll('.ey-focus-sections button')).find(b => b.textContent === 'All sections').click();
    await new Promise(r => setTimeout(r,100));
    return !assist.hidden && !templates.hidden;
  `);
  assert.equal(redesignedNavigationOk, true, 'Quick page search and focus sections must work');

  const runtimePrelude = `
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const setControlValue = (el, value) => {
        if (!el) throw new Error('Missing form control');
        const proto = el.tagName === 'TEXTAREA'
          ? HTMLTextAreaElement.prototype
          : el.tagName === 'SELECT'
            ? HTMLSelectElement.prototype
            : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (!setter) throw new Error('Missing value setter for ' + el.tagName);
        setter.call(el, value);
        el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        if (el.tagName !== 'SELECT') el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const findButton = (label, root = document) =>
        Array.from(root.querySelectorAll('button')).find(
          (b) => !b.disabled && ((b.textContent || '').trim() === label || (b.textContent || '').includes(label)),
        );
      const clickNav = async (label) => {
        const navBtn = Array.from(document.querySelectorAll('aside nav button')).find(
          (b) => (b.textContent || '').includes(label),
        );
        if (!navBtn) throw new Error('Nav button not found: ' + label);
        navBtn.click();
        await wait(200);
      };
      const activeDialog = () =>
        Array.from(document.querySelectorAll('[role="dialog"]')).find((el) => el.getClientRects().length > 0) || null;
      const waitForCondition = async (fn, desc, timeoutMs = 4000) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const val = fn();
          if (val) return val;
          await wait(40);
        }
        const dlg = activeDialog()?.textContent?.slice(0, 260) || 'none';
        throw new Error('Timed out waiting for: ' + desc + ' | dialog=' + dlg);
      };
  `;

  const overviewResetOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      await clickNav('Reports');
      document.querySelector('.studio-filters summary').click();
      const winSelect = document.querySelector('select[aria-label="Filter by lead date window"]');
      setControlValue(winSelect, '7d');
      await wait(100);
      const resetFilterBtn = await waitForCondition(() => findButton('Reset Filters'), 'Reports Reset Filters button');
      resetFilterBtn.click();
      await wait(100);
      if (winSelect.value !== 'all') throw new Error('Reports Reset Filters failed');
      return true;
    `,
  );

  const admissionsLifecycleAndDupCheckOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      await clickNav('Admissions');
      await waitForCondition(() => document.getElementById('nx-record-detail'), 'Admissions Work inbox detail pane');
      findButton('Add Lead').click();
      await waitForCondition(() => document.getElementById('lead-student'), 'Add Lead dialog');
      setControlValue(document.getElementById('lead-student'), 'Nikhil Joshi');
      setControlValue(document.getElementById('lead-guardian'), 'Ramesh Joshi');
      setControlValue(document.getElementById('lead-phone'), '+91 97111 22334');
      setControlValue(document.getElementById('lead-course'), 'NEET Target 2027');
      setControlValue(document.getElementById('lead-value'), '68000');
      await wait(50);
      findButton('Save & Start 5m SLA').click();

      findButton('Table').click();
      const nikhilRow = await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi')),
        'Nikhil Joshi lead row',
      );
      findButton('Log Call', nikhilRow).click();
      await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi') && tr.textContent?.includes('Contacted')),
        'Nikhil Joshi Contacted stage',
      );
      const nikhilRow2 = Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi'));
      findButton('Book Demo', nikhilRow2).click();
      const demoInput = await waitForCondition(() => document.getElementById('demo-slot-input'), 'Book Demo input');
      setControlValue(demoInput, '2026-12-20 11:00 AM');
      await wait(40);
      findButton('Confirm Slot').click();
      await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi') && tr.textContent?.includes('Demo Booked')),
        'Nikhil Joshi Demo Booked stage',
      );
      const nikhilRow3 = Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi'));
      findButton('Admit', nikhilRow3).click();
      await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi') && tr.textContent?.includes('Create Fee Ledger')),
        'Create Fee Ledger button',
      );

      // Verify Duplicate Lead conflict warning & clean state reset on close+reopen
      findButton('Add Lead').click();
      await waitForCondition(() => document.getElementById('lead-student'), 'Duplicate check Add Lead dialog');
      setControlValue(document.getElementById('lead-student'), 'Duplicate Sibling');
      setControlValue(document.getElementById('lead-guardian'), 'Ramesh Joshi');
      setControlValue(document.getElementById('lead-phone'), '09711122334');
      setControlValue(document.getElementById('lead-course'), 'JEE');
      await wait(50);
      findButton('Save & Start 5m SLA').click();
      await waitForCondition(
        () => {
          const dialog = document.querySelector('[role="dialog"][aria-labelledby="add-lead-title"]');
          return dialog && dialog.textContent?.includes('Duplicate guardian mobile in this institute') && dialog.textContent?.includes('Create anyway');
        },
        'Duplicate conflict alert',
      );
      findButton('Cancel', document.querySelector('[role="dialog"][aria-labelledby="add-lead-title"]')).click();
      await waitForCondition(() => !document.querySelector('[role="dialog"][aria-labelledby="add-lead-title"]'), 'Close Add Lead modal');
      findButton('Add Lead').click();
      const reopened = await waitForCondition(() => document.querySelector('[role="dialog"][aria-labelledby="add-lead-title"]'), 'Reopen Add Lead modal');
      if (reopened.textContent?.includes('Duplicate guardian mobile in this institute')) {
        throw new Error('Stale duplicate alert leaked on modal reopen');
      }
      findButton('Cancel', reopened).click();
      await waitForCondition(() => !document.querySelector('[role="dialog"][aria-labelledby="add-lead-title"]'), 'Close clean Add Lead modal');

      // Convert Nikhil Joshi -> Fee Desk prefill modal
      const nikhilRow4 = Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi'));
      findButton('Create Fee Ledger', nikhilRow4).click();
      return true;
    `,
  );

  const feePayHoldAndInstallmentOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      const feeModal = await waitForCondition(
        () => {
          const d = document.querySelector('[role="dialog"][aria-label="Add fee account"]');
          return d && document.getElementById('fee-stu')?.value === 'Nikhil Joshi' ? d : null;
        },
        'Prefilled Fee Account modal',
      );
      findButton('Add to Ledger', feeModal).click();
      const nikhilWorkbenchBtn = await waitForCondition(
        () => Array.from(document.querySelectorAll('.nx-record-list button')).find((b) => b.textContent?.includes('Nikhil Joshi')),
        'Nikhil Joshi item in Fee Account workspace list',
      );
      nikhilWorkbenchBtn.click();
      await waitForCondition(
        () => document.getElementById('nx-record-detail')?.textContent?.includes('Nikhil Joshi'),
        'Nikhil Joshi selected in Fee Account workspace detail',
      );
      findButton('Full ledger').click();
      const feeRow = await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi')),
        'Nikhil Joshi fee ledger row',
      );

      findButton('Record Pay', feeRow).click();
      const payAmt = await waitForCondition(() => document.getElementById('pay-amount'), 'Record Payment modal');
      setControlValue(payAmt, '10000');
      setControlValue(document.getElementById('pay-ref'), 'UTR-CHROME-99');
      await wait(40);
      findButton('Save Receipt (Pending Verification)').click();
      await waitForCondition(() => findButton('Receipts (1)'), 'Receipts count 1');
      findButton('Receipts (1)').click();
      const recDialog = await waitForCondition(() => document.querySelector('[role="dialog"][aria-label="Manual payment receipts"]'), 'Receipts dialog');
      if (!recDialog.textContent?.includes('UTR-CHROME-99')) throw new Error('Receipt UTR missing in receipts dialog');
      findButton('Done', recDialog).click();
      await waitForCondition(() => !document.querySelector('[role="dialog"]'), 'Close receipts dialog');

      const feeRow2 = Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi'));
      feeRow2.querySelector('button[aria-label="Set Principal Hold for Nikhil Joshi"]').click();
      const holdInput = await waitForCondition(() => document.getElementById('hold-reason'), 'Hold reason modal');
      setControlValue(holdInput, 'Hardship review E2E');
      await wait(40);
      findButton('Enable Hold').click();
      await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi') && tr.textContent?.includes('Principal Hold Active')),
        'Principal Hold Active row badge',
      );
      const feeRowHeld = Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi'));
      feeRowHeld.querySelector('button[aria-label="Release Principal Hold for Nikhil Joshi"]').click();
      await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi') && !tr.textContent?.includes('Principal Hold Active')),
        'Release Principal Hold',
      );

      const feeRowQr = Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi'));
      feeRowQr.querySelector('button[aria-label="Payment integration status for Nikhil Joshi"]').click();
      const qrDialog = await waitForCondition(() => document.querySelector('[role="dialog"][aria-label="Payment integration status"]'), 'QR status dialog');
      setControlValue(qrDialog.querySelector('select[aria-label="Number of installments"]'), '4');
      await wait(60);
      findButton('Log Initiated Intent', qrDialog).click();
      await waitForCondition(
        () => qrDialog.querySelector('[role="alert"]')?.textContent?.includes('Server RBAC mode'),
        'In-modal payment intent error alert',
      );
      findButton('Save 4-Part Schedule', qrDialog).click();
      await waitForCondition(() => !document.querySelector('[role="dialog"]'), 'Close QR modal after save');

      // BUG-AUD-01 regression check: clicking Create Fee Ledger again on an already-converted lead opens existing ledger cleanly
      await clickNav('Admissions');
      await waitForCondition(() => findButton('Table'), 'Admissions Table view toggle');
      findButton('Table').click();
      const nikhilRowDup = await waitForCondition(
        () => Array.from(document.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Nikhil Joshi')),
        'Nikhil Joshi in Admissions Desk',
      );
      findButton('Create Fee Ledger', nikhilRowDup).click();
      await waitForCondition(
        () =>
          document.body.textContent?.includes('Fee account already exists for Nikhil Joshi') &&
          document.body.textContent?.includes('Audit Trail & Interactions'),
        'Duplicate conversion opens existing fee ledger instead of double-billing',
      );
      document.querySelector('button[aria-label="Close timeline"]')?.click();
      await waitForCondition(() => !document.querySelector('[role="dialog"]'), 'Close existing ledger timeline');
      return true;
    `,
  );

  const taskCallbackAndCompleteOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      await clickNav('My tasks');
      findButton('+ Schedule Callback Task').click();
      const cbBtn = await waitForCondition(() => findButton('Add to Queue'), 'Callback form');
      const cbForm = cbBtn.closest('form');
      setControlValue(cbForm.querySelector('input[placeholder="Student name"]'), 'Riya Sen');
      setControlValue(cbForm.querySelector('input[placeholder="10-digit phone"]'), '9811100022');
      setControlValue(cbForm.querySelector('input[placeholder="Callback objective..."]'), 'Confirm sibling fee structure');
      await wait(40);
      cbBtn.click();
      await waitForCondition(() => document.body.textContent?.includes('Confirm sibling fee structure'), 'Callback added to queue');

      const taskNotes = document.getElementById('task-notes');
      if (!taskNotes) throw new Error('Expected active Pending task form (#task-notes)');
      setControlValue(taskNotes, 'Guardian requested Friday callback in Hindi.');
      await wait(40);
      findButton('Complete & Log Outcome').click();
      await wait(150);
      const completedTab = Array.from(document.querySelectorAll('[role="tab"]')).find(
        (b) => (b.textContent || '').trim() === 'Completed',
      );
      if (!completedTab) throw new Error('Completed status tab missing');
      completedTab.click();
      await waitForCondition(
        () =>
          document.body.textContent?.includes('Task completed with outcome') &&
          document.body.textContent?.includes('Guardian requested Friday callback in Hindi.'),
        'Completed task banner',
      );
      return true;
    `,
  );

  const inlineCsvThreeBadRowsRepairedOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      await clickNav('Import data');
      findButton('Try sample validation errors').click();
      await wait(60);
      findButton('Review records').click();
      await waitForCondition(
        () => document.body.textContent?.includes('Review your import') && document.body.textContent?.includes('3 row(s) need inline correction before import'),
        '3 bad rows preview',
      );
      setControlValue(document.querySelector('input[aria-label="Row 2 student"]'), 'Ananya Verma');
      setControlValue(document.querySelector('input[aria-label="Row 3 phone"]'), '09876511102');
      setControlValue(document.querySelector('input[aria-label="Row 4 guardian"]'), 'Priya Kulkarni');
      setControlValue(document.querySelector('input[aria-label="Row 4 value"]'), '55000');
      await wait(40);
      findButton('Apply Inline Fixes & Re-Validate').click();
      const confirmImportBtn = await waitForCondition(
        () => findButton('Confirm & Import 3 Records'),
        'Enabled Confirm & Import 3 Records button',
      );
      confirmImportBtn.click();
      await waitForCondition(
        () => document.body.textContent?.includes('Imported 3 unique leads'),
        'CSV import confirmation banner',
      );
      return true;
    `,
  );

  const xlsxSampleBase64 = buildMinimalXlsxBase64();
  const xlsxUploadImportOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      const binStr = atob('${xlsxSampleBase64}');
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const file = new File([bytes], 'leads-pilot.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      const fileInput = document.querySelector('input[aria-label="Upload CSV or Excel file"]');
      if (!fileInput) throw new Error('File upload input missing');
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));

      await waitForCondition(
        () => document.body.textContent?.includes('Loaded "leads-pilot.xlsx"'),
        '.xlsx upload server conversion banner',
      );
      findButton('Review records').click();
      const confirmXlsxBtn = await waitForCondition(
        () => findButton('Confirm & Import 1 Record'),
        'Enabled Confirm & Import 1 Record button for .xlsx',
      );
      confirmXlsxBtn.click();
      await waitForCondition(
        () => document.body.textContent?.includes('Imported 1 unique leads'),
        '.xlsx import confirmation banner',
      );
      return true;
    `,
  );

  const parentPortalAndResolveOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      await clickNav('Family portal');
      const parentSelect = document.getElementById('parent-student-select');
      const nikhilOption = Array.from(parentSelect.options).find((o) => o.textContent?.includes('Nikhil Joshi'));
      if (!nikhilOption) throw new Error('Nikhil Joshi missing in Family portal selector');
      setControlValue(parentSelect, nikhilOption.value);
      await waitForCondition(
        () => document.body.textContent?.includes('UTR-CHROME-99'),
        'Family portal receipt UTR-CHROME-99',
      );
      findButton('Support & preferences').click();
      await waitForCondition(
        () => document.body.textContent?.includes('Approved Installment Schedule') && document.body.textContent?.includes('Installment #4'),
        'Family portal approved installment schedule',
      );
      setControlValue(document.getElementById('parent-req-msg'), 'Need monthly salary date alignment for next installment.');
      await wait(40);
      findButton('Submit Guardian Request').click();
      await waitForCondition(
        () => document.body.textContent?.includes('Need monthly salary date alignment'),
        'Submitted Parent Request card',
      );
      await clickNav('Fees');
      await waitForCondition(
        () => document.body.textContent?.includes('Open Guardian Portal Requests (1)'),
        'Fee Desk open guardian request banner',
      );
      const resolveBtn = Array.from(document.querySelectorAll('button')).find(
        (b) => (b.textContent || '').trim() === 'Resolve',
      );
      if (!resolveBtn) throw new Error('Resolve guardian request button missing');
      resolveBtn.click();
      await waitForCondition(
        () => !document.body.textContent?.includes('Open Guardian Portal Requests'),
        'Fee Desk guardian request resolved',
      );
      return true;
    `,
  );

  const erpOsJourneysOk = await cdp.evaluate(
    sessionId,
    `${runtimePrelude}
      await clickNav('Students');
      await waitForCondition(() => document.body.textContent?.includes('EY-2627-001'), 'Seeded Student EY-2627-001');
      findButton('Courses & Batches').click();
      await waitForCondition(() => document.body.textContent?.includes('NEET 2027 2-Year Classroom'), 'Class Batch Card');
      await clickNav('Academics');
      await waitForCondition(() => document.body.textContent?.includes('Class Attendance Roster'), 'Attendance Roster');
      findButton('Mark All Present').click();
      findButton('timetable').click();
      await waitForCondition(() => document.body.textContent?.includes('Weekly Schedule (Conflict-Checked)'), 'Timetable Grid');
      findButton('Exams & Reports').click();
      await waitForCondition(() => document.body.textContent?.includes('Minor Test 04 (PCB)'), 'Published Exam Term');
      await clickNav('Operations');
      await waitForCondition(() => document.body.textContent?.includes('Leave Requests & Substitution Queue'), 'Operations Leave Tab');
      findButton('Library Loans').click();
      await waitForCondition(() => document.body.textContent?.includes('Concepts of Physics Vol 1'), 'Library Catalogue');
      findButton('Transport Routes').click();
      await waitForCondition(() => document.body.textContent?.includes('Bus Routes & Seat Capacity'), 'Transport Routes');
      await clickNav('Family portal');
      const sidSelect = document.getElementById('parent-student-select');
      const sidOpt = Array.from(sidSelect.options).find((o) => o.textContent?.includes('Siddharth Rao'));
      if (!sidOpt) throw new Error('Siddharth Rao missing in Family portal selector');
      setControlValue(sidSelect, sidOpt.value);
      await wait(40);
      findButton('Academics & reports').click();
      await waitForCondition(
        () =>
          document.body.textContent?.includes('Attendance Summary') &&
          document.body.textContent?.includes('Minor Test 04 (JEE Physics)') &&
          document.body.textContent?.includes('Academic Calendar & Holidays'),
        'Family portal child academics, report card & calendar',
      );

      // M2 OS checks: Session switcher, Bulk Promote modal, Calendar Holiday warning, Finance Trial Balance, Payroll run & Teacher isolation
      const sessSelect = document.querySelector('select[aria-label="Active academic session"]');
      if (!sessSelect) throw new Error('Academic session switcher missing from top bar');
      setControlValue(sessSelect, '2027-28');
      await waitForCondition(() => document.body.textContent?.includes('Session 2027-28') || document.querySelector('select[aria-label="Active academic session"]')?.value === '2027-28', 'Session switched to 2027-28');
      setControlValue(sessSelect, '2026-27');
      await wait(40);

      await clickNav('Students');
      const firstStuCheck = await waitForCondition(() => document.querySelector('table tbody input[type="checkbox"]'), 'Student row bulk-select checkbox');
      firstStuCheck.click();
      const promoBtn = await waitForCondition(() => findButton('Promote Selected'), 'Promote Selected button');
      promoBtn.click();
      const promoDlg = await waitForCondition(() => document.querySelector('[role="dialog"][aria-label="Bulk Promote Cohort"]'), 'Bulk Promote Cohort modal');
      findButton('Cancel', promoDlg).click();
      await waitForCondition(() => !document.querySelector('[role="dialog"][aria-label="Bulk Promote Cohort"]'), 'Close Bulk Promote modal');

      await clickNav('Academics');
      findButton('Calendar').click();
      await waitForCondition(() => document.body.textContent?.includes('Academic Calendar & Holidays'), 'Calendar & Holidays section');
      const calTitle = await waitForCondition(() => document.querySelector('input[placeholder="Event or Holiday title"]'), 'Calendar form title');
      setControlValue(calTitle, 'Chhatrapati Shivaji Maharaj Jayanti Holiday');
      await wait(30);
      findButton('Save Calendar Event').click();
      await waitForCondition(() => document.body.textContent?.includes('Chhatrapati Shivaji Maharaj Jayanti Holiday'), 'New holiday in calendar');
      findButton('attendance').click();
      await waitForCondition(() => document.body.textContent?.includes('Academic Holiday'), 'Attendance holiday notice banner');

      await clickNav('Operations');
      findButton('Finance & Accounting').click();
      await waitForCondition(() => document.body.textContent?.includes('Balanced Double-Entry (Dr = Cr)'), 'Balanced Double-Entry KPI');
      setControlValue(document.querySelector('input[placeholder="Amount INR"]'), '4500');
      setControlValue(document.querySelector('input[placeholder="Vendor / Payee"]'), 'MSEB Power Utility');
      await wait(30);
      findButton('Save Expense Voucher').click();
      await waitForCondition(() => document.body.textContent?.includes('MSEB Power Utility') && document.body.textContent?.includes('Balanced Double-Entry (Dr = Cr)'), 'Saved expense voucher with balanced trial balance');

      findButton('HR & Payroll').click();
      await waitForCondition(() => document.body.textContent?.includes('Staff Compensation Profiles'), 'Payroll confidentiality & profiles');
      setControlValue(document.querySelector('input[aria-label="Payroll run month"]'), '2026-12');
      await wait(30);
      findButton('Generate Draft Run').click();
      await waitForCondition(() => document.body.textContent?.includes('2026-12'), 'Generated 2026-12 payroll draft run');
      const lockPayBtn = findButton('Lock Payroll');
      if (lockPayBtn) {
        lockPayBtn.click();
        await waitForCondition(() => findButton('Record Payout'), 'Payroll transitioned drafted -> locked');
      }

      // Switch perspective to Teacher in Demo mode -> Payroll & Finance sub-tabs MUST vanish & Home shows Teacher academics
      const roleSelect = document.getElementById('role-switcher');
      if (roleSelect && roleSelect.tagName === 'SELECT') {
        setControlValue(roleSelect, 'Teacher');
        await wait(60);
        if (document.body.textContent?.includes('Finance & Accounting') || document.body.textContent?.includes('HR & Payroll')) {
          throw new Error('Teacher role perspective must not show Finance & Accounting or HR & Payroll');
        }
        await clickNav('Today');
        await waitForCondition(() => document.body.textContent?.includes("Today's academics"), 'Teacher Today dashboard academics card');
        setControlValue(document.getElementById('role-switcher'), 'Owner');
        await wait(60);
      }

      // Public Enquiry Link Flow from Admissions -> Open Form -> Submit Lead cleanly
      await clickNav('Admissions');
      const enqLinkBtn = await waitForCondition(() => findButton('Enquiry Link'), 'Enquiry Link button in Admissions');
      enqLinkBtn.click();
      const openFormBtn = await waitForCondition(() => findButton('Open Form'), 'Open Form button');
      openFormBtn.click();
      await waitForCondition(() => document.getElementById('pub-stu-name'), 'Public Admission Form page');
      setControlValue(document.getElementById('pub-stu-name'), 'Tanvi Kulkarni');
      setControlValue(document.getElementById('pub-guard-name'), 'Suhas Kulkarni');
      setControlValue(document.getElementById('pub-phone'), '+91 98200 77889');
      await wait(40);
      findButton('Request Admission Call').click();
      await waitForCondition(() => document.body.textContent?.includes('Enquiry Submitted'), 'Public enquiry confirmation');
      findButton('EduYield Home').click();
      await waitForCondition(() => document.body.textContent?.includes('Admissions'), 'Return to EduYield Home');

      // Interactive Product Tour step-through (Admissions -> Fees -> Daily work)
      const tour = document.querySelector('.motion-tour');
      if (!tour) throw new Error('Landing page interactive product tour missing');
      const tourAside = Array.from(tour.querySelectorAll('aside button'));
      tourAside.find((b) => b.textContent?.includes('Admissions'))?.click();
      await wait(60);
      findButton('Log first contact', tour)?.click();
      await waitForCondition(() => tour.textContent?.includes('First contact recorded'), 'Tour Admissions step 1');
      tourAside.find((b) => b.textContent?.includes('Fees'))?.click();
      await wait(60);
      findButton('Record sample ₹2,000', tour)?.click();
      await waitForCondition(() => tour.textContent?.includes('₹10,000 outstanding'), 'Tour Fees step 1');
      tourAside.find((b) => b.textContent?.includes('Daily work'))?.click();
      await wait(60);
      findButton('Review sample task', tour)?.click();
      await waitForCondition(() => tour.textContent?.includes('Contact reviewed'), 'Tour Daily work step 1');
      return true;
    `,
  );

  const interactiveOutcome = {
    overviewResetOk,
    admissionsLifecycleAndDupCheckOk,
    feePayHoldAndInstallmentOk,
    taskCallbackAndCompleteOk,
    inlineCsvThreeBadRowsRepairedOk,
    xlsxUploadImportOk,
    parentPortalAndResolveOk,
    erpOsJourneysOk,
  };

  for (const evt of cdp.events) {
    if (evt.method === 'Runtime.exceptionThrown') {
      pageExceptions.push(evt.params?.exceptionDetails?.text || 'Uncaught exception');
    } else if (evt.method === 'Runtime.consoleAPICalled' && evt.params?.type === 'error') {
      const msg = (evt.params?.args || []).map((a) => a.value || a.description || '').join(' ');
      consoleErrors.push(msg);
    }
  }

  assert.equal(pageExceptions.length, 0, `Uncaught page exceptions: ${pageExceptions.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Browser console errors: ${consoleErrors.join('; ')}`);
  assert.equal(overflows.length, 0, `Horizontal overflow detected: ${JSON.stringify(overflows)}`);
  assert.equal(interactiveOutcome.overviewResetOk, true);
  assert.equal(interactiveOutcome.admissionsLifecycleAndDupCheckOk, true);
  assert.equal(interactiveOutcome.feePayHoldAndInstallmentOk, true);
  assert.equal(interactiveOutcome.taskCallbackAndCompleteOk, true);
  assert.equal(interactiveOutcome.inlineCsvThreeBadRowsRepairedOk, true);
  assert.equal(interactiveOutcome.xlsxUploadImportOk, true);
  assert.equal(interactiveOutcome.parentPortalAndResolveOk, true);
  assert.equal(interactiveOutcome.erpOsJourneysOk, true);

  console.log(
    JSON.stringify({
      ok: overflows.length === 0 && pageExceptions.length === 0 && consoleErrors.length === 0,
      browser: path.basename(browserExe),
      landingViewportsChecked: landingAllViewports.length,
      landingChecks,
      routesVerified: ['/does-not-exist-404', '/privacy', '/workspace'],
      tabsChecked: tabsToVerify.length * viewports.length,
      interactiveOutcome,
      overflows,
      pageExceptions,
      consoleErrors,
    }),
  );
} finally {
  cdp?.close();
  await stopChild(browserProc);
  await stopChild(serverProc);
  await new Promise((r) => setTimeout(r, 250));
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  } catch {
    // Ignore transient Windows Chrome profile handle lock on temp dir cleanup
  }
}
