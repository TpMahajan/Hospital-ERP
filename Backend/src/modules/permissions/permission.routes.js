import { Router } from 'express';
import { z } from 'zod';
import { Permission } from '../rbac/rbac.models.js';
import { validate, listQuery, paginationMeta } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';
import { PERMISSION_CODES } from '@hospital-erp/shared';
import { notFound } from '../../core/errors/app-error.js';
import { startsWithText } from '../../core/db/query.js';

const query = listQuery({
  sortable: ['code', 'domain', 'phase'],
  defaultSort: 'code',
  filters: {
    domain: z.string().trim().max(40).optional(),
    status: z.enum(['active', 'planned', 'deprecated']).optional(),
  },
});

// Repository: the permission catalog is small, read-only and not scope-restricted.
const permissionRepository = {
  async list({ filter, sort, page, limit }) {
    const [items, total] = await Promise.all([
      Permission.find(filter)
        .sort(Object.fromEntries(sort))
        .skip((page - 1) * limit)
        .limit(limit),
      Permission.countDocuments(filter),
    ]);
    return { items, total };
  },
};

export function createPermissionRouter({ authMw, roles }) {
  const router = Router();

  router.get(
    '/',
    authMw.authenticate(),
    authMw.requirePermission('permission.read'),
    validate({ query }),
    async (req, res) => {
      const { page, limit, sort, q, domain, status } = req.valid.query;
      const filter = {};
      if (domain) filter.domain = domain;
      if (status) filter.status = status;
      if (q) filter.code = startsWithText(q);
      const { items, total } = await permissionRepository.list({ filter, sort, page, limit });
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );

  // One permission plus the roles (visible to the caller) that hold it — the "who has this?" view.
  router.get(
    '/:code',
    authMw.authenticate(),
    authMw.requirePermission('permission.read'),
    validate({ params: z.object({ code: z.enum(PERMISSION_CODES) }) }),
    async (req, res) => {
      const permission = await Permission.findOne({ code: req.valid.params.code });
      if (!permission) throw notFound('Permission not found');
      ok(res, { ...permission.toJSON(), roles: await roles.holders(req.access, permission.code) });
    },
  );

  return router;
}
