import { Router } from 'express';
import { validate } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import { createRouteHelpers } from '../../core/http/route-helpers.js';
import {
  boardQuery,
  callNextBody,
  cancelBody,
  idParams,
  priorityBody,
  reassignBody,
  skipBody,
  summaryQuery,
  walkInBody,
} from './opd.schemas.js';

/** `/opd` — walk-in registration, the queue board and the queue actions. */
export function createOpdRouter(container) {
  const { visits } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'opd');

  router.get(
    '/queue',
    ...auth('queue.read'),
    readLimit,
    validate({ query: boardQuery }),
    async (req, res) => ok(res, await visits.board(req.access, req.valid.query)),
  );
  router.get(
    '/summary',
    ...auth('queue.read'),
    readLimit,
    validate({ query: summaryQuery }),
    async (req, res) => ok(res, await visits.summary(req.access, req.valid.query)),
  );
  router.post(
    '/walk-in',
    ...auth('opd.register'),
    writeLimit,
    validate({ body: walkInBody }),
    async (req, res) => created(res, await visits.registerWalkIn(req.access, req.valid.body)),
  );
  router.post(
    '/queue/call-next',
    ...auth('queue.manage'),
    writeLimit,
    validate({ body: callNextBody }),
    async (req, res) => ok(res, await visits.callNext(req.access, req.valid.body)),
  );
  const action = (path, perm, schema, run) =>
    router.post(
      `/queue/:id/${path}`,
      ...auth(perm),
      writeLimit,
      validate({ params: idParams, ...(schema ? { body: schema } : {}) }),
      async (req, res) => ok(res, await run(req)),
    );
  action('call', 'queue.manage', null, (req) => visits.call(req.access, req.valid.params.id));
  action('skip', 'queue.manage', skipBody, (req) =>
    visits.skip(req.access, req.valid.params.id, req.valid.body),
  );
  action('requeue', 'queue.manage', null, (req) => visits.requeue(req.access, req.valid.params.id));
  action('priority', 'queue.manage', priorityBody, (req) =>
    visits.setPriority(req.access, req.valid.params.id, req.valid.body),
  );
  action('reassign', 'queue.manage', reassignBody, (req) =>
    visits.reassign(req.access, req.valid.params.id, req.valid.body),
  );
  action('cancel', 'queue.manage', cancelBody, (req) =>
    visits.cancelFromQueue(req.access, req.valid.params.id, req.valid.body),
  );
  return router;
}
