import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CacheService,
  DisabledCacheProvider,
  RedisCacheProvider,
  CLASSIFICATION,
} from '../../src/core/cache/cache.js';
import {
  MemoryRateLimitStore,
  RedisRateLimitStore,
  ResilientRateLimitStore,
  rateLimit,
} from '../../src/core/security/rate-limit.js';

const silent = { warn() {}, error() {}, info() {}, debug() {} };

class FakeRedis {
  constructor() {
    this.data = new Map();
    this.fail = false;
  }
  #guard() {
    if (this.fail) throw new Error('ECONNREFUSED');
  }
  async get(k) {
    this.#guard();
    return this.data.get(k) ?? null;
  }
  async set(k, v) {
    this.#guard();
    this.data.set(k, v);
  }
  async del(k) {
    this.#guard();
    this.data.delete(k);
  }
  async ping() {
    this.#guard();
    return 'PONG';
  }
  async eval(_script, _n, key, windowMs) {
    this.#guard();
    const cur = this.data.get(key) ?? { c: 0 };
    cur.c += 1;
    this.data.set(key, cur);
    return [cur.c, windowMs];
  }
}

const makeCache = ({ provider, enabled = true, enabledNamespaces = ['settings'] } = {}) =>
  new CacheService({ provider, enabled, enabledNamespaces, defaultTtlSeconds: 30, logger: silent });

describe('cache — Redis disabled behaves identically from the caller’s view', () => {
  test('wrap() always calls the loader and returns its value', async () => {
    const cache = makeCache({ provider: new DisabledCacheProvider(), enabled: false });
    cache.define('settings', { classification: CLASSIFICATION.INTERNAL });
    let calls = 0;
    const load = async () => ++calls;
    assert.equal(await cache.wrap('settings', 'k', load), 1);
    assert.equal(await cache.wrap('settings', 'k', load), 2, 'no caching when disabled');
    assert.deepEqual(await cache.health(), {
      provider: 'disabled',
      enabled: false,
      ok: true,
      detail: 'disabled',
    });
  });
});

describe('cache — enabled', () => {
  test('hit/miss with TTL and invalidation', async () => {
    const redis = new FakeRedis();
    const cache = makeCache({ provider: new RedisCacheProvider(redis) });
    cache.define('settings', { classification: CLASSIFICATION.INTERNAL });
    let calls = 0;
    const load = async () => ({ n: ++calls });
    assert.deepEqual(await cache.wrap('settings', 'k', load), { n: 1 });
    assert.deepEqual(await cache.wrap('settings', 'k', load), { n: 1 });
    assert.equal(cache.stats.hits, 1);
    await cache.invalidate('settings', 'k');
    assert.deepEqual(await cache.wrap('settings', 'k', load), { n: 2 });
    assert.ok([...redis.data.keys()][0].startsWith('hms:cache:settings:'));
  });

  test('a namespace that is declared but not listed in config is bypassed', async () => {
    const cache = makeCache({
      provider: new RedisCacheProvider(new FakeRedis()),
      enabledNamespaces: [],
    });
    cache.define('settings', { classification: CLASSIFICATION.INTERNAL });
    let calls = 0;
    await cache.wrap('settings', 'k', async () => ++calls);
    await cache.wrap('settings', 'k', async () => ++calls);
    assert.equal(calls, 2);
  });

  test('restricted (clinical/financial/auth) data can never be cached', () => {
    const cache = makeCache({ provider: new DisabledCacheProvider() });
    assert.throws(
      () => cache.define('patients', { classification: CLASSIFICATION.RESTRICTED }),
      /restricted/,
    );
    assert.throws(() => cache.define('xx', {}), /classification/);
    assert.throws(() => cache.define('Bad Name', { classification: CLASSIFICATION.PUBLIC }));
  });

  test('undeclared namespaces are a programming error', async () => {
    const cache = makeCache({ provider: new DisabledCacheProvider() });
    await assert.rejects(() => cache.wrap('nope', 'k', async () => 1), /Undeclared/);
  });

  test('Redis failures degrade to a miss — the request still succeeds', async () => {
    const redis = new FakeRedis();
    const cache = makeCache({ provider: new RedisCacheProvider(redis) });
    cache.define('settings', { classification: CLASSIFICATION.INTERNAL });
    redis.fail = true;
    assert.equal(await cache.wrap('settings', 'k', async () => 'fresh'), 'fresh');
    assert.equal(cache.stats.errors >= 1, true);
    await assert.doesNotReject(() => cache.invalidate('settings', 'k'));
    const h = await cache.health();
    assert.equal(h.ok, false);
  });

  test('undefined results are not cached', async () => {
    const redis = new FakeRedis();
    const cache = makeCache({ provider: new RedisCacheProvider(redis) });
    cache.define('settings', { classification: CLASSIFICATION.INTERNAL });
    await cache.wrap('settings', 'k', async () => undefined);
    assert.equal(redis.data.size, 0);
  });
});

describe('rate limiting', () => {
  const run = async (mw, req = { ip: '1.1.1.1' }) => {
    const headers = {};
    const res = { setHeader: (k, v) => (headers[k] = v) };
    let err;
    await mw(req, res, (e) => (err = e));
    return { err, headers };
  };

  test('allows up to max then answers RATE_LIMITED with Retry-After', async () => {
    const store = new MemoryRateLimitStore();
    const mw = rateLimit({ store, name: 't', max: 3, windowSeconds: 60 });
    for (let i = 0; i < 3; i++) assert.equal((await run(mw)).err, undefined);
    const { err, headers } = await run(mw);
    assert.equal(err.code, 'RATE_LIMITED');
    assert.equal(err.status, 429);
    assert.ok(Number(err.headers['Retry-After']) >= 1);
    assert.equal(headers['RateLimit-Remaining'], '0');
    await store.close();
  });

  test('counters are per key and per bucket', async () => {
    const store = new MemoryRateLimitStore();
    const a = rateLimit({ store, name: 'a', max: 1, windowSeconds: 60 });
    const b = rateLimit({ store, name: 'b', max: 1, windowSeconds: 60 });
    assert.equal((await run(a, { ip: '1.1.1.1' })).err, undefined);
    assert.equal((await run(a, { ip: '2.2.2.2' })).err, undefined, 'other client unaffected');
    assert.equal((await run(b, { ip: '1.1.1.1' })).err, undefined, 'other bucket unaffected');
    assert.ok((await run(a, { ip: '1.1.1.1' })).err);
    await store.close();
  });

  test('the window resets', async () => {
    const store = new MemoryRateLimitStore();
    const mw = rateLimit({ store, name: 'w', max: 1, windowSeconds: 0.05 });
    await run(mw);
    assert.ok((await run(mw)).err);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal((await run(mw)).err, undefined);
    await store.close();
  });

  test('disabled limiter is a pass-through', async () => {
    const mw = rateLimit({ store: null, name: 'x', max: 1, windowSeconds: 1, enabled: false });
    for (let i = 0; i < 5; i++) assert.equal((await run(mw)).err, undefined);
  });

  test('Redis store counts atomically; if Redis dies the limiter falls back to memory (never open, never down)', async () => {
    const redis = new FakeRedis();
    const memory = new MemoryRateLimitStore();
    const store = new ResilientRateLimitStore(new RedisRateLimitStore(redis), memory, silent);
    const mw = rateLimit({ store, name: 'r', max: 2, windowSeconds: 60 });
    assert.equal((await run(mw)).err, undefined);
    redis.fail = true;
    assert.equal((await run(mw)).err, undefined, 'served by fallback');
    assert.equal((await run(mw)).err, undefined);
    assert.ok((await run(mw)).err, 'fallback still enforces the limit');
    await store.close();
  });
});
