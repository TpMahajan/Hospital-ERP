import mongoose from 'mongoose';

/**
 * Conventions applied to every collection schema (docs/DATABASE_GUIDELINES.md):
 *  - `createdAt` / `updatedAt` timestamps (UTC Date);
 *  - JSON output exposes `id` (string) and hides `_id` / `__v`;
 *  - `strict: 'throw'` so a typo'd field fails loudly instead of being silently dropped;
 *  - soft-deletable collections add `deletedAt` via `softDelete: true`.
 */
export function createSchema(definition, { softDelete = false, ...options } = {}) {
  const schema = new mongoose.Schema(
    {
      ...definition,
      ...(softDelete ? { deletedAt: { type: Date, default: null } } : {}),
    },
    { timestamps: true, strict: 'throw', ...options },
  );
  schema.set('toJSON', {
    virtuals: false,
    versionKey: false,
    transform(_doc, ret) {
      ret.id = String(ret._id);
      delete ret._id;
      return ret;
    },
  });
  return schema;
}

export const ObjectId = mongoose.Schema.Types.ObjectId;
export const Mixed = mongoose.Schema.Types.Mixed;
