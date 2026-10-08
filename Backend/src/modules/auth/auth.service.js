import mongoose from 'mongoose';
import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { AppError, validationError } from '../../core/errors/app-error.js';
import { safeEqualHex } from '../../core/crypto/password.js';
import { getContext } from '../../core/http/context.js';
import { gt, inList, ne } from '../../core/db/query.js';
import { User, Credential } from '../users/user.model.js';
import { Organization } from '../organizations/organization.model.js';
import { Session } from './session.model.js';
import { checkPasswordPolicy } from './password-policy.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_RETENTION_DAYS = 30;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

export const normalizeEmail = (email) => String(email).trim().toLowerCase();

export function toUserDto(user) {
  return {
    id: String(user._id),
    email: user.email,
    name: { first: user.name?.first, last: user.name?.last },
    userType: user.userType,
    organizationId: user.organizationId ? String(user.organizationId) : null,
    status: user.status,
    preferences: user.preferences,
    lastLoginAt: user.lastLoginAt ?? null,
  };
}

/**
 * Authentication & session lifecycle. Business rules live here; HTTP concerns (cookies, status
 * codes) live in auth.controller.js. Token semantics are documented in token.service.js.
 */
export function createAuthService({ config, logger, tokens, hasher, rbac, audit, realtime }) {
  const { lockout } = config.auth;

  // ---------------------------------------------------------------- helpers

  async function auditSecurity(event, { outcome = 'success', user, sessionId, metadata } = {}) {
    await audit.record({
      event,
      outcome,
      actor: user ? { userId: user._id, sessionId } : { type: 'anonymous' },
      organizationId: user?.organizationId ?? null,
      target: user ? { type: 'User', id: user._id } : undefined,
      metadata,
    });
  }

  async function registerFailure(credential, user) {
    const updated = await Credential.findOneAndUpdate(
      { _id: credential._id },
      { $inc: { failedLoginCount: 1 }, $set: { lastFailedLoginAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (updated.failedLoginCount >= lockout.maxFailedAttempts) {
      const until = new Date(Date.now() + lockout.durationMinutes * 60_000);
      await Credential.updateOne(
        { _id: credential._id },
        { $set: { lockedUntil: until, failedLoginCount: 0 } },
      );
      await auditSecurity(AUDIT_EVENTS.AUTH_ACCOUNT_LOCKED, {
        outcome: 'denied',
        user,
        metadata: { lockedUntil: until.toISOString(), minutes: lockout.durationMinutes },
      });
    }
  }

  /** Members of a deactivated organization cannot sign in or keep refreshing (platform users have none). */
  async function organizationActive(user) {
    if (!user.organizationId) return true;
    const org = await Organization.findById(user.organizationId, { status: 1 }).lean();
    return Boolean(org) && org.status === 'active';
  }

  async function createSession({ user, clientType, device = {}, restricted }) {
    const id = new mongoose.Types.ObjectId();
    const { token, hash } = tokens.newRefreshToken(id);
    const ctx = getContext() ?? {};
    const now = Date.now();
    const absoluteExpiresAt = new Date(now + config.auth.refreshAbsoluteTtlDays * DAY_MS);
    const expiresAt = new Date(
      Math.min(now + config.auth.refreshIdleTtlDays * DAY_MS, absoluteExpiresAt.getTime()),
    );
    const session = await Session.create({
      _id: id,
      userId: user._id,
      organizationId: user.organizationId ?? null,
      refreshTokenHash: hash,
      restricted,
      device: {
        clientType,
        name: device.name,
        platform: device.platform,
        appVersion: device.appVersion,
      },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      expiresAt,
      absoluteExpiresAt,
      purgeAt: new Date(absoluteExpiresAt.getTime() + SESSION_RETENTION_DAYS * DAY_MS),
    });
    return { session, refreshToken: token };
  }

  async function revoke(filter, reason) {
    return Session.updateMany(
      { ...filter, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    );
  }

  async function issueTokens(user, session, refreshToken) {
    const accessToken = await tokens.signAccessToken({ userId: user._id, sessionId: session._id });
    return {
      accessToken,
      expiresIn: tokens.accessTokenTtlSeconds,
      tokenType: 'Bearer',
      refreshToken,
      refreshExpiresAt: session.expiresAt,
      sessionId: String(session._id),
    };
  }

  // ---------------------------------------------------------------- login

  async function login({ email, password, device, clientType }) {
    const normalized = normalizeEmail(email);
    const loggable = EMAIL_RE.test(normalized) ? normalized : '[invalid-identifier]';
    const user = await User.findOne({ email: normalized, deletedAt: null }).lean();
    const credential = user ? await Credential.findOne({ userId: user._id }) : null;

    if (!user || !credential) {
      await hasher.verifyDummy(password); // equalise timing with the real path
      await auditSecurity(AUDIT_EVENTS.AUTH_LOGIN_FAILED, {
        outcome: 'failure',
        metadata: { reason: 'unknown_user', identifier: loggable },
      });
      throw new AppError('INVALID_CREDENTIALS');
    }

    if (credential.adminLocked || (credential.lockedUntil && credential.lockedUntil > new Date())) {
      await auditSecurity(AUDIT_EVENTS.AUTH_LOGIN_FAILED, {
        outcome: 'denied',
        user,
        metadata: { reason: credential.adminLocked ? 'account_locked_by_admin' : 'account_locked' },
      });
      throw new AppError('ACCOUNT_LOCKED');
    }

    const passwordOk = await hasher.verify(password, credential.passwordHash);
    if (!passwordOk) {
      await registerFailure(credential, user);
      await auditSecurity(AUDIT_EVENTS.AUTH_LOGIN_FAILED, {
        outcome: 'failure',
        user,
        metadata: { reason: 'bad_password' },
      });
      throw new AppError('INVALID_CREDENTIALS');
    }

    // Status is checked only AFTER the password so inactive accounts aren't enumerable.
    if (user.status !== 'active') {
      await auditSecurity(AUDIT_EVENTS.AUTH_LOGIN_FAILED, {
        outcome: 'denied',
        user,
        metadata: { reason: `account_${user.status}` },
      });
      throw new AppError('ACCOUNT_INACTIVE');
    }

    if (!(await organizationActive(user))) {
      await auditSecurity(AUDIT_EVENTS.AUTH_LOGIN_FAILED, {
        outcome: 'denied',
        user,
        metadata: { reason: 'organization_inactive' },
      });
      throw new AppError('ACCOUNT_INACTIVE');
    }

    const credentialUpdate = {};
    if (credential.failedLoginCount > 0 || credential.lockedUntil) {
      credentialUpdate.$set = { failedLoginCount: 0 };
      credentialUpdate.$unset = { lockedUntil: 1, lastFailedLoginAt: 1 };
    }
    if (hasher.needsRehash(credential.passwordHash)) {
      credentialUpdate.$set = {
        ...credentialUpdate.$set,
        passwordHash: await hasher.hash(password),
      };
    }
    if (Object.keys(credentialUpdate).length) {
      await Credential.updateOne({ _id: credential._id }, credentialUpdate);
    }

    const { session, refreshToken } = await createSession({
      user,
      clientType,
      device,
      restricted: credential.mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : undefined,
    });
    await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

    const access = await rbac.loadAccessContext(user);
    await auditSecurity(AUDIT_EVENTS.AUTH_LOGIN, {
      user,
      sessionId: session._id,
      metadata: { clientType, device: device?.platform },
    });

    return {
      user: toUserDto(user),
      access,
      mustChangePassword: Boolean(credential.mustChangePassword),
      ...(await issueTokens(user, session, refreshToken)),
    };
  }

  // ---------------------------------------------------------------- refresh

  async function refresh({ refreshToken }) {
    const invalid = () => new AppError('INVALID_REFRESH_TOKEN');
    const parsed = tokens.parseRefreshToken(refreshToken);
    if (!parsed) throw invalid();

    const session = await Session.findById(parsed.sessionId);
    const now = new Date();
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= now ||
      session.absoluteExpiresAt <= now
    ) {
      throw invalid();
    }

    const matchesCurrent = safeEqualHex(parsed.hash, session.refreshTokenHash);
    const matchesPrevious =
      !matchesCurrent &&
      Boolean(session.previousRefreshTokenHash) &&
      safeEqualHex(parsed.hash, session.previousRefreshTokenHash);

    if (!matchesCurrent && !matchesPrevious) throw invalid();

    if (matchesPrevious) {
      const graceMs = config.auth.refreshReuseGraceSeconds * 1000;
      const withinGrace =
        session.rotatedAt && now.getTime() - session.rotatedAt.getTime() <= graceMs;
      if (!withinGrace) {
        // A rotated-out token is being replayed → assume it was stolen. Kill the whole session.
        await revoke({ _id: session._id }, 'token_reuse');
        realtime.disconnectSession(session._id);
        await audit.record({
          event: AUDIT_EVENTS.AUTH_TOKEN_REUSE_DETECTED,
          outcome: 'denied',
          actor: { userId: session.userId, sessionId: session._id },
          organizationId: session.organizationId,
          target: { type: 'Session', id: session._id },
        });
        throw invalid();
      }
    }

    const user = await User.findOne({ _id: session.userId, deletedAt: null }).lean();
    if (!user || user.status !== 'active' || !(await organizationActive(user))) {
      await revoke({ _id: session._id }, 'account_inactive');
      throw new AppError('ACCOUNT_INACTIVE');
    }

    const next = tokens.newRefreshToken(session._id);
    const ctx = getContext() ?? {};
    const expiresAt = new Date(
      Math.min(
        now.getTime() + config.auth.refreshIdleTtlDays * DAY_MS,
        session.absoluteExpiresAt.getTime(),
      ),
    );
    // Compare-and-swap on the hash we validated: of two concurrent refreshes only one wins.
    const rotated = await Session.findOneAndUpdate(
      { _id: session._id, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
      {
        $set: {
          refreshTokenHash: next.hash,
          previousRefreshTokenHash: session.refreshTokenHash,
          rotatedAt: now,
          lastUsedAt: now,
          expiresAt,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
      },
      { returnDocument: 'after' },
    );
    if (!rotated) throw invalid();

    const access = await rbac.loadAccessContext(user);
    return {
      user: toUserDto(user),
      access,
      mustChangePassword: rotated.restricted === 'PASSWORD_CHANGE_REQUIRED',
      ...(await issueTokens(user, rotated, next.token)),
    };
  }

  // ---------------------------------------------------------------- authenticate (per request)

  /**
   * Verify an access token AND the live session/user behind it. Used by the HTTP middleware and
   * the Socket.IO handshake. Costs three indexed reads per call by design (see ADR-0003).
   */
  async function authenticate(token) {
    const claims = await tokens.verifyAccessToken(token);
    if (!/^[a-f\d]{24}$/i.test(claims.sessionId)) throw new AppError('UNAUTHENTICATED');

    const session = await Session.findById(claims.sessionId).lean();
    if (!session || String(session.userId) !== claims.userId) throw new AppError('UNAUTHENTICATED');
    if (session.revokedAt || session.absoluteExpiresAt <= new Date())
      throw new AppError('SESSION_REVOKED');

    const user = await User.findOne({ _id: session.userId, deletedAt: null }).lean();
    if (!user || user.status !== 'active') throw new AppError('ACCOUNT_INACTIVE');

    const access = await rbac.loadAccessContext(user);
    return {
      userId: String(user._id),
      sessionId: String(session._id),
      organizationId: user.organizationId ? String(user.organizationId) : null,
      user,
      session,
      access,
      restricted: session.restricted,
      tokenExpiresAt: claims.expiresAt,
    };
  }

  // ---------------------------------------------------------------- logout & sessions

  /**
   * Logout is identified by the refresh token (cookie on web, body on mobile) so it still works
   * after the access token has expired. Idempotent: an unknown/already-revoked token is a no-op.
   */
  async function logout({ refreshToken }) {
    const parsed = tokens.parseRefreshToken(refreshToken);
    if (!parsed) return;
    const session = await Session.findById(parsed.sessionId).lean();
    if (!session || session.revokedAt) return;
    const owns =
      safeEqualHex(parsed.hash, session.refreshTokenHash) ||
      (session.previousRefreshTokenHash &&
        safeEqualHex(parsed.hash, session.previousRefreshTokenHash));
    if (!owns) return;
    const result = await revoke({ _id: session._id }, 'logout');
    realtime.disconnectSession(session._id);
    if (result.modifiedCount) {
      await audit.record({
        event: AUDIT_EVENTS.AUTH_LOGOUT,
        actor: { userId: session.userId, sessionId: session._id },
        organizationId: session.organizationId,
        target: { type: 'Session', id: session._id },
      });
    }
  }

  async function logoutAll({ userId, exceptSessionId }) {
    const filter = { userId };
    if (exceptSessionId) filter._id = ne(exceptSessionId);
    const sessions = await Session.find({ ...filter, revokedAt: null }, { _id: 1 }).lean();
    const result = await revoke({ _id: inList(sessions.map((s) => s._id)) }, 'logout_all');
    sessions.forEach((s) => realtime.disconnectSession(s._id));
    await audit.record({
      event: AUDIT_EVENTS.SESSION_REVOKED,
      actor: { userId, sessionId: exceptSessionId },
      target: { type: 'User', id: userId },
      metadata: { scope: 'all_sessions', count: result.modifiedCount },
    });
    return { revoked: result.modifiedCount };
  }

  /**
   * Administrative revocation: end sessions (all of a user's, or an explicit list) and drop their sockets.
   * Authorization is the caller's job. Returns how many sessions were ended.
   */
  async function revokeSessions({ filter, reason }) {
    const sessions = await Session.find({ ...filter, revokedAt: null }, { _id: 1 }).lean();
    if (!sessions.length) return { revoked: 0 };
    const result = await revoke({ _id: inList(sessions.map((x) => x._id)) }, reason);
    sessions.forEach((x) => realtime.disconnectSession(x._id));
    return { revoked: result.modifiedCount };
  }

  async function listSessions({ userId, currentSessionId }) {
    const sessions = await Session.find({
      userId,
      revokedAt: null,
      expiresAt: gt(new Date()),
    })
      .sort({ lastUsedAt: -1 })
      .limit(50)
      .lean();
    return sessions.map((s) => ({
      id: String(s._id),
      current: String(s._id) === String(currentSessionId),
      device: s.device,
      ip: s.ip,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      expiresAt: s.expiresAt,
    }));
  }

  async function revokeSession({ userId, sessionId, currentSessionId }) {
    // Scoped by userId: a user can only ever revoke their own sessions through this path.
    const result = await revoke({ _id: sessionId, userId }, 'revoked_by_user');
    if (!result.modifiedCount) throw new AppError('NOT_FOUND', { message: 'Session not found' });
    realtime.disconnectSession(sessionId);
    await audit.record({
      event: AUDIT_EVENTS.SESSION_REVOKED,
      actor: { userId, sessionId: currentSessionId },
      target: { type: 'Session', id: sessionId },
    });
  }

  // ---------------------------------------------------------------- password

  async function changePassword({ user, sessionId, currentPassword, newPassword }) {
    const credential = await Credential.findOne({ userId: user._id });
    if (!credential) throw new AppError('UNAUTHENTICATED');

    // Counts toward lockout: a stolen access token must not be a free password oracle.
    const ok = await hasher.verify(currentPassword, credential.passwordHash);
    if (!ok) {
      await registerFailure(credential, user);
      throw validationError([
        { path: 'currentPassword', message: 'Current password is incorrect', code: 'invalid' },
      ]);
    }

    const problems = checkPasswordPolicy(newPassword, {
      email: user.email,
      currentPassword,
      minLength: config.auth.password.minLength,
    });
    if (problems.length) {
      throw validationError(
        problems.map((message) => ({ path: 'newPassword', message, code: 'policy' })),
      );
    }

    await Credential.updateOne(
      { _id: credential._id },
      {
        $set: {
          passwordHash: await hasher.hash(newPassword),
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          failedLoginCount: 0,
        },
        $unset: { lockedUntil: 1, lastFailedLoginAt: 1 },
      },
    );

    // Every other device must log in again; this session continues, un-restricted.
    const others = await Session.find(
      { userId: user._id, _id: ne(sessionId), revokedAt: null },
      { _id: 1 },
    ).lean();
    await revoke({ _id: inList(others.map((s) => s._id)) }, 'password_changed');
    others.forEach((s) => realtime.disconnectSession(s._id));
    await Session.updateOne({ _id: sessionId }, { $unset: { restricted: 1 } });

    await audit.record({
      event: AUDIT_EVENTS.AUTH_PASSWORD_CHANGED,
      actor: { userId: user._id, sessionId },
      organizationId: user.organizationId,
      target: { type: 'User', id: user._id },
      metadata: { otherSessionsRevoked: others.length },
    });
    logger.info({ userId: String(user._id) }, 'password changed');
  }

  return {
    login,
    refresh,
    authenticate,
    logout,
    logoutAll,
    listSessions,
    revokeSession,
    revokeSessions,
    changePassword,
  };
}
