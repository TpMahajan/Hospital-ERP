import helmet from 'helmet';
import cors from 'cors';
import { AppError } from '../errors/app-error.js';

/**
 * Security headers. This is a JSON API: nothing it returns should be rendered, framed or
 * sniffed, so CSP is locked to `default-src 'none'`. The SPA's own CSP is set by the web
 * server (infrastructure/docker/nginx.conf.template).
 */
export function securityHeaders(config) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: config.isHardened ? { maxAge: 31536000, includeSubDomains: true } : false,
    xPoweredBy: false,
  });
}

/**
 * CORS allow-list. Credentials are enabled (refresh cookie), so wildcard origins are never
 * allowed. Requests with no Origin (mobile app, curl, server-to-server) are not CORS requests
 * and pass through; browsers always send Origin on cross-origin requests.
 */
export function corsMiddleware(config) {
  const allowed = new Set(config.cors.allowedOrigins);
  return cors({
    origin(origin, cb) {
      if (!origin || allowed.has(origin)) return cb(null, true);
      // Not an error: the browser simply gets no CORS headers and blocks the response.
      return cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id', 'X-Client-Type'],
    exposedHeaders: [
      'X-Request-Id',
      'Retry-After',
      'RateLimit-Limit',
      'RateLimit-Remaining',
      'RateLimit-Reset',
    ],
    maxAge: 600,
  });
}

/**
 * Defence-in-depth for cookie-authenticated endpoints (refresh). SameSite=Strict is the primary
 * CSRF control; this additionally requires a browser `Origin` that is on the allow-list.
 */
export function requireTrustedOrigin(config) {
  const allowed = new Set(config.cors.allowedOrigins);
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (!origin || !allowed.has(origin)) {
      return next(new AppError('ORIGIN_NOT_ALLOWED'));
    }
    next();
  };
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}
