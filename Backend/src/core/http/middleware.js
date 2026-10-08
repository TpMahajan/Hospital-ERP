import { randomUUID } from 'node:crypto';
import { runWithContext } from './context.js';
import { AppError } from '../errors/app-error.js';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Assigns a request/correlation ID (accepting a well-formed inbound X-Request-Id so traces
 * can span web → API → worker), echoes it, and opens the AsyncLocalStorage context.
 */
export function requestContext() {
  return (req, res, next) => {
    const inbound = req.get('x-request-id');
    const requestId = inbound && SAFE_REQUEST_ID.test(inbound) ? inbound : randomUUID();
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);
    const clientType = req.get('x-client-type');
    runWithContext(
      {
        requestId,
        ip: req.ip,
        userAgent: (req.get('user-agent') ?? '').slice(0, 256),
        clientType: clientType === 'mobile' || clientType === 'web' ? clientType : undefined,
      },
      next,
    );
  };
}

/** One structured line per request. Path only — never the query string or body. */
export function accessLog(logger) {
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[level](
        {
          http: {
            method: req.method,
            // originalUrl is stable whether or not a route matched; the query string is dropped.
            path: req.originalUrl.split('?')[0],
            status: res.statusCode,
            durationMs: Math.round(durationMs * 10) / 10,
          },
          userId: req.auth?.userId,
          ip: req.ip,
        },
        'request completed',
      );
    });
    next();
  };
}

/** API responses can contain personal/clinical data — never let a shared cache keep them. */
export function noStore() {
  return (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  };
}

/** Reject `$operator` and dotted keys anywhere in a parsed body — Mongo operator injection guard. */
export function rejectOperatorKeys() {
  const bad = (key) => key.startsWith('$') || key.includes('.');
  const scan = (value, depth = 0) => {
    if (depth > 12) return true; // pathological nesting
    if (Array.isArray(value)) return value.some((v) => scan(v, depth + 1));
    if (value && typeof value === 'object') {
      return Object.entries(value).some(([k, v]) => bad(k) || scan(v, depth + 1));
    }
    return false;
  };
  return (req, _res, next) => {
    if (scan(req.body) || scan(req.query)) {
      return next(new AppError('BAD_REQUEST', { message: 'Request contains disallowed keys' }));
    }
    next();
  };
}

export function notFoundHandler() {
  return (req, _res, next) =>
    next(new AppError('NOT_FOUND', { message: `Route not found: ${req.method} ${req.path}` }));
}

/** Content-Type guard for JSON endpoints that carry a body. */
export function requireJson({ exempt } = {}) {
  return (req, _res, next) => {
    if (exempt?.(req)) return next();
    const hasBody = req.get('content-length') && req.get('content-length') !== '0';
    if (hasBody && !req.is('application/json')) {
      return next(
        new AppError('UNSUPPORTED_MEDIA_TYPE', {
          message: 'Content-Type must be application/json',
        }),
      );
    }
    next();
  };
}
