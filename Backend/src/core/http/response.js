import { getRequestId } from './context.js';

/**
 * Standard success envelope:
 *   { success: true, data, meta?, requestId }
 * See docs/API_CONVENTIONS.md.
 */
export function ok(res, data, meta) {
  return res.status(200).json(envelope(res, data, meta));
}

export function created(res, data, meta) {
  return res.status(201).json(envelope(res, data, meta));
}

export function noContent(res) {
  return res.status(204).end();
}

function envelope(res, data, meta) {
  const body = { success: true, data };
  if (meta) body.meta = meta;
  body.requestId = res.req?.id ?? getRequestId();
  return body;
}
