import { Router } from 'express';
import { z } from 'zod';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';

const listSchema = listQuery({
  sortable: ['lastUsedAt', 'createdAt', 'expiresAt'],
  defaultSort: '-lastUsedAt',
  filters: {
    userId: objectId().optional(),
    status: z.enum(['active', 'revoked']).default('active'),
  },
});

export function createSessionAdminRouter({ authMw, sessions }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/', ...auth('session.read'), validate({ query: listSchema }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const { items, total } = await sessions.list(req.access, req.valid.query);
    ok(res, items, paginationMeta({ page, limit, total }));
  });
  router.delete(
    '/:id',
    ...auth('session.revoke'),
    validate({ params: z.object({ id: objectId() }) }),
    async (req, res) => {
      ok(res, await sessions.revoke(req.access, req.valid.params.id));
    },
  );
  return router;
}
