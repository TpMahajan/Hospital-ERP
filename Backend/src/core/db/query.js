import mongoose from 'mongoose';

/**
 * The app runs mongoose with `sanitizeFilter: true`: any `{ field: { $op: … } }` in a filter is
 * rewritten to `{ field: { $eq: { $op: … } } }` so request input can never inject operators.
 * Operators WE construct in server code must be marked trusted. Use these helpers (never put
 * request-derived objects through them — values only).
 */
export const inList = (values) => mongoose.trusted({ $in: values });
export const notIn = (values) => mongoose.trusted({ $nin: values });
export const gt = (value) => mongoose.trusted({ $gt: value });
export const gte = (value) => mongoose.trusted({ $gte: value });
export const lt = (value) => mongoose.trusted({ $lt: value });
export const lte = (value) => mongoose.trusted({ $lte: value });
export const exists = (flag = true) => mongoose.trusted({ $exists: flag });
export const ne = (value) => mongoose.trusted({ $ne: value });
/** `{ field: size(0) }` — an array of exactly n elements. */
export const size = (n) => mongoose.trusted({ $size: n });
export const elemMatch = (match) => mongoose.trusted({ $elemMatch: match });

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Case-insensitive "contains" match with the user's text escaped. */
export const containsText = (text) =>
  mongoose.trusted({ $regex: escapeRegex(text), $options: 'i' });

/** Case-insensitive "starts with" match with the user's text escaped (index-friendly prefix). */
export const startsWithText = (text) =>
  mongoose.trusted({ $regex: `^${escapeRegex(text)}`, $options: 'i' });

/** Inclusive range on a date/number field; either bound may be omitted. */
export function between(from, to) {
  const range = {};
  if (from !== undefined) range.$gte = from;
  if (to !== undefined) range.$lte = to;
  return mongoose.trusted(range);
}

/** Anchored, case-sensitive prefix match for pre-lowercased tokens (see searchable.js). */
export const startsWithToken = (token) => mongoose.trusted({ $regex: `^${escapeRegex(token)}` });
