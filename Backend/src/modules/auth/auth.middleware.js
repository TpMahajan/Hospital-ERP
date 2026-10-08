import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { AppError } from '../../core/errors/app-error.js';
import { setContextActor, getContext } from '../../core/http/context.js';

/**
 * Authentication + authorization middleware factories.
 *
 *   router.get('/x', authenticate(), requirePermission('audit.read'), handler)
 *
 * authenticate()   — verifies the Bearer token AND the live session/user, then sets
 *                    req.auth ({userId, sessionId, user, …}) and req.access (AccessContext).
 * requirePermission(...codes) — route-level gate: caller must hold at least one of the codes
 *                    in SOME scope. Handlers touching a specific record must still call
 *                    req.access.can(code, target) or apply scopeFilter() — see access.js.
 */
export function createAuthMiddleware({ authService, audit }) {
  function authenticate({ allowRestricted = false } = {}) {
    return async (req, res, next) => {
      try {
        const header = req.get('authorization') ?? '';
        const match = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(header);
        if (!match) {
          res.setHeader('WWW-Authenticate', 'Bearer');
          throw new AppError('UNAUTHENTICATED');
        }
        const auth = await authService.authenticate(match[1]);
        if (auth.restricted && !allowRestricted) {
          throw new AppError('PASSWORD_CHANGE_REQUIRED');
        }
        req.auth = auth;
        req.access = auth.access;
        setContextActor({
          userId: auth.userId,
          sessionId: auth.sessionId,
          organizationId: auth.organizationId,
        });
        next();
      } catch (err) {
        next(err);
      }
    };
  }

  function requirePermission(...codes) {
    if (codes.length === 0) throw new Error('requirePermission needs at least one permission code');
    return async (req, _res, next) => {
      try {
        if (!req.access) throw new AppError('UNAUTHENTICATED');
        if (req.access.hasAnyPermission(codes)) return next();
        await audit.record({
          event: AUDIT_EVENTS.ACCESS_DENIED,
          outcome: 'denied',
          metadata: { required: codes, method: req.method, path: req.baseUrl + req.path },
          actor: getContext()?.actor,
        });
        throw new AppError('FORBIDDEN');
      } catch (err) {
        next(err);
      }
    };
  }

  return { authenticate, requirePermission };
}
