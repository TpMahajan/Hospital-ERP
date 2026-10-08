import { Router } from 'express';
import { ok } from '../../core/http/response.js';
import { AppError } from '../../core/errors/app-error.js';

/**
 * /health  — liveness: the process is up and the event loop answers. Never touches dependencies,
 *            so a database outage does not make the orchestrator restart healthy API pods.
 * /ready   — readiness: safe to receive traffic. Requires MongoDB. Redis is OPTIONAL: if it is
 *            enabled but down the API reports "degraded" and stays ready (business continuity).
 *            Flips to 503 as soon as shutdown begins so load balancers drain the instance.
 * Responses expose pass/fail per dependency only — no hostnames, versions or error text.
 */
export function createHealthRouter({ config, db, cache, state }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    ok(res, {
      status: 'ok',
      service: config.service.name,
      version: config.service.version,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  router.get('/ready', async (_req, res) => {
    if (state.shuttingDown) {
      throw new AppError('SERVICE_UNAVAILABLE', { message: 'Shutting down' });
    }
    const mongo = await db.ping();
    const checks = { mongodb: mongo.ok ? 'up' : 'down' };
    let degraded = false;
    if (config.redis.enabled) {
      const redis = await cache.health();
      checks.redis = redis.ok ? 'up' : 'down';
      degraded = !redis.ok;
    } else {
      checks.redis = 'disabled';
    }
    if (!mongo.ok) {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'Not ready',
        details: Object.entries(checks).map(([name, status]) => ({
          path: name,
          message: status,
          code: 'check',
        })),
      });
    }
    ok(res, { status: degraded ? 'degraded' : 'ready', checks });
  });

  return router;
}
