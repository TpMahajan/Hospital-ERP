import mongoose from 'mongoose';
import { AUDIT_EVENT_NAMES, AUDIT_OUTCOMES } from '@hospital-erp/shared';
import { createSchema, ObjectId, Mixed } from '../../core/db/base-schema.js';

/**
 * audit_logs — append-only. Answers who / what / when / where / before-after / why
 * (Project Context §16).
 *
 * Append-only is enforced here at the application layer (update/delete operations throw).
 * Production MUST additionally restrict the API's MongoDB user to insert+find on this
 * collection (see docs/SECURITY.md) — application checks alone are not tamper-proofing.
 *
 * `metadata`, `changes.before/after` are passed through redaction before storage
 * (see AuditService). Never write secrets, tokens or raw clinical payloads here.
 */
const auditSchema = createSchema(
  {
    event: { type: String, required: true, enum: AUDIT_EVENT_NAMES },
    category: { type: String, required: true, enum: ['security', 'administration', 'data'] },
    outcome: { type: String, enum: AUDIT_OUTCOMES, default: 'success' },
    actor: {
      type: { type: String, enum: ['user', 'system', 'anonymous'], default: 'user' },
      userId: { type: ObjectId, ref: 'User' },
      sessionId: { type: ObjectId, ref: 'Session' },
    },
    organizationId: { type: ObjectId, ref: 'Organization', default: null },
    facilityId: { type: ObjectId, ref: 'Facility' },
    target: {
      type: { type: String, maxlength: 60 },
      id: { type: String, maxlength: 64 },
    },
    reason: { type: String, maxlength: 500 },
    metadata: { type: Mixed },
    changes: { before: { type: Mixed }, after: { type: Mixed } },
    context: {
      requestId: { type: String, maxlength: 64 },
      ip: { type: String, maxlength: 64 },
      userAgent: { type: String, maxlength: 256 },
      clientType: { type: String, maxlength: 10 },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Query patterns: org timeline, a user's activity, an event type over time, history of one record.
auditSchema.index({ organizationId: 1, createdAt: -1 });
auditSchema.index({ 'actor.userId': 1, createdAt: -1 });
auditSchema.index({ event: 1, createdAt: -1 });
auditSchema.index({ category: 1, createdAt: -1 });
auditSchema.index({ 'target.type': 1, 'target.id': 1, createdAt: -1 });

const IMMUTABLE_OPS = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
];
for (const op of IMMUTABLE_OPS) {
  auditSchema.pre(op, function () {
    throw new Error(`audit_logs is append-only: ${op} is not permitted`);
  });
}
auditSchema.pre('save', function () {
  if (!this.isNew) throw new Error('audit_logs is append-only: documents cannot be modified');
});

export const AuditLog = mongoose.model('AuditLog', auditSchema, 'audit_logs');
