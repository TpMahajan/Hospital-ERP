import { conflict } from '../../core/errors/app-error.js';

/**
 * Master-data building blocks (ADR-0018). Organizations, facilities and departments — and every later
 * reference-data resource (service catalog, medicine catalog, wards…) — follow the SAME conventions so a
 * new resource is configuration of these helpers, not new invention:
 *
 *   - an explicit allow-list of updatable fields (mass-assignment protection) and audited diffs of exactly those;
 *   - a two-state lifecycle `active ⇄ inactive` with recorded who/when/why, never silent deletes;
 *   - stable server-side pagination (tie-broken by _id) with bounded page size;
 *   - uniqueness enforced by an index, reported as a field-level 409.
 */

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** Plain copy of selected top-level fields (ObjectIds/Dates become strings via JSON). */
export function snapshot(source, keys) {
  const plain = typeof source?.toObject === 'function' ? source.toObject() : source;
  const out = {};
  for (const k of keys) if (plain?.[k] !== undefined) out[k] = clone(plain[k]);
  return out;
}

/** `{before, after}` containing only the keys whose values differ, or `null` when nothing changed. */
export function diffSnapshots(before, after) {
  const changedBefore = {};
  const changedAfter = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      changedBefore[k] = before[k];
      changedAfter[k] = after[k];
    }
  }
  return Object.keys(changedAfter).length ? { before: changedBefore, after: changedAfter } : null;
}

/** Apply `patch` to `doc` using only `allowed` keys; returns the audit diff (null when unchanged). */
export function applyPatch(doc, patch, allowed) {
  const before = snapshot(doc, allowed);
  for (const key of allowed) {
    if (patch[key] !== undefined) doc.set(key, patch[key]);
  }
  return () => diffSnapshots(before, snapshot(doc, allowed));
}

/** Status lifecycle: active ⇄ inactive. A no-op transition is a conflict, not a silent success. */
export function transitionStatus(doc, to, { actorId, reason } = {}) {
  if (doc.status === to) {
    throw conflict(`Already ${to}`, {
      details: [{ path: 'status', message: `Already ${to}`, code: 'no_change' }],
    });
  }
  const from = doc.status;
  doc.status = to;
  doc.statusChangedAt = new Date();
  doc.statusChangedBy = actorId;
  doc.statusReason = reason;
  doc.updatedBy = actorId;
  return { from, to };
}

/** Offset pagination with a stable order. Returns lean documents. */
export async function paginate(Model, { filter, sort, page, limit, select }) {
  const order = sort.some(([f]) => f === '_id') ? sort : [...sort, ['_id', 1]];
  const [items, total] = await Promise.all([
    Model.find(filter, select)
      .sort(Object.fromEntries(order))
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Model.countDocuments(filter),
  ]);
  return { items, total };
}

/** Save, translating a unique-index violation into a field-level 409. */
export async function saveUnique(doc, { field, message }, options) {
  try {
    return await doc.save(options);
  } catch (err) {
    if (err?.code === 11000) {
      throw conflict(message, { details: [{ path: field, message, code: 'duplicate' }] });
    }
    throw err;
  }
}

/** AND several filters, dropping empty ones. */
export function allOf(...filters) {
  const parts = filters.filter((f) => f && Object.keys(f).length);
  if (parts.length === 0) return {};
  return parts.length === 1 ? parts[0] : { $and: parts };
}
