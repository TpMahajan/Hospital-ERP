import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';

let app;
before(async () => {
  app = await startTestApp({
    RATE_LIMIT_AUTH_MAX: '3',
    RATE_LIMIT_MAX: '12',
    RATE_LIMIT_WINDOW_SECONDS: '60',
  });
});
after(() => app.stop());

test('login attempts are throttled with 429, Retry-After and RateLimit headers', async () => {
  const c = app.client();
  const bad = { email: 'x@y.example', password: 'wrong-password-123' };
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await c.post('/api/v1/auth/login', bad));
  assert.deepEqual(
    results.map((r) => r.status),
    [401, 401, 401, 429, 429],
  );
  const limited = results[3];
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  assert.equal(limited.headers.get('ratelimit-limit'), '3');
  assert.equal(limited.headers.get('ratelimit-remaining'), '0');
});

test('the global API limiter protects every /api route, but not health probes', async () => {
  const c = app.client();
  // Auth bucket is already spent above; hit a cheap endpoint past the global limit (12).
  const statuses = [];
  for (let i = 0; i < 16; i++) statuses.push((await c.get('/api/v1')).status);
  assert.ok(statuses.includes(429), `expected a 429 in ${statuses}`);
  for (let i = 0; i < 20; i++) assert.equal((await c.get('/health')).status, 200);
  assert.equal((await c.get('/ready')).status, 200);
});
