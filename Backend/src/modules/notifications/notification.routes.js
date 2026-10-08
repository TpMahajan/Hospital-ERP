import { Router } from 'express';
import { z } from 'zod';
import { validate, objectId, paginationMeta } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  unreadOnly: z.enum(['true', 'false']).optional(),
});

/** `/api/v1/notifications` — the caller's own inbox. No route takes a user id. */
export function createNotificationRouter({ authMw, notifications }) {
  const router = Router();
  const auth = () => [authMw.authenticate(), authMw.requirePermission('notification.read')];

  router.get('/', ...auth(), validate({ query: listQuery }), async (req, res) => {
    const { page, limit, unreadOnly } = req.valid.query;
    const { items, total, unread } = await notifications.list(req.auth.userId, {
      page,
      limit,
      unreadOnly: unreadOnly === 'true',
    });
    ok(res, items, { ...paginationMeta({ page, limit, total }), unread });
  });
  router.post('/read-all', ...auth(), async (req, res) =>
    ok(res, await notifications.markAllRead(req.auth.userId)),
  );
  router.post(
    '/:id/read',
    ...auth(),
    validate({ params: z.object({ id: objectId() }) }),
    async (req, res) => ok(res, await notifications.markRead(req.auth.userId, req.valid.params.id)),
  );
  return router;
}
