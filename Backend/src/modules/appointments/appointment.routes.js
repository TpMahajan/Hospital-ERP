import { Router } from 'express';
import { validate, paginationMeta } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import { createRouteHelpers } from '../../core/http/route-helpers.js';
import {
  bookBody,
  cancelBody,
  idParams,
  listSchema,
  rescheduleBody,
  updateBody,
  selfListSchema,
} from './appointment.schemas.js';
import { checkInBody } from '../opd/opd.schemas.js';

/** `/appointments` — booking, calendar, status actions and check-in. */
export function createAppointmentRouter(container) {
  const { appointments, visits } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'appointments');

  router.get(
    '/',
    ...auth('appointment.read'),
    readLimit,
    validate({ query: listSchema }),
    async (req, res) => {
      const { page, limit } = req.valid.query;
      const { items, total } = await appointments.list(req.access, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  router.get(
    '/calendar',
    ...auth('appointment.read'),
    readLimit,
    validate({ query: listSchema }),
    async (req, res) => {
      const { items, total, truncated } = await appointments.calendar(req.access, req.valid.query);
      ok(res, items, { total, truncated });
    },
  );
  router.post(
    '/',
    ...auth('appointment.create'),
    writeLimit,
    validate({ body: bookBody }),
    async (req, res) => created(res, await appointments.book(req.access, req.valid.body)),
  );
  router.get(
    '/:id',
    ...auth('appointment.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await appointments.get(req.access, req.valid.params.id)),
  );
  router.patch(
    '/:id',
    ...auth('appointment.update'),
    writeLimit,
    validate({ params: idParams, body: updateBody }),
    async (req, res) =>
      ok(res, await appointments.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/confirm',
    ...auth('appointment.update'),
    writeLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await appointments.confirm(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/cancel',
    ...auth('appointment.cancel'),
    writeLimit,
    validate({ params: idParams, body: cancelBody }),
    async (req, res) =>
      ok(res, await appointments.cancel(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/no-show',
    ...auth('appointment.manage'),
    writeLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await appointments.noShow(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/reschedule',
    ...auth('appointment.update'),
    writeLimit,
    validate({ params: idParams, body: rescheduleBody }),
    async (req, res) =>
      ok(res, await appointments.reschedule(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/check-in',
    ...auth('opd.checkin'),
    writeLimit,
    validate({ params: idParams, body: checkInBody }),
    async (req, res) =>
      created(res, await visits.checkIn(req.access, req.valid.params.id, req.valid.body)),
  );
  return router;
}

/**
 * `/me/appointments`, `/me/visits` — the signed-in patient's own appointments and visits. The patient is resolved from the
 * login on the server; no route takes a patient id, and ids in the URL are only looked up among the patient's own records.
 */
export function createMeAppointmentRouter(container) {
  const { appointments, patientSelf } = container;
  const router = Router();
  const { auth, readLimit } = createRouteHelpers(container, 'me-appointments');
  const paging = selfListSchema;

  router.get(
    '/appointments',
    ...auth('self.appointment.read'),
    readLimit,
    validate({ query: paging }),
    async (req, res) => {
      const patient = await patientSelf.resolve(req.auth);
      const { page, limit } = req.valid.query;
      const { items, total } = await appointments.selfList(
        patient,
        req.auth.userId,
        req.valid.query,
      );
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  router.get(
    '/appointments/:id',
    ...auth('self.appointment.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => {
      const patient = await patientSelf.resolve(req.auth);
      ok(res, await appointments.selfGet(patient, req.auth.userId, req.valid.params.id));
    },
  );
  router.get(
    '/visits',
    ...auth('self.record.read'),
    readLimit,
    validate({ query: paging }),
    async (req, res) => {
      const patient = await patientSelf.resolve(req.auth);
      const { page, limit } = req.valid.query;
      const { items, total } = await appointments.selfVisits(patient, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  return router;
}
