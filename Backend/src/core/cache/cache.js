/**
 * Optional cache layer.
 *
 *   CacheProvider
 *     ├── DisabledCacheProvider   (default; every read is a miss, writes are no-ops)
 *     └── RedisCacheProvider
 *
 * Rules (Project Context §13, Tech Stack §10):
 *  - The product must behave identically with the cache off — correctness never depends on it.
 *  - Caching is opt-in per NAMESPACE. A namespace is declared in code with a data
 *    classification and is only active if listed in CACHE_NAMESPACES.
 *  - `restricted` data (clinical, financial, credentials, sessions, authorization decisions)
 *    can never be cached; declaring such a namespace throws.
 *  - Redis errors are swallowed and treated as misses; they never fail a request.
 */

export class DisabledCacheProvider {
  get name() {
    return 'disabled';
  }
  async get() {
    return undefined;
  }
  async set() {}
  async del() {}
  async ping() {
    return { ok: true, detail: 'disabled' };
  }
  async close() {}
}

export class RedisCacheProvider {
  constructor(redis, { prefix = 'hms:cache:' } = {}) {
    this.redis = redis;
    this.prefix = prefix;
  }
  get name() {
    return 'redis';
  }
  async get(key) {
    const raw = await this.redis.get(this.prefix + key);
    return raw === null ? undefined : JSON.parse(raw);
  }
  async set(key, value, ttlSeconds) {
    await this.redis.set(this.prefix + key, JSON.stringify(value), 'EX', ttlSeconds);
  }
  async del(key) {
    await this.redis.del(this.prefix + key);
  }
  async ping() {
    const pong = await this.redis.ping();
    return { ok: pong === 'PONG', detail: pong };
  }
  async close() {
    // Connection lifecycle is owned by the Redis client holder, not the provider.
  }
}

export const CLASSIFICATION = Object.freeze({
  PUBLIC: 'public',
  INTERNAL: 'internal',
  RESTRICTED: 'restricted',
});

export class CacheService {
  /**
   * @param {object} deps
   * @param {object} deps.provider        a CacheProvider
   * @param {boolean} deps.enabled        global switch (CACHE_ENABLED && REDIS_ENABLED)
   * @param {string[]} deps.enabledNamespaces
   * @param {number} deps.defaultTtlSeconds
   * @param {object} deps.logger
   */
  constructor({ provider, enabled, enabledNamespaces, defaultTtlSeconds, logger }) {
    this.provider = provider;
    this.enabled = enabled;
    this.enabledNamespaces = new Set(enabledNamespaces);
    this.defaultTtl = defaultTtlSeconds;
    this.logger = logger;
    this.namespaces = new Map();
    this.stats = { hits: 0, misses: 0, errors: 0, bypasses: 0 };
  }

  /** Declare a namespace. Must happen at module load, never from request input. */
  define(name, { classification, ttlSeconds } = {}) {
    if (!/^[a-z][a-z0-9_-]{1,40}$/.test(name)) throw new Error(`Invalid cache namespace "${name}"`);
    if (!Object.values(CLASSIFICATION).includes(classification)) {
      throw new Error(`Cache namespace "${name}" needs a data classification`);
    }
    if (classification === CLASSIFICATION.RESTRICTED) {
      throw new Error(`Cache namespace "${name}": restricted data must not be cached`);
    }
    this.namespaces.set(name, { ttlSeconds });
    return name;
  }

  isActive(namespace) {
    return this.enabled && this.namespaces.has(namespace) && this.enabledNamespaces.has(namespace);
  }

  /** Read-through helper: cache disabled / miss / hit all return the loader's contract. */
  async wrap(namespace, key, loader, { ttlSeconds } = {}) {
    if (!this.namespaces.has(namespace))
      throw new Error(`Undeclared cache namespace "${namespace}"`);
    if (!this.isActive(namespace)) {
      this.stats.bypasses += 1;
      return loader();
    }
    const fullKey = `${namespace}:${key}`;
    try {
      const cached = await this.provider.get(fullKey);
      if (cached !== undefined) {
        this.stats.hits += 1;
        return cached;
      }
    } catch (err) {
      this.#onError(err);
    }
    this.stats.misses += 1;
    const value = await loader();
    if (value !== undefined) {
      const ttl = ttlSeconds ?? this.namespaces.get(namespace).ttlSeconds ?? this.defaultTtl;
      try {
        await this.provider.set(fullKey, value, ttl);
      } catch (err) {
        this.#onError(err);
      }
    }
    return value;
  }

  async invalidate(namespace, key) {
    if (!this.isActive(namespace)) return;
    try {
      await this.provider.del(`${namespace}:${key}`);
    } catch (err) {
      this.#onError(err);
    }
  }

  async health() {
    try {
      return {
        provider: this.provider.name,
        enabled: this.enabled,
        ...(await this.provider.ping()),
      };
    } catch (err) {
      return {
        provider: this.provider.name,
        enabled: this.enabled,
        ok: false,
        detail: err.message,
      };
    }
  }

  #onError(err) {
    this.stats.errors += 1;
    this.logger.warn({ err }, 'cache error; treating as miss');
  }
}
