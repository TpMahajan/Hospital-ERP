import { ERROR_CODES } from '@hospital-erp/shared';

/**
 * Operational error with a stable machine-readable `code` (see ERROR_CODES in shared).
 * Anything that is NOT an AppError is treated as a bug and reported as INTERNAL_ERROR.
 */
export class AppError extends Error {
  constructor(code, { message, details, headers, cause } = {}) {
    const def = ERROR_CODES[code];
    if (!def) throw new Error(`Unknown error code: ${code}`);
    super(message ?? def.message, { cause });
    this.name = 'AppError';
    this.code = code;
    this.status = def.status;
    this.details = details;
    this.headers = headers;
  }
}

export const badRequest = (message, opts) => new AppError('BAD_REQUEST', { message, ...opts });
export const validationError = (details, message) =>
  new AppError('VALIDATION_ERROR', { details, message });
export const unauthenticated = (message) => new AppError('UNAUTHENTICATED', { message });
export const forbidden = (message, opts) => new AppError('FORBIDDEN', { message, ...opts });
export const notFound = (message) => new AppError('NOT_FOUND', { message });
export const conflict = (message, opts) => new AppError('CONFLICT', { message, ...opts });
export const rateLimited = (retryAfterSeconds) =>
  new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(retryAfterSeconds) } });
export const serviceUnavailable = (message) => new AppError('SERVICE_UNAVAILABLE', { message });
