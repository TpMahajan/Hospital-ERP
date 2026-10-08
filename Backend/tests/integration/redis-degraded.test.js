import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, createUser } from '../helpers/harness.js';

// Redis is ENABLED but unreachable (nothing listens on port 1). The product must keep working.
let app;
before(async () => {
  app = await startTestApp({
    REDIS_ENABLED: 'true',
    REDIS_URL: 'redis://127.0.0.1:1',
    CACHE_ENABLED: 'true',
    RATE_LIMIT_AUTH_MAX: '3',
    RATE_LIMIT_WINDOW_SECONDS: '60',
  });
  await createUser(app.hasher, { email: 'u@redis.example', roleKey: 'super_admin' });
});
after(() => app.stop());

test('the API boots even though Redis is down', async () => {
  assert.ok(app.server.listening);
  assert.equal((await app.client().get('/health')).status, 200);
});

test('/ready stays 200 and reports Redis as down (degraded), MongoDB up', async () => {
  const res = await app.client().get('/ready');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'degraded');
  assert.deepEqual(res.body.data.checks, { mongodb: 'up', redis: 'down' });
});

test('authentication and authorization still work without Redis', async () => {
  const c = app.client();
  const login = await c.login('u@redis.example');
  assert.equal(login.status, 200);
  assert.equal((await c.get('/api/v1/roles')).status, 200);
});

test('rate limiting falls back to in-process counters instead of failing open or erroring', async () => {
  // Earlier tests in this file already used part of the per-IP login budget (3), so assert on
  // behaviour rather than an exact count: failures are 401 until the limit, then 429 — never 5xx.
  const c = app.client();
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push(
      (
        await c.post('/api/v1/auth/login', {
          email: 'nobody@redis.example',
          password: 'wrong-password-123',
        })
      ).status,
    );
  }
  const firstLimited = statuses.indexOf(429);
  assert.ok(
    firstLimited > 0 && firstLimited <= 3,
    `limit should engage within the budget: ${statuses}`,
  );
  assert.ok(
    statuses.slice(0, firstLimited).every((s) => s === 401),
    `no errors before the limit: ${statuses}`,
  );
  assert.ok(
    statuses.slice(firstLimited).every((s) => s === 429),
    `limit keeps holding: ${statuses}`,
  );
});

test('cache layer degrades to a miss on a dead Redis', async () => {
  const { cache } = app.container;
  cache.define('probe', { classification: 'internal' });
  cache.enabledNamespaces.add('probe');
  let loads = 0;
  assert.equal(await cache.wrap('probe', 'k', async () => ++loads), 1);
  assert.equal(await cache.wrap('probe', 'k', async () => ++loads), 2);
});
