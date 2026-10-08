import mongoose from 'mongoose';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/**
 * A session = one login on one device. It owns the refresh-token chain.
 *
 * Refresh tokens are opaque (`<sessionId>.<secret>`); only SHA-256(secret) is stored.
 * On every refresh the secret rotates; the previous hash is kept briefly so a client that lost
 * the response (flaky mobile network) can retry, and so a *replayed* old token is detectable
 * as theft → the whole session is revoked.
 *
 * Lifetimes: `expiresAt` slides forward on use (idle timeout) but never past
 * `absoluteExpiresAt`. Documents are physically purged `SESSION_RETENTION` after expiry/revoke
 * via the TTL index on `purgeAt` (kept for investigations, then removed).
 */
const sessionSchema = createSchema({
  userId: { type: ObjectId, ref: 'User', required: true },
  organizationId: { type: ObjectId, ref: 'Organization', default: null },
  refreshTokenHash: { type: String, required: true },
  previousRefreshTokenHash: { type: String },
  rotatedAt: { type: Date },
  // Set at login when the account must change its password before doing anything else.
  restricted: { type: String, enum: ['PASSWORD_CHANGE_REQUIRED'] },
  device: {
    clientType: { type: String, enum: ['web', 'mobile'], required: true },
    name: { type: String, maxlength: 100 },
    platform: { type: String, maxlength: 50 },
    appVersion: { type: String, maxlength: 30 },
  },
  ip: { type: String, maxlength: 64 },
  userAgent: { type: String, maxlength: 256 },
  lastUsedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  absoluteExpiresAt: { type: Date, required: true },
  revokedAt: { type: Date },
  revokedReason: { type: String, maxlength: 50 },
  purgeAt: { type: Date, required: true },
});
sessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 });
// Administrator view: active sessions of an organization.
sessionSchema.index({ organizationId: 1, revokedAt: 1, expiresAt: 1 });
sessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model('Session', sessionSchema, 'sessions');
