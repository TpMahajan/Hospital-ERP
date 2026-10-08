import { Router } from 'express';
import { z } from 'zod';
import { AUDIT_EVENT_NAMES, AUDIT_OUTCOMES } from '@hospital-erp/shared';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { between } from '../../core/db/query.js';

const query = listQuery({
  sortable: ['createdAt', 'event'],
  defaultSort: '-createdAt',
  filters: {
    event: z.enum(AUDIT_EVENT_NAMES).optional(),
    category: z.enum(['security', 'administration', 'data']).optional(),
    outcome: z.enum(AUDIT_OUTCOMES).optional(),
    actorUserId: objectId().optional(),
    targetType: z.string().trim().max(60).optional(),
    targetId: z.string().trim().max(64).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  },
});

export function createAuditRouter({ authMw, audit }) {
  const router = Router();

  router.get(
    '/logs',
    authMw.authenticate(),
    authMw.requirePermission('audit.read'),
    validate({ query }),
    async (req, res) => {
      const {
        page,
        limit,
        sort,
        event,
        category,
        outcome,
        actorUserId,
        targetType,
        targetId,
        from,
        to,
      } = req.valid.query;
      const user = {};
      if (event) user.event = event;
      if (category) user.category = category;
      if (outcome) user.outcome = outcome;
      if (actorUserId) user['actor.userId'] = actorUserId;
      if (targetType) user['target.type'] = targetType;
      if (targetId) user['target.id'] = targetId;
      if (from || to) user.createdAt = between(from, to);

      // The authorization scope is ANDed in, so no user filter can widen it.
      const filter = { $and: [scopeFilter(req.access, 'audit.read'), user] };
      const { items, total } = await audit.list({ filter, sort, page, limit });
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );

  return router;
}
