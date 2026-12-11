import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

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
      throw new Error(`Production server exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return res;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for /api/health on production server');
}

const distIndex = path.resolve('dist/index.html');
if (!fs.existsSync(distIndex)) {
  throw new Error('dist/index.html missing. Run `npm run build` before smoke-production-server.mjs.');
}

const port = await getFreePort();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-prod-smoke-'));
const dataFile = path.join(tmpDir, 'prod-smoke.json');
const baseUrl = `http://127.0.0.1:${port}`;
const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');

const child = spawn(process.execPath, [tsxCli, path.resolve('server.ts')], {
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

let serverLogs = '';
child.stdout.on('data', (chunk) => {
  serverLogs += chunk.toString();
});
child.stderr.on('data', (chunk) => {
  serverLogs += chunk.toString();
});

try {
  const healthRes = await waitForHealth(baseUrl, child);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.environment, 'production');
  assert.equal(health.persistenceMode, 'configured');
  assert.equal(health.aiEnabled, false);
  assert.equal(health.paymentWebhooksEnabled, false);

  const rootRes = await fetch(`${baseUrl}/`);
  assert.equal(rootRes.status, 200);
  assert.match(rootRes.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.equal(rootRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(rootRes.headers.get('x-frame-options'), 'DENY');
  const rootHtml = await rootRes.text();
  assert.ok(rootHtml.includes('EduYield'), 'Production dist HTML must include EduYield');

  for (const spaPath of ['/workspace', '/privacy', '/terms', '/security', '/pricing']) {
    const spaRes = await fetch(`${baseUrl}${spaPath}`);
    assert.equal(spaRes.status, 200, `SPA route ${spaPath} should serve index.html`);
    assert.ok((await spaRes.text()).includes('id="root"'));
  }

  const robotsRes = await fetch(`${baseUrl}/robots.txt`);
  assert.equal(robotsRes.status, 200);

  const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
  assert.equal(sitemapRes.status, 200);
  const sitemapXml = await sitemapRes.text();
  assert.ok(sitemapXml.includes('/security'));
  assert.ok(sitemapXml.includes('/pricing'));

  const unauthTenants = await fetch(`${baseUrl}/api/tenants`);
  assert.equal(unauthTenants.status, 401);

  const missingApi = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(missingApi.status, 404);
  const missingJson = await missingApi.json();
  assert.equal(missingJson.error, 'API route not found');

  const demoRes = await fetch(`${baseUrl}/api/public/demo-request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contactName: 'Smoke Verifier',
      roleTitle: 'Principal',
      institutionName: 'Prod Smoke Vidyalaya',
      city: 'Pune',
      segment: 'School',
      contactChannel: 'principal@smoke.test',
      preferredDesk: 'both',
    }),
  });
  assert.equal(demoRes.status, 201);
  assert.equal(fs.existsSync(dataFile), true);
  const persisted = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.equal(persisted.publicDemoRequests.length, 1);

  console.log(
    JSON.stringify({
      ok: true,
      port,
      environment: health.environment,
      cspActive: true,
      spaRoutesVerified: ['/workspace', '/privacy', '/terms', '/security', '/pricing'],
      persistedDemoRequests: persisted.publicDemoRequests.length,
    }),
  );
} catch (err) {
  console.error('Production smoke failed. Server logs:\n', serverLogs);
  throw err;
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
