import { REALTIME_EVENTS } from '@hospital-erp/shared';
import { notFound } from '../../core/errors/app-error.js';
import { Notification } from './notification.model.js';

/**
 * Notification foundation (ADR-0030).
 *
 *   notify({ organizationId, userIds, type, title, body, ref })   persist one inbox row per recipient, then offer it to
 *                                                                  every registered CHANNEL.
 *
 * A channel is `{ name, deliver(notification) }`. The in-app channel (real-time ping to the recipient's personal room) is
 * registered here; e-mail / SMS / push providers register the same way in Phase 12 and are chosen per type and per
 * recipient preference there — business code never mentions a provider. Delivery is best effort and NEVER fails the
 * business operation that triggered it (a notification must not roll back a booking). Titles/bodies are short generic
 * sentences: nothing clinical, because a later channel may leave the system.
 */
export function createNotificationService({ realtime, logger }) {
  const channels = [];

  function registerChannel(name, deliver) {
    if (channels.some((c) => c.name === name))
      throw new Error(`Channel "${name}" already registered`);
    channels.push({ name, deliver });
  }

  registerChannel('in_app', async (n) => {
    realtime.emitToUser(n.userId, REALTIME_EVENTS.NOTIFICATION_CREATED, {
      id: String(n._id),
      type: n.type,
      title: n.title,
      createdAt: n.createdAt,
    });
    return 'delivered';
  });

  async function notify({ organizationId, userIds, type, title, body, ref }) {
    const recipients = [...new Set((userIds ?? []).filter(Boolean).map(String))];
    if (!recipients.length) return [];
    try {
      const rows = await Notification.insertMany(
        recipients.map((userId) => ({ organizationId, userId, type, title, body, ref })),
      );
      for (const row of rows) {
        for (const channel of channels) {
          try {
            await channel.deliver(row);
          } catch (err) {
            logger.warn(
              { err: { message: err.message }, channel: channel.name },
              'notification channel failed',
            );
          }
        }
      }
      return rows;
    } catch (err) {
      logger.warn({ err: { message: err.message }, type }, 'notification not stored');
      return [];
    }
  }

  const dto = (n) => ({
    id: String(n._id),
    type: n.type,
    title: n.title,
    body: n.body,
    ref: n.ref?.type ? { type: n.ref.type, id: n.ref.id } : null,
    read: Boolean(n.readAt),
    createdAt: n.createdAt,
  });

  /** The signed-in user's own inbox. Nothing here accepts a user id — you only ever read your own. */
  async function list(userId, { page, limit, unreadOnly }) {
    const filter = { userId, ...(unreadOnly ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId, readAt: null }),
    ]);
    return { items: items.map(dto), total, unread };
  }

  async function markRead(userId, id) {
    const n = await Notification.findOneAndUpdate(
      { _id: id, userId },
      { $set: { readAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!n) throw notFound('Notification not found');
    return dto(n);
  }

  async function markAllRead(userId) {
    const res = await Notification.updateMany(
      { userId, readAt: null },
      { $set: { readAt: new Date() } },
    );
    return { updated: res.modifiedCount };
  }

  return { notify, registerChannel, list, markRead, markAllRead };
}
