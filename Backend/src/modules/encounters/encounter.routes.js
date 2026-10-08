import { Router } from 'express';
import { validate, paginationMeta } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import { createRouteHelpers } from '../../core/http/route-helpers.js';
import {
  cancelBody,
  completeBody,
  consultationBody,
  directBody,
  idParams,
  listSchema,
  updateBody,
} from './encounter.schemas.js';
import {
  diagnosisBody,
  noteCreateBody,
  orderBody,
  prescriptionCreateBody,
  vitalsBody,
} from '../clinical/clinical.schemas.js';

/**
 * `/encounters` — the visit, its lifecycle actions and the clinical content attached to it (consultation, vitals,
 * diagnoses, notes, prescriptions, orders). Each clinical sub-resource keeps its OWN permission; the shared rules (404 when
 * invisible, 403 when forbidden, assigned-provider authorship, visit state) live in `clinical-context.js`.
 */
export function createEncounterRouter(container) {
  const { encounters, visits, vitals, diagnoses, notes, prescriptions, orders } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'encounters');
  const params = validate({ params: idParams });

  router.get(
    '/',
    ...auth('encounter.read'),
    readLimit,
    validate({ query: listSchema }),
    async (req, res) => {
      const { page, limit } = req.valid.query;
      const { items, total } = await encounters.list(req.access, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  router.post(
    '/',
    ...auth('encounter.create'),
    writeLimit,
    validate({ body: directBody }),
    async (req, res) => created(res, await visits.openDirect(req.access, req.valid.body)),
  );
  router.get('/:id', ...auth('encounter.read'), readLimit, params, async (req, res) =>
    ok(res, await encounters.get(req.access, req.valid.params.id)),
  );
  router.patch(
    '/:id',
    ...auth('encounter.update'),
    writeLimit,
    validate({ params: idParams, body: updateBody }),
    async (req, res) =>
      ok(res, await encounters.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post('/:id/start', ...auth('encounter.update'), writeLimit, params, async (req, res) =>
    ok(res, await visits.start(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/complete',
    ...auth('encounter.complete'),
    writeLimit,
    validate({ params: idParams, body: completeBody }),
    async (req, res) =>
      ok(res, await visits.complete(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/cancel',
    ...auth('encounter.update'),
    writeLimit,
    validate({ params: idParams, body: cancelBody }),
    async (req, res) =>
      ok(
        res,
        await visits.cancelVisit(req.access, req.valid.params.id, {
          ...req.valid.body,
          via: 'encounter',
        }),
      ),
  );

  // ---- consultation
  router.get('/:id/consultation', ...auth('clinical.read'), readLimit, params, async (req, res) =>
    ok(res, await encounters.getConsultation(req.access, req.valid.params.id)),
  );
  router.put(
    '/:id/consultation',
    ...auth('clinical.write'),
    writeLimit,
    validate({ params: idParams, body: consultationBody }),
    async (req, res) =>
      ok(res, await encounters.saveConsultation(req.access, req.valid.params.id, req.valid.body)),
  );

  // ---- attached clinical content
  router.get('/:id/vitals', ...auth('vitals.read'), readLimit, params, async (req, res) =>
    ok(res, await vitals.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/vitals',
    ...auth('vitals.write'),
    writeLimit,
    validate({ params: idParams, body: vitalsBody }),
    async (req, res) =>
      created(res, await vitals.record(req.access, req.valid.params.id, req.valid.body)),
  );
  router.get('/:id/diagnoses', ...auth('diagnosis.read'), readLimit, params, async (req, res) =>
    ok(res, await diagnoses.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/diagnoses',
    ...auth('diagnosis.write'),
    writeLimit,
    validate({ params: idParams, body: diagnosisBody }),
    async (req, res) =>
      created(res, await diagnoses.add(req.access, req.valid.params.id, req.valid.body)),
  );
  router.get('/:id/notes', ...auth('clinical.read'), readLimit, params, async (req, res) =>
    ok(res, await notes.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/notes',
    ...auth('clinical.write'),
    writeLimit,
    validate({ params: idParams, body: noteCreateBody }),
    async (req, res) =>
      created(res, await notes.create(req.access, req.valid.params.id, req.valid.body)),
  );
  router.get(
    '/:id/prescriptions',
    ...auth('prescription.read'),
    readLimit,
    params,
    async (req, res) => ok(res, await prescriptions.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/prescriptions',
    ...auth('prescription.write'),
    writeLimit,
    validate({ params: idParams, body: prescriptionCreateBody }),
    async (req, res) =>
      created(res, await prescriptions.create(req.access, req.valid.params.id, req.valid.body)),
  );
  router.get('/:id/orders', ...auth('clinical.order.read'), readLimit, params, async (req, res) =>
    ok(res, await orders.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/orders',
    ...auth('clinical.order.create'),
    writeLimit,
    validate({ params: idParams, body: orderBody }),
    async (req, res) =>
      created(res, await orders.create(req.access, req.valid.params.id, req.valid.body)),
  );
  return router;
}
