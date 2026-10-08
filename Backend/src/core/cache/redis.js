import { Redis } from 'ioredis';

/**
 * Redis client factory. Only called when REDIS_ENABLED=true. The client never throws
 * unhandled errors (it logs them) and does not queue commands indefinitely when offline,
 * so a Redis outage surfaces as fast, catchable failures that the cache / rate-limit
 * layers convert into "miss" / "fallback".
 */
export function createRedisClient(config, logger) {
  const client = new Redis(config.redis.url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  let lastLog = 0;
  client.on('error', (err) => {
    const now = Date.now();
    if (now - lastLog > 30_000) {
      lastLog = now;
      logger.warn({ err: { message: err.message } }, 'redis error');
    }
  });
  return client;
}
