import pino from 'pino';
import { getContext } from '../http/context.js';

/**
 * Structured JSON logging. Rules:
 *  - never log request bodies, query strings, Authorization/Cookie headers or secrets;
 *  - every line carries requestId when emitted inside a request;
 *  - the redact list is a safety net, not a licence to pass sensitive objects to the logger.
 */
export const REDACT_PATHS = [
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'authorization',
  'cookie',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.authorization',
  '*.cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
];

export function createLogger(config, destination) {
  const options = {
    level: config.log.level,
    base: { service: config.service.name, version: config.service.version, env: config.env },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    formatters: { level: (label) => ({ level: label }) },
    mixin() {
      const ctx = getContext();
      return ctx?.requestId ? { requestId: ctx.requestId } : {};
    },
    serializers: { err: pino.stdSerializers.err },
  };
  if (config.log.pretty) {
    options.transport = { target: 'pino-pretty', options: { colorize: true } };
  }
  return destination ? pino(options, destination) : pino(options);
}
