import mongoose from 'mongoose';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/**
 * counters — one atomic sequence per (organization, key). The only way to allocate a number that must be unique
 * and ordered (patient MRNs now; invoice and receipt numbers later). Allocation is a single
 * `findOneAndUpdate({$inc})`, which MongoDB serialises per document, so concurrent registrations can never get
 * the same number. Gaps are possible (a number is consumed even if the surrounding write later fails) and
 * acceptable: the contract is uniqueness and monotonic order, not gaplessness.
 */
const counterSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true },
  key: { type: String, required: true, match: /^[a-z][a-z0-9_.-]{1,60}$/ },
  seq: { type: Number, required: true, default: 0, min: 0 },
});
counterSchema.index({ organizationId: 1, key: 1 }, { unique: true });

export const Counter = mongoose.model('Counter', counterSchema, 'counters');

/** Next value of the sequence. Pass `session` to allocate inside a transaction. */
export async function nextSequence(organizationId, key, { session } = {}) {
  const doc = await Counter.findOneAndUpdate(
    { organizationId, key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session },
  );
  return doc.seq;
}

/** `PREFIX-000123` from a per-organization sequence (appointments, encounters, prescriptions, orders). */
export async function nextNumber(organizationId, key, prefix, { session, digits = 6 } = {}) {
  const seq = await nextSequence(organizationId, key, { session });
  return `${prefix}-${String(seq).padStart(digits, '0')}`;
}

/**
 * Serialise concurrent transactions on one logical resource (a provider's day, a queue, a provider's chair).
 * Incrementing a counter row inside a transaction makes every other transaction that touches the same row hit a write
 * conflict; MongoDB aborts the loser and `withTransaction` re-runs it — so the loser re-reads state the winner committed.
 * Interval overlap and "at most one active X" cannot be expressed as a unique index, so they rely on this lock; the
 * partial unique indexes on the collections remain as the backstop.
 */
export async function acquireLock(organizationId, key, { session } = {}) {
  await nextSequence(organizationId, `lock.${key}`, { session });
}
