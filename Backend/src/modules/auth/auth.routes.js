import { Router } from 'express';
import { z } from 'zod';
import { validate, objectId } from '../../core/http/validate.js';
import { ok, noContent } from '../../core/http/response.js';
import { AppError, validationError } from '../../core/errors/app-error.js';
import { parseCookies, requireTrustedOrigin } from '../../core/security/http-security.js';
import { rateLimit } from '../../core/security/rate-limit.js';
import { PASSWORD_MAX_LENGTH } from './password-policy.js';
import { toUserDto } from './auth.service.js';

const loginBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  device: z
    .strictObject({
      name: z.string().trim().max(100).optional(),
      platform: z.string().trim().max(50).optional(),
      appVersion: z.string().trim().max(30).optional(),
    })
    .optional(),
});

const refreshBody = z.strictObject({ refreshToken: z.string().max(200).optional() });

const changePasswordBody = z.strictObject({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().max(PASSWORD_MAX_LENGTH),
});

const sessionParams = z.object({ sessionId: objectId() });

/** `X-Client-Type` decides how the refresh token travels: web → HttpOnly cookie, mobile → body. */
function clientTypeOf(req) {
  const value = req.get('x-client-type');
  if (value !== 'web' && value !== 'mobile') {
    throw validationError([
      {
        path: 'X-Client-Type',
        message: 'Header must be "web" or "mobile"',
        code: 'invalid',
        in: 'headers',
      },
    ]);
  }
  return value;
}

export function createAuthRouter({ config, authService, authMw, rateLimitStore, patientSelf }) {
  const router = Router();
  const { authenticate } = authMw;
  const cookieName = config.auth.cookieName;
  const trustedOrigin = requireTrustedOrigin(config);
  const loginLimiter = rateLimit({
    store: rateLimitStore,
    name: 'auth',
    max: config.rateLimit.authMax,
    windowSeconds: config.rateLimit.windowSeconds,
    enabled: config.rateLimit.enabled,
  });

  const cookieOptions = (expiresAt) => ({
    httpOnly: true,
    secure: config.auth.cookieSecure,
    sameSite: 'strict',
    path: '/api/v1/auth',
    domain: config.auth.cookieDomain,
    expires: expiresAt,
  });

  function sendSession(res, clientType, result) {
    const { refreshToken, refreshExpiresAt, access, user, ...rest } = result;
    if (clientType === 'web') res.cookie(cookieName, refreshToken, cookieOptions(refreshExpiresAt));
    return ok(res, {
      ...rest,
      user,
      ...access.summary(),
      // Mobile has no cookie jar; its secure storage holds this. Web never sees it in JS.
      ...(clientType === 'mobile' ? { refreshToken } : {}),
    });
  }

  /** Locate the presented refresh token and enforce the per-client transport rules. */
  function presentedRefreshToken(req, clientType) {
    if (clientType === 'web') {
      return parseCookies(req.get('cookie'))[cookieName];
    }
    return req.valid?.body?.refreshToken;
  }

  const webOriginCheck = (req, res, next) =>
    clientTypeOf(req) === 'web' ? trustedOrigin(req, res, next) : next();

  router.post('/login', loginLimiter, validate({ body: loginBody }), async (req, res) => {
    const clientType = clientTypeOf(req);
    const { email, password, device } = req.valid.body;
    const result = await authService.login({ email, password, device, clientType });
    sendSession(res, clientType, result);
  });

  router.post('/refresh', webOriginCheck, validate({ body: refreshBody }), async (req, res) => {
    const clientType = clientTypeOf(req);
    const refreshToken = presentedRefreshToken(req, clientType);
    if (!refreshToken) throw new AppError('INVALID_REFRESH_TOKEN');
    try {
      const result = await authService.refresh({ refreshToken });
      sendSession(res, clientType, result);
    } catch (err) {
      // A dead cookie is worse than none: clear it so the browser stops sending it.
      if (clientType === 'web' && err instanceof AppError && err.status === 401) {
        res.clearCookie(cookieName, cookieOptions());
      }
      throw err;
    }
  });

  router.post('/logout', webOriginCheck, validate({ body: refreshBody }), async (req, res) => {
    const clientType = clientTypeOf(req);
    const refreshToken = presentedRefreshToken(req, clientType);
    if (refreshToken) await authService.logout({ refreshToken });
    if (clientType === 'web') res.clearCookie(cookieName, cookieOptions());
    noContent(res);
  });

  router.post('/logout-all', authenticate(), async (req, res) => {
    const result = await authService.logoutAll({
      userId: req.auth.userId,
      exceptSessionId: req.auth.sessionId,
    });
    ok(res, result);
  });

  // allowRestricted: a user who must change their password needs /me and change-password.
  router.get('/me', authenticate({ allowRestricted: true }), async (req, res) => {
    ok(res, {
      user: toUserDto(req.auth.user),
      // For a patient login: the linked record, resolved server-side (null for everyone else).
      patient: (await patientSelf?.link(req.auth)) ?? null,
      ...req.access.summary(),
      mustChangePassword: req.auth.restricted === 'PASSWORD_CHANGE_REQUIRED',
      session: { id: req.auth.sessionId, expiresAt: req.auth.session.expiresAt },
    });
  });

  router.post(
    '/change-password',
    authenticate({ allowRestricted: true }),
    loginLimiter,
    validate({ body: changePasswordBody }),
    async (req, res) => {
      await authService.changePassword({
        user: req.auth.user,
        sessionId: req.auth.sessionId,
        ...req.valid.body,
      });
      noContent(res);
    },
  );

  router.get('/sessions', authenticate(), async (req, res) => {
    ok(
      res,
      await authService.listSessions({
        userId: req.auth.userId,
        currentSessionId: req.auth.sessionId,
      }),
    );
  });

  router.delete(
    '/sessions/:sessionId',
    authenticate(),
    validate({ params: sessionParams }),
    async (req, res) => {
      await authService.revokeSession({
        userId: req.auth.userId,
        sessionId: req.valid.params.sessionId,
        currentSessionId: req.auth.sessionId,
      });
      noContent(res);
    },
  );

  return router;
}
