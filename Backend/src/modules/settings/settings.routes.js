import { Router } from 'express';
import { z } from 'zod';
import { validate, objectId } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';
import { SETTING_KEYS } from './settings.registry.js';

const scopeQuery = z.object({ organizationId: objectId(), facilityId: objectId().optional() });
const keyParams = z.object({ key: z.enum(SETTING_KEYS) });
const setBody = z.strictObject({
  organizationId: objectId(),
  facilityId: objectId().optional(),
  value: z.unknown(),
});

export function createSettingsRouter({ authMw, settings }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/security-policy', ...auth('settings.read'), (_req, res) =>
    ok(res, settings.securityPolicy()),
  );
  router.get('/', ...auth('settings.read'), validate({ query: scopeQuery }), async (req, res) => {
    ok(res, await settings.list(req.access, req.valid.query));
  });
  router.put(
    '/:key',
    ...auth('settings.update'),
    validate({ params: keyParams, body: setBody }),
    async (req, res) => {
      ok(res, await settings.set(req.access, req.valid.params.key, req.valid.body));
    },
  );
  router.delete(
    '/:key',
    ...auth('settings.update'),
    validate({ params: keyParams, query: scopeQuery }),
    async (req, res) => {
      ok(res, await settings.reset(req.access, req.valid.params.key, req.valid.query));
    },
  );
  return router;
}
