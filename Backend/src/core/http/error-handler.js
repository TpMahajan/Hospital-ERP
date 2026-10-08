import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { AppError } from '../errors/app-error.js';
import { getRequestId } from './context.js';

/** Convert a thrown value into the standard error envelope. Pure — easy to unit test. */
export function normalizeError(err) {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    return new AppError('VALIDATION_ERROR', { details: zodDetails(err) });
  }

  // body-parser / http-errors (invalid JSON, payload too large, bad charset …)
  if (err?.type === 'entity.parse.failed') {
    return new AppError('BAD_REQUEST', { message: 'Request body is not valid JSON' });
  }
  if (err?.type === 'entity.too.large') return new AppError('PAYLOAD_TOO_LARGE');
  if (err?.type === 'encoding.unsupported' || err?.type === 'charset.unsupported') {
    return new AppError('UNSUPPORTED_MEDIA_TYPE');
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      path: e.path,
      message: e.message,
      code: 'invalid',
    }));
    return new AppError('VALIDATION_ERROR', { details });
  }
  if (err instanceof mongoose.Error.CastError) {
    return new AppError('VALIDATION_ERROR', {
      details: [{ path: err.path, message: `Invalid value for ${err.path}`, code: 'invalid_type' }],
    });
  }
  // MongoServerError duplicate key
  if (err?.code === 11000) {
    return new AppError('CONFLICT', {
      message: 'A record with the same unique value already exists',
    });
  }
  return null;
}

export function zodDetails(zodError) {
  return zodError.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

export function errorHandler(logger) {
  // Express identifies error middleware by arity — keep all four parameters.
  return (err, req, res, _next) => {
    const known = normalizeError(err);
    const requestId = req.id ?? getRequestId();

    if (res.headersSent) {
      logger.error({ err }, 'error after headers sent');
      return res.end();
    }

    if (!known) {
      // Unexpected: log everything server-side, expose nothing.
      logger.error({ err, http: { method: req.method, path: req.path } }, 'unhandled error');
      return res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Internal server error', details: [] },
        requestId,
      });
    }

    if (known.headers) {
      for (const [k, v] of Object.entries(known.headers)) res.setHeader(k, v);
    }
    res.status(known.status).json({
      success: false,
      error: { code: known.code, message: known.message, details: known.details ?? [] },
      requestId,
    });
  };
}
