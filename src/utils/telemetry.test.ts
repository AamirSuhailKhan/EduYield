import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { attachTelemetryMiddleware, TelemetryTracker } from './telemetry.ts';
import { validateSentryDsn } from './serverSecurity.ts';

test('TelemetryTracker redacts PII before capturing errors and computes route latencies + W3C trace headers', async () => {
  assert.equal(validateSentryDsn('https://abc123@o100.ingest.sentry.io/42'), 'https://abc123@o100.ingest.sentry.io/42');
  assert.equal(validateSentryDsn('http://insecure@example.com/1'), null);
  assert.equal(validateSentryDsn('YOUR_DSN'), null);

  const tracker = new TelemetryTracker();
  const report = await tracker.captureSafeError({
    context: 'unit_test_err',
    error: new Error('Failed sending to parent@school.in for +91 9876543210 using Bearer secret_tok_999'),
    path: '/api/tenants/inst_123/leads/lead_9',
  });

  assert.doesNotMatch(report.message, /parent@school\.in/);
  assert.doesNotMatch(report.message, /9876543210/);
  assert.doesNotMatch(report.message, /secret_tok_999/);
  assert.match(report.message, /\[REDACTED_EMAIL\]/);
  assert.match(report.message, /\[REDACTED_PHONE\]/);
  assert.match(report.message, /Bearer \[REDACTED\]/);
  assert.equal(report.path, '/api/tenants/:instituteId/leads/:leadId');
  assert.equal(report.sentToSentry, false);

  const app = express();
  app.use(attachTelemetryMiddleware(tracker));
  app.get('/api/ping', (_req, res) => {
    res.json({ ok: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/ping`, {
      headers: {
        'X-Request-Id': 'req-trace-check-01',
        traceparent: '00-0123456789abcdef0123456789abcdef-1111222233334444-01',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-request-id'), 'req-trace-check-01');
    assert.match(res.headers.get('traceparent') || '', /^00-0123456789abcdef0123456789abcdef-[a-f0-9]{16}-01$/);
    // Allow finish listener flush
    await new Promise((r) => setTimeout(r, 10));
    const snap = tracker.getSnapshot();
    assert.equal(snap.totalRequests, 1);
    assert.equal(snap.routes[0].route, 'GET /api/ping');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
