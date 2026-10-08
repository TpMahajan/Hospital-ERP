import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';

// Runs only when a real Redis is provided (CI service container / `docker compose --profile redis`):
//   TEST_REDIS_URL=redis://localhost:6379 npm run test:integration -w Backend
const REDIS_URL = process.env.TEST_REDIS_URL;
const skip = REDIS_URL ? false : 'TEST_REDIS_URL not set';

let app;
before(async () => {
  if (skip) return;
  app = await startTestApp({
    REDIS_ENABLED: 'true',
    REDIS_URL,
    CACHE_ENABLED: 'true',
    CACHE_NAMESPACES: 'probe',
    RATE_LIMIT_AUTH_MAX: '2',
  });
});
after(() => app?.stop());

test('/ready reports Redis up', { skip }, async () => {
  const res = await app.client().get('/ready');
  assert.deepEqual(res.body.data, { status: 'ready', checks: { mongodb: 'up', redis: 'up' } });
});

test('cache hits come from Redis and respect namespace policy', { skip }, async () => {
  const { cache } = app.container;
  cache.define('probe', { classification: 'internal', ttlSeconds: 5 });
  let loads = 0;
  const key = `k-${Date.now()}`;
  assert.equal(await cache.wrap('probe', key, async () => ++loads), 1);
  assert.equal(await cache.wrap('probe', key, async () => ++loads), 1);
  assert.equal(cache.stats.hits, 1);
  await cache.invalidate('probe', key);
  assert.equal(await cache.wrap('probe', key, async () => ++loads), 2);
});

test('rate-limit counters live in Redis (shared across instances)', { skip }, async () => {
  const c = app.client();
  const body = { email: `nobody-${Date.now()}@x.example`, password: 'wrong-password-123' };
  assert.equal((await c.post('/api/v1/auth/login', body)).status, 401);
  assert.equal((await c.post('/api/v1/auth/login', body)).status, 401);
  assert.equal((await c.post('/api/v1/auth/login', body)).status, 429);
  const keys = await app.container.redis.keys('hms:rl:auth:*');
  assert.ok(keys.length >= 1);
});
