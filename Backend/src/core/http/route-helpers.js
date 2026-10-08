import { rateLimit } from '../security/rate-limit.js';

/**
 * Route plumbing shared by the Phase 3 routers: `auth(...perms)` = authenticate + route-level permission gate, and two
 * rate limiters tighter than the global one (clinical and queue data is sensitive and searchable; bulk harvesting and
 * hammering a write endpoint are the abuses these blunt).
 */
export function createRouteHelpers({ authMw, config, rateLimitStore }, name) {
  const limiter = (suffix, max) =>
    rateLimit({
      store: rateLimitStore,
      name: `${name}-${suffix}`,
      max,
      windowSeconds: config.rateLimit.windowSeconds,
      enabled: config.rateLimit.enabled,
    });
  return {
    auth: (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)],
    readLimit: limiter('read', Math.max(60, Math.floor(config.rateLimit.max / 2))),
    writeLimit: limiter('write', Math.max(30, Math.floor(config.rateLimit.max / 3))),
  };
}
