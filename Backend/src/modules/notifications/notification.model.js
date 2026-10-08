import mongoose from 'mongoose';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/**
 * notifications — the in-app inbox (Phase 3 foundation, ADR-0030). One row per message per RECIPIENT USER.
 *
 * Business modules never talk to a provider: they call `notifications.notify({ type, recipients, … })`, which persists the
 * row and hands it to every registered channel (in-app + real-time today; e-mail/SMS/push plug in behind the same interface in
 * Phase 12). The body is a short generic sentence — no diagnosis, no clinical content — because it may later leave the system.
 */
const notificationSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  userId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  type: { type: String, required: true, maxlength: 60, immutable: true },
  title: { type: String, required: true, maxlength: 120, immutable: true },
  body: { type: String, required: true, maxlength: 300, immutable: true },
  ref: {
    type: { type: String, maxlength: 40 },
    id: { type: String, maxlength: 64 },
  },
  readAt: { type: Date },
  // channel → delivery outcome, for providers that deliver outside the app (stays empty for in-app only)
  deliveries: { type: [{ _id: false, channel: String, status: String, at: Date }], default: [] },
});
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema, 'notifications');
