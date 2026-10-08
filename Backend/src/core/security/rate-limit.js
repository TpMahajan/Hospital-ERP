import { rateLimited } from '../errors/app-error.js';

/**
 * Rate-limit abstraction.
 *
 *   RateLimitStore.hit(key, windowMs) -> { count, resetMs }
 *
 * Stores: MemoryRateLimitStore (default; per-process) and RedisRateLimitStore (shared across
 * instances when Redis is enabled). If Redis fails at runtime the limiter falls back to the
 * in-memory store for that request — limiting degrades to per-instance, it never turns into
 * an outage and never silently becomes "unlimited".
 */

export class MemoryRateLimitStore {
  constructor() {
    this.hits = new Map();
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  async hit(key, windowMs) {
    const now = Date.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    return { count: entry.count, resetMs: entry.resetAt - now };
  }

  sweep() {
    const now = Date.now();
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }

  async close() {
    clearInterval(this.sweeper);
    this.hits.clear();
  }
}

// Atomic fixed-window counter: INCR, set expiry on first hit, return remaining TTL.
const REDIS_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return { c, ttl }
`;

export class RedisRateLimitStore {
  constructor(redis, { prefix = 'hms:rl:' } = {}) {
    this.redis = redis;
    this.prefix = prefix;
  }

  async hit(key, windowMs) {
    const [count, ttl] = await this.redis.eval(REDIS_SCRIPT, 1, this.prefix + key, windowMs);
    return { count, resetMs: ttl > 0 ? ttl : windowMs };
  }

  async close() {}
}

/** Wraps a primary store with a memory fallback. */
export class ResilientRateLimitStore {
  constructor(primary, fallback, logger) {
    this.primary = primary;
    this.fallback = fallback;
    this.logger = logger;
    this.lastWarn = 0;
  }

  async hit(key, windowMs) {
    try {
      return await this.primary.hit(key, windowMs);
    } catch (err) {
      const now = Date.now();
      if (now - this.lastWarn > 30_000) {
        this.lastWarn = now;
        this.logger.warn({ err }, 'rate-limit store unavailable; using in-memory fallback');
      }
      return this.fallback.hit(key, windowMs);
    }
  }

  async close() {
    await this.primary.close?.();
    await this.fallback.close?.();
  }
}

/**
 * Express middleware factory.
 * @param {object} opts
 * @param {object} opts.store       RateLimitStore
 * @param {string} opts.name        bucket name (separate counters per limiter)
 * @param {number} opts.max         allowed hits per window
 * @param {number} opts.windowSeconds
 * @param {(req)=>string} [opts.keyFn] defaults to client IP
 * @param {boolean} [opts.enabled]
 */
export function rateLimit({ store, name, max, windowSeconds, keyFn, enabled = true }) {
  if (!enabled) return (_req, _res, next) => next();
  const windowMs = windowSeconds * 1000;
  return async (req, res, next) => {
    try {
      const key = `${name}:${keyFn ? keyFn(req) : req.ip}`;
      const { count, resetMs } = await store.hit(key, windowMs);
      const resetSeconds = Math.max(1, Math.ceil(resetMs / 1000));
      res.setHeader('RateLimit-Limit', String(max));
      res.setHeader('RateLimit-Remaining', String(Math.max(0, max - count)));
      res.setHeader('RateLimit-Reset', String(resetSeconds));
      if (count > max) return next(rateLimited(resetSeconds));
      next();
    } catch (err) {
      next(err);
    }
  };
}
