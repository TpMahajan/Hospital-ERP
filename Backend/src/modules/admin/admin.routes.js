import { Router } from 'express';
import { ok } from '../../core/http/response.js';

const OVERVIEW_PERMISSIONS = [
  'organization.read',
  'facility.read',
  'department.read',
  'user.read',
  'role.read',
  'audit.read',
  'session.read',
];

export function createAdminRouter({ authMw, admin }) {
  const router = Router();
  router.get(
    '/summary',
    authMw.authenticate(),
    authMw.requirePermission(...OVERVIEW_PERMISSIONS),
    async (req, res) => {
      ok(res, await admin.summary(req.access));
    },
  );
  return router;
}
