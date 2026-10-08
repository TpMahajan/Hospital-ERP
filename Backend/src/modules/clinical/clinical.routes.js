import { Router } from 'express';
import { validate } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';
import { createRouteHelpers } from '../../core/http/route-helpers.js';
import {
  diagnosisPatch,
  idParams,
  noteAmendBody,
  noteFinalizeBody,
  notePatch,
  orderCancelBody,
  patientParams,
  prescriptionCancelBody,
  prescriptionPatch,
  prescriptionRevisionBody,
  trendQuery,
  voidBody,
} from './clinical.schemas.js';

/**
 * `/clinical` — operations on a single clinical record by id (the record's own place decides access, never a client-supplied
 * scope) and the patient-level clinical overview.
 */
export function createClinicalRouter(container) {
  const { vitals, diagnoses, notes, prescriptions, orders, clinicalSummary } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'clinical');
  const withId = (schema) => validate({ params: idParams, ...(schema ? { body: schema } : {}) });

  router.get(
    '/patients/:patientId/summary',
    ...auth('encounter.read'),
    readLimit,
    validate({ params: patientParams }),
    async (req, res) =>
      ok(res, await clinicalSummary.summary(req.access, req.valid.params.patientId)),
  );
  router.get(
    '/patients/:patientId/vitals',
    ...auth('vitals.read'),
    readLimit,
    validate({ params: patientParams, query: trendQuery }),
    async (req, res) =>
      ok(res, await vitals.trend(req.access, req.valid.params.patientId, req.valid.query)),
  );

  router.post(
    '/vitals/:id/void',
    ...auth('vitals.write'),
    writeLimit,
    withId(voidBody),
    async (req, res) =>
      ok(res, await vitals.voidSet(req.access, req.valid.params.id, req.valid.body)),
  );

  router.patch(
    '/diagnoses/:id',
    ...auth('diagnosis.write'),
    writeLimit,
    withId(diagnosisPatch),
    async (req, res) =>
      ok(res, await diagnoses.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/diagnoses/:id/void',
    ...auth('diagnosis.write'),
    writeLimit,
    withId(voidBody),
    async (req, res) =>
      ok(res, await diagnoses.voidDiagnosis(req.access, req.valid.params.id, req.valid.body)),
  );

  router.patch(
    '/notes/:id',
    ...auth('clinical.write'),
    writeLimit,
    withId(notePatch),
    async (req, res) =>
      ok(res, await notes.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/notes/:id/finalize',
    ...auth('clinical.write'),
    writeLimit,
    withId(noteFinalizeBody),
    async (req, res) =>
      ok(res, await notes.finalize(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/notes/:id/amend',
    ...auth('clinical.write'),
    writeLimit,
    withId(noteAmendBody),
    async (req, res) => ok(res, await notes.amend(req.access, req.valid.params.id, req.valid.body)),
  );

  router.get(
    '/prescriptions/:id',
    ...auth('prescription.read'),
    readLimit,
    withId(),
    async (req, res) => ok(res, await prescriptions.get(req.access, req.valid.params.id)),
  );
  router.patch(
    '/prescriptions/:id',
    ...auth('prescription.write'),
    writeLimit,
    withId(prescriptionPatch),
    async (req, res) =>
      ok(res, await prescriptions.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/prescriptions/:id/issue',
    ...auth('prescription.write'),
    writeLimit,
    withId(prescriptionRevisionBody),
    async (req, res) =>
      ok(res, await prescriptions.issue(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/prescriptions/:id/cancel',
    ...auth('prescription.write'),
    writeLimit,
    withId(prescriptionCancelBody),
    async (req, res) =>
      ok(res, await prescriptions.cancel(req.access, req.valid.params.id, req.valid.body)),
  );

  router.post(
    '/orders/:id/cancel',
    ...auth('clinical.order.cancel'),
    writeLimit,
    withId(orderCancelBody),
    async (req, res) =>
      ok(res, await orders.cancel(req.access, req.valid.params.id, req.valid.body)),
  );
  return router;
}
