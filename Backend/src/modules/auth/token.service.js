import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';
import { AppError } from '../../core/errors/app-error.js';
import { randomToken, sha256 } from '../../core/crypto/password.js';

/**
 * Token primitives. See docs/SECURITY.md §Token lifecycle.
 *
 * ACCESS TOKEN — JWT (HS256), short-lived (default 15 min), sent as `Authorization: Bearer`.
 *   Claims: iss, aud, sub (userId), sid (sessionId), iat, exp. No roles or permissions inside:
 *   authorization is always re-evaluated from the database so role changes and revocation
 *   take effect immediately, not at token expiry.
 *
 * REFRESH TOKEN — opaque `<sessionId>.<256-bit secret>`. Only SHA-256(secret) is stored.
 *   Rotated on every use. Web: HttpOnly cookie. Mobile: response body → secure storage.
 */
export function createTokenService(config) {
  const key = new TextEncoder().encode(config.auth.jwtSecret);
  const { issuer, audience, accessTokenTtlSeconds } = config.auth;

  async function signAccessToken({ userId, sessionId }) {
    return new SignJWT({ sid: String(sessionId) })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(userId))
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(`${accessTokenTtlSeconds}s`)
      .sign(key);
  }

  /** @returns {{userId:string, sessionId:string, expiresAt:number}} expiresAt is epoch seconds */
  async function verifyAccessToken(token) {
    try {
      const { payload } = await jwtVerify(token, key, {
        issuer,
        audience,
        algorithms: ['HS256'],
      });
      if (!payload.sub || typeof payload.sid !== 'string') {
        throw new AppError('UNAUTHENTICATED');
      }
      return { userId: payload.sub, sessionId: payload.sid, expiresAt: payload.exp };
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Distinct code lets clients refresh silently instead of forcing a login.
      if (err instanceof joseErrors.JWTExpired) throw new AppError('TOKEN_EXPIRED');
      throw new AppError('UNAUTHENTICATED');
    }
  }

  function newRefreshToken(sessionId) {
    const secret = randomToken(32);
    return { token: `${sessionId}.${secret}`, hash: sha256(secret) };
  }

  /** Split a presented refresh token. Returns null for anything malformed. */
  function parseRefreshToken(token) {
    if (typeof token !== 'string' || token.length > 200) return null;
    const [sessionId, secret, ...rest] = token.split('.');
    if (rest.length || !/^[a-f\d]{24}$/i.test(sessionId ?? '') || !secret || secret.length < 20)
      return null;
    return { sessionId, hash: sha256(secret) };
  }

  return {
    signAccessToken,
    verifyAccessToken,
    newRefreshToken,
    parseRefreshToken,
    accessTokenTtlSeconds,
  };
}
