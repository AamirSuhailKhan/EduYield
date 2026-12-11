import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const args = { url: '', skipWrite: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--skip-write') {
      args.skipWrite = true;
    } else if (token === '--url' && argv[i + 1]) {
      args.url = argv[i + 1].replace(/\/+$/, '');
      i += 1;
    } else if (token.startsWith('--url=')) {
      args.url = token.slice('--url='.length).replace(/\/+$/, '');
    }
  }
  return args;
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
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(`Local production server exited prematurely (code ${child.exitCode}).`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) return res;
    } catch {
      // Wait for boot or cold wake
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let baseUrl = opts.url;
  let child = null;
  let tmpDir = '';

  try {
    if (!baseUrl) {
      const distIndex = path.resolve('dist/index.html');
      if (!fs.existsSync(distIndex)) {
        throw new Error('dist/index.html missing. Run `npm run build` first or pass --url https://...');
      }
      const port = await getFreePort();
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduyield-pre-demo-'));
      const dataFile = path.join(tmpDir, 'pre-demo.json');
      const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
      baseUrl = `http://127.0.0.1:${port}`;
      child = spawn(process.execPath, [tsxCli, path.resolve('server.ts')], {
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
    }

    const checks = [];
    const record = (name, ok, detail) => {
      checks.push({ name, ok, detail });
      if (!ok) {
        throw new Error(`[FAIL] ${name}: ${detail}`);
      }
    };

    const healthRes = await waitForHealth(baseUrl, child);
    const health = await healthRes.json();
    record('health_ok', health.ok === true, `environment=${health.environment}, persistence=${health.persistenceMode}`);
    record(
      'security_headers',
      healthRes.headers.get('x-content-type-options') === 'nosniff' &&
        healthRes.headers.get('x-frame-options') === 'DENY' &&
        healthRes.headers.get('cross-origin-opener-policy') === 'same-origin-allow-popups' &&
        Boolean(healthRes.headers.get('content-security-policy')),
      'nosniff + DENY + allow-popups + CSP present',
    );

    const publicRoutes = [
      '/',
      '/welcome',
      '/demo',
      '/pricing',
      '/how-it-works',
      '/contact',
      '/about',
      '/privacy',
      '/terms',
      '/security',
    ];
    for (const routePath of publicRoutes) {
      const res = await fetch(`${baseUrl}${routePath}`, { signal: AbortSignal.timeout(8000) });
      const body = await res.text();
      record(`route_${routePath}`, res.status === 200 && body.includes('id="root"'), `HTTP ${res.status}`);
    }

    const notFoundRes = await fetch(`${baseUrl}/nonexistent-pre-demo-route`, { signal: AbortSignal.timeout(8000) });
    record('unknown_route_404', notFoundRes.status === 404, `HTTP ${notFoundRes.status}`);

    const robotsRes = await fetch(`${baseUrl}/robots.txt`, { signal: AbortSignal.timeout(8000) });
    const robotsTxt = await robotsRes.text();
    record(
      'robots_txt',
      robotsRes.status === 200 && robotsTxt.includes('Disallow: /api/') && robotsTxt.includes('Disallow: /workspace'),
      `HTTP ${robotsRes.status}`,
    );

    const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`, { signal: AbortSignal.timeout(8000) });
    const sitemapXml = await sitemapRes.text();
    record(
      'sitemap_xml',
      sitemapRes.status === 200 && sitemapXml.includes('<urlset') && sitemapXml.includes('/pricing'),
      `HTTP ${sitemapRes.status}`,
    );

    const unauthRes = await fetch(`${baseUrl}/api/tenants`, { signal: AbortSignal.timeout(8000) });
    record('auth_fail_closed', unauthRes.status === 401, `GET /api/tenants -> HTTP ${unauthRes.status}`);

    if (!opts.skipWrite) {
      const demoRes = await fetch(`${baseUrl}/api/public/demo-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactName: 'Pre Demo Smoke Check',
          roleTitle: 'Founder',
          institutionName: 'EduYield Smoke Academy',
          city: 'Pune',
          segment: 'School',
          contactChannel: 'smoke@example.edu.in',
          monthlyEnquiries: '100-200',
          preferredDesk: 'both',
        }),
        signal: AbortSignal.timeout(8000),
      });
      const demoBody = await demoRes.json().catch(() => ({}));
      const acceptedOrCaptchaGated = demoRes.status === 201 || (demoRes.status === 400 && String(demoBody.error || '').includes('verification'));
      record(
        'public_demo_request',
        acceptedOrCaptchaGated,
        `HTTP ${demoRes.status}${demoBody.requestId ? ` (ref=${demoBody.requestId})` : ''}`,
      );
    }

    console.log(JSON.stringify({ ok: true, target: baseUrl, totalChecks: checks.length, checks }, null, 2));
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
