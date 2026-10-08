import { Router } from 'express';
import { validate, paginationMeta } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import { createRouteHelpers } from '../../core/http/route-helpers.js';
import {
  availabilityQuery,
  blockCreateBody,
  blockListQuery,
  idParams,
  placesQuery,
  providerQuery,
  scheduleCreateBody,
  scheduleListSchema,
  scheduleStatusBody,
  scheduleUpdateBody,
} from './schedule.schemas.js';

/** `/schedules`, `/providers`, `/availability` — provider working patterns and the slots computed from them. */
export function createScheduleRouter(container) {
  const { schedules, providers, availability, placement, authMw } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'schedule');

  router.get(
    '/places',
    authMw.authenticate(),
    readLimit,
    validate({ query: placesQuery }),
    async (req, res) => ok(res, await placement.myPlaces(req.access, req.valid.query.permission)),
  );
  router.get(
    '/providers',
    ...auth('schedule.read'),
    readLimit,
    validate({ query: providerQuery }),
    async (req, res) => {
      const q = req.valid.query;
      ok(
        res,
        await providers.list(req.access, 'schedule.read', {
          facilityId: q.facilityId,
          departmentId: q.departmentId,
          q: q.q,
          scheduledOnly: q.scheduledOnly === 'true',
        }),
      );
    },
  );
  router.get(
    '/availability',
    ...auth('schedule.read'),
    readLimit,
    validate({ query: availabilityQuery }),
    async (req, res) => ok(res, await availability.availability(req.access, req.valid.query)),
  );

  router.get(
    '/blocks',
    ...auth('schedule.read'),
    readLimit,
    validate({ query: blockListQuery }),
    async (req, res) => {
      const { page, limit } = req.valid.query;
      const { items, total } = await schedules.listBlocks(req.access, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  router.post(
    '/blocks',
    ...auth('schedule.manage'),
    writeLimit,
    validate({ body: blockCreateBody }),
    async (req, res) => created(res, await schedules.createBlocks(req.access, req.valid.body)),
  );
  router.delete(
    '/blocks/:id',
    ...auth('schedule.manage'),
    writeLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await schedules.removeBlock(req.access, req.valid.params.id)),
  );

  router.get(
    '/',
    ...auth('schedule.read'),
    readLimit,
    validate({ query: scheduleListSchema }),
    async (req, res) => {
      const { page, limit } = req.valid.query;
      const { items, total } = await schedules.list(req.access, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  router.post(
    '/',
    ...auth('schedule.manage'),
    writeLimit,
    validate({ body: scheduleCreateBody }),
    async (req, res) => created(res, await schedules.create(req.access, req.valid.body)),
  );
  router.get(
    '/:id',
    ...auth('schedule.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await schedules.get(req.access, req.valid.params.id)),
  );
  router.patch(
    '/:id',
    ...auth('schedule.manage'),
    writeLimit,
    validate({ params: idParams, body: scheduleUpdateBody }),
    async (req, res) =>
      ok(res, await schedules.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/status',
    ...auth('schedule.manage'),
    writeLimit,
    validate({ params: idParams, body: scheduleStatusBody }),
    async (req, res) =>
      ok(res, await schedules.setStatus(req.access, req.valid.params.id, req.valid.body)),
  );
  return router;
}
