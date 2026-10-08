import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { notFound } from '../../core/errors/app-error.js';
import { inList, gt, ne } from '../../core/db/query.js';
import { Session } from '../auth/session.model.js';
import { User } from '../users/user.model.js';
import { allOf, paginate } from '../master-data/index.js';

const NOW = () => new Date();

const statusOf = (s) =>
  s.revokedAt
    ? 'revoked'
    : s.expiresAt <= NOW() || s.absoluteExpiresAt <= NOW()
      ? 'expired'
      : 'active';

export const toSessionDto = (s, user) => ({
  id: String(s._id),
  userId: String(s.userId),
  user: user
    ? {
        id: String(user._id),
        email: user.email,
        name: { first: user.name?.first ?? null, last: user.name?.last ?? null },
      }
    : null,
  device: s.device,
  ip: s.ip ?? null,
  createdAt: s.createdAt,
  lastUsedAt: s.lastUsedAt,
  expiresAt: s.expiresAt,
  revokedAt: s.revokedAt ?? null,
  revokedReason: s.revokedReason ?? null,
  status: statusOf(s),
});

/**
 * Administrative view of sessions. Visibility follows the user-visibility rule; revocation requires the caller to
 * cover the target user's whole footprint (see UserService). Session secrets (refresh hashes) never leave the DB.
 */
export function createSessionAdminService({ audit, users, authService }) {
  /** Active sessions of the users the caller may see. */
  async function visibleSessionFilter(access) {
    const userFilter = users.visibilityFilter(access, 'session.read');
    if (Object.keys(userFilter).length === 0) return {};
    // Bounded id lookup on the indexed scopeIndex fields; sessions are then matched by userId.
    const visible = await User.find(allOf({ deletedAt: null }, userFilter), { _id: 1 })
      .limit(5000)
      .lean();
    return { userId: inList(visible.map((u) => u._id)) };
  }

  async function list(access, { page, limit, sort, userId, status }) {
    const base = [await visibleSessionFilter(access), userId ? { userId } : {}];
    if (status === 'active') base.push({ revokedAt: null, expiresAt: gt(NOW()) });
    else if (status === 'revoked') base.push({ revokedAt: ne(null) });
    const { items, total } = await paginate(Session, { filter: allOf(...base), sort, page, limit });
    const owners = await User.find(
      { _id: inList([...new Set(items.map((s) => String(s.userId)))]) },
      { email: 1, name: 1 },
    ).lean();
    const byId = new Map(owners.map((u) => [String(u._id), u]));
    return { items: items.map((s) => toSessionDto(s, byId.get(String(s.userId)))), total };
  }

  async function listForUser(access, userId) {
    const user = await users.authorizeForSessions(access, userId, 'session.read');
    const sessions = await Session.find({ userId: user._id, revokedAt: null, expiresAt: gt(NOW()) })
      .sort({ lastUsedAt: -1 })
      .limit(50)
      .lean();
    return sessions.map((s) => toSessionDto(s, user));
  }

  async function revoke(access, sessionId) {
    const session = await Session.findById(sessionId).lean();
    if (!session) throw notFound('Session not found');
    // Visibility is decided by the OWNER's footprint, so a session of someone out of scope is "not found".
    const user = await users
      .authorizeForSessions(access, session.userId, 'session.read')
      .catch((e) => {
        if (e.status === 404) throw notFound('Session not found');
        throw e;
      });
    await users.authorizeForSessions(access, user._id, 'session.revoke');
    const { revoked } = await authService.revokeSessions({
      filter: { _id: session._id },
      reason: 'revoked_by_admin',
    });
    if (revoked) {
      await audit.record({
        event: AUDIT_EVENTS.SESSION_REVOKED,
        organizationId: user.organizationId,
        target: { type: 'Session', id: session._id },
        metadata: { targetUserId: String(user._id), by: 'administrator' },
      });
    }
    return { revoked };
  }

  async function revokeAllForUser(access, userId) {
    const user = await users.authorizeForSessions(access, userId, 'session.revoke');
    const { revoked } = await users.revokeAll(user, 'revoked_by_admin');
    await audit.record({
      event: AUDIT_EVENTS.SESSION_REVOKED,
      organizationId: user.organizationId,
      target: { type: 'User', id: user._id },
      metadata: { scope: 'all_sessions_of_user', count: revoked, by: 'administrator' },
    });
    return { revoked };
  }

  return { list, listForUser, revoke, revokeAllForUser };
}
