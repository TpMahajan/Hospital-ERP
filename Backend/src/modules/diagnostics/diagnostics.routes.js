import express, { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../core/errors/app-error.js';
import { validate, paginationMeta } from '../../core/http/validate.js';
import { created, noContent, ok } from '../../core/http/response.js';
import { createRouteHelpers } from '../../core/http/route-helpers.js';
import { rateLimit } from '../../core/security/rate-limit.js';
import {
  attachmentParams,
  catalogCreate,
  catalogListQuery,
  catalogPatch,
  catalogStatusBody,
  collectBody,
  completeStudyBody,
  dashboardQuery,
  idParams,
  itemParams,
  lookupBody,
  lookupOrgBody,
  lookupParams,
  lookupQuery,
  orderListQuery,
  orderPatch,
  patientDiagnosticsQuery,
  patientParams,
  placeOrderBody,
  reasonBody,
  rescheduleBody,
  reportAmendBody,
  reportSaveBody,
  resultAmendBody,
  resultQueueQuery,
  resultSaveBody,
  resultsInboxQuery,
  reviewBody,
  revisionBody,
  scheduleBody,
  selfListQuery,
  specimenListQuery,
  specimenRejectBody,
  studyListQuery,
  summaryQuery,
  uploadQuery,
  workOrderListQuery,
} from './diagnostics.schemas.js';

const noBody = z.strictObject({});

/**
 * `/diagnostics` — the catalog, lookups, orders (ordering side), the doctor's results inbox and review, the patient's
 * diagnostic history and attachments. Route-level permission gates are UX-level "holds this anywhere"; every handler
 * authorizes against the record's own scope again.
 */
export function createDiagnosticsRouter(container) {
  const {
    diagnosticCatalog,
    diagnosticLookups,
    diagnosticOrders,
    diagnosticReviews,
    diagnosticAttachments,
    config,
    rateLimitStore,
  } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'diagnostics');
  const uploadLimit = rateLimit({
    store: rateLimitStore,
    name: 'diagnostics-upload',
    max: Math.max(10, Math.floor(config.rateLimit.max / 10)),
    windowSeconds: config.rateLimit.windowSeconds,
    enabled: config.rateLimit.enabled,
  });
  const ANY_ORDER = ['diagnostic.order.read', 'lab.read', 'radiology.read'];
  const ANY_CATALOG = ['diagnostic.catalog.read'];

  // ---- lookups (specimen types, rejection reasons, modalities)
  router.get(
    '/lookups',
    ...auth(...ANY_CATALOG),
    readLimit,
    validate({ query: lookupQuery }),
    async (req, res) => {
      const organizationId = diagnosticCatalog.organizationOf(
        req.access,
        'diagnostic.catalog.read',
        req.valid.query.organizationId,
      );
      ok(res, await diagnosticLookups.list(req.access, organizationId, req.valid.query));
    },
  );
  router.put(
    '/lookups/:kind/:code',
    ...auth('diagnostic.catalog.manage'),
    writeLimit,
    validate({
      params: lookupParams,
      body: lookupBody.extend({ organizationId: lookupOrgBody.shape.organizationId }),
    }),
    async (req, res) => {
      const { organizationId, ...body } = req.valid.body;
      const org = diagnosticCatalog.organizationOf(
        req.access,
        'diagnostic.catalog.manage',
        organizationId,
      );
      ok(
        res,
        await diagnosticLookups.upsert(
          req.access,
          org,
          req.valid.params.kind,
          req.valid.params.code,
          body,
        ),
      );
    },
  );

  // ---- catalog
  router.get(
    '/catalog',
    ...auth(...ANY_CATALOG),
    readLimit,
    validate({ query: catalogListQuery }),
    async (req, res) => {
      const { items, total } = await diagnosticCatalog.list(req.access, req.valid.query);
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/catalog/:id',
    ...auth(...ANY_CATALOG),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await diagnosticCatalog.get(req.access, req.valid.params.id)),
  );
  router.post(
    '/catalog',
    ...auth('diagnostic.catalog.manage'),
    writeLimit,
    validate({ body: catalogCreate }),
    async (req, res) => created(res, await diagnosticCatalog.create(req.access, req.valid.body)),
  );
  router.patch(
    '/catalog/:id',
    ...auth('diagnostic.catalog.manage'),
    writeLimit,
    validate({ params: idParams, body: catalogPatch }),
    async (req, res) =>
      ok(res, await diagnosticCatalog.update(req.access, req.valid.params.id, req.valid.body)),
  );
  for (const [action, to] of [
    ['deactivate', 'inactive'],
    ['activate', 'active'],
  ])
    router.post(
      `/catalog/:id/${action}`,
      ...auth('diagnostic.catalog.manage'),
      writeLimit,
      validate({ params: idParams, body: catalogStatusBody }),
      async (req, res) =>
        ok(
          res,
          await diagnosticCatalog.setStatus(
            req.access,
            req.valid.params.id,
            to,
            req.valid.body.reason,
          ),
        ),
    );

  // ---- orders (ordering side)
  router.get(
    '/orders',
    ...auth('diagnostic.order.read'),
    readLimit,
    validate({ query: orderListQuery }),
    async (req, res) => {
      const { items, total } = await diagnosticOrders.list(req.access, req.valid.query);
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.post(
    '/orders',
    ...auth('diagnostic.order.create'),
    writeLimit,
    validate({ body: placeOrderBody }),
    async (req, res) => created(res, await diagnosticOrders.place(req.access, req.valid.body)),
  );
  router.get(
    '/orders/:id',
    ...auth(...ANY_ORDER),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await diagnosticOrders.get(req.access, req.valid.params.id)),
  );
  router.patch(
    '/orders/:id',
    ...auth('diagnostic.order.update'),
    writeLimit,
    validate({ params: idParams, body: orderPatch }),
    async (req, res) =>
      ok(res, await diagnosticOrders.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/orders/:id/cancel',
    ...auth('diagnostic.order.cancel'),
    writeLimit,
    validate({ params: idParams, body: reasonBody }),
    async (req, res) =>
      ok(res, await diagnosticOrders.cancel(req.access, req.valid.params.id, req.valid.body)),
  );

  // ---- attachments (bytes in object storage; metadata in MongoDB; access by short-lived signed URL)
  router.get(
    '/orders/:id/attachments',
    ...auth(...ANY_ORDER),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await diagnosticAttachments.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/orders/:id/attachments',
    ...auth('lab.result.write', 'radiology.report.write'),
    uploadLimit,
    validate({ params: idParams, query: uploadQuery }),
    // Raw bytes: the Content-Type is the declared type (re-verified by magic bytes, never trusted).
    express.raw({ type: () => true, limit: config.storage.maxFileBytes }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0)
        throw new AppError('VALIDATION_ERROR', {
          details: [
            { path: 'file', message: 'Send the file as the request body', code: 'invalid_file' },
          ],
        });
      const { filename, itemId, title, patientVisible } = req.valid.query;
      created(
        res,
        await diagnosticAttachments.upload(req.access, req.valid.params.id, {
          buffer: req.body,
          filename,
          contentType: req.get('content-type'),
          itemId,
          title,
          patientVisible,
        }),
      );
    },
  );
  router.get(
    '/orders/:id/attachments/:attachmentId/url',
    ...auth(...ANY_ORDER),
    readLimit,
    validate({ params: attachmentParams }),
    async (req, res) =>
      ok(
        res,
        await diagnosticAttachments.accessUrl(
          req.access,
          req.valid.params.id,
          req.valid.params.attachmentId,
        ),
      ),
  );
  router.delete(
    '/orders/:id/attachments/:attachmentId',
    ...auth(
      'lab.result.write',
      'radiology.report.write',
      'lab.result.verify',
      'radiology.report.verify',
    ),
    writeLimit,
    validate({ params: attachmentParams, body: reasonBody }),
    async (req, res) => {
      await diagnosticAttachments.remove(
        req.access,
        req.valid.params.id,
        req.valid.params.attachmentId,
        req.valid.body.reason,
      );
      noContent(res);
    },
  );

  // ---- doctor: results inbox, summary, review
  router.get(
    '/results',
    ...auth('diagnostic.order.read', 'diagnostic.result.read'),
    readLimit,
    validate({ query: resultsInboxQuery }),
    async (req, res) => {
      const { items, total } = await diagnosticReviews.inbox(req.access, req.valid.query);
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/results/summary',
    ...auth('diagnostic.order.read', 'diagnostic.result.read'),
    readLimit,
    validate({ query: summaryQuery }),
    async (req, res) => ok(res, await diagnosticReviews.summary(req.access, req.valid.query)),
  );
  router.post(
    '/reviews',
    ...auth('diagnostic.result.review'),
    writeLimit,
    validate({ body: reviewBody }),
    async (req, res) => ok(res, await diagnosticReviews.review(req.access, req.valid.body)),
  );

  // ---- the patient's diagnostics (staff view)
  router.get(
    '/patients/:patientId',
    ...auth('diagnostic.order.read'),
    readLimit,
    validate({ params: patientParams, query: patientDiagnosticsQuery }),
    async (req, res) => {
      const out = await diagnosticReviews.patientDiagnostics(
        req.access,
        req.valid.params.patientId,
        req.valid.query,
      );
      ok(
        res,
        out,
        paginationMeta({
          page: req.valid.query.page,
          limit: req.valid.query.limit,
          total: out.total,
        }),
      );
    },
  );
  return router;
}

/** `/laboratory` — the performing side: worklists, specimens, result entry, verification, amendment, reports. */
export function createLaboratoryRouter(container) {
  const { diagnosticOrders, lab } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'laboratory');
  const READ = ['lab.read'];
  const WORK = ['lab.result.write', 'lab.result.verify', 'lab.result.amend'];

  router.get(
    '/dashboard',
    ...auth(...READ),
    readLimit,
    validate({ query: dashboardQuery }),
    async (req, res) => ok(res, await lab.dashboard(req.access, req.valid.query.facilityId)),
  );
  router.get(
    '/orders',
    ...auth(...READ),
    readLimit,
    validate({ query: workOrderListQuery }),
    async (req, res) => {
      const { items, total } = await diagnosticOrders.listForPerforming(
        req.access,
        'laboratory',
        req.valid.query,
      );
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/orders/:id',
    ...auth(...READ),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await diagnosticOrders.get(req.access, req.valid.params.id)),
  );
  router.post(
    '/orders/:id/accept',
    ...auth('lab.manage'),
    writeLimit,
    validate({ params: idParams, body: noBody }),
    async (req, res) => ok(res, await diagnosticOrders.accept(req.access, req.valid.params.id)),
  );
  router.post(
    '/orders/:id/reject',
    ...auth('lab.manage'),
    writeLimit,
    validate({ params: idParams, body: reasonBody }),
    async (req, res) =>
      ok(res, await diagnosticOrders.reject(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/orders/:id/specimens',
    ...auth('lab.collect'),
    writeLimit,
    validate({ params: idParams, body: collectBody }),
    async (req, res) =>
      created(res, await lab.collect(req.access, req.valid.params.id, req.valid.body)),
  );
  router.get(
    '/orders/:id/report',
    ...auth('lab.report.read', 'diagnostic.result.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await lab.report(req.access, req.valid.params.id)),
  );

  // specimens
  router.get(
    '/specimens',
    ...auth(...READ),
    readLimit,
    validate({ query: specimenListQuery }),
    async (req, res) => {
      const { items, total } = await lab.listSpecimens(req.access, req.valid.query);
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/specimens/:id',
    ...auth(...READ),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await lab.getSpecimen(req.access, req.valid.params.id)),
  );
  router.get(
    '/specimens/:id/label',
    ...auth(...READ),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await lab.label(req.access, req.valid.params.id)),
  );
  router.post(
    '/specimens/:id/receive',
    ...auth('lab.manage'),
    writeLimit,
    validate({ params: idParams, body: noBody }),
    async (req, res) => ok(res, await lab.receive(req.access, req.valid.params.id)),
  );
  router.post(
    '/specimens/:id/process',
    ...auth('lab.manage'),
    writeLimit,
    validate({ params: idParams, body: noBody }),
    async (req, res) => ok(res, await lab.startProcessing(req.access, req.valid.params.id)),
  );
  router.post(
    '/specimens/:id/reject',
    ...auth('lab.manage'),
    writeLimit,
    validate({ params: idParams, body: specimenRejectBody }),
    async (req, res) =>
      ok(res, await lab.rejectSpecimen(req.access, req.valid.params.id, req.valid.body)),
  );

  // results
  router.get(
    '/results',
    ...auth(...WORK),
    readLimit,
    validate({ query: resultQueueQuery }),
    async (req, res) => {
      const { items, total } = await lab.resultQueue(req.access, req.valid.query);
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/orders/:id/items/:itemId/result',
    ...auth(...WORK),
    readLimit,
    validate({ params: itemParams }),
    async (req, res) =>
      ok(res, await lab.getResult(req.access, req.valid.params.id, req.valid.params.itemId)),
  );
  router.put(
    '/orders/:id/items/:itemId/result',
    ...auth('lab.result.write'),
    writeLimit,
    validate({ params: itemParams, body: resultSaveBody }),
    async (req, res) =>
      ok(
        res,
        await lab.saveResult(
          req.access,
          req.valid.params.id,
          req.valid.params.itemId,
          req.valid.body,
        ),
      ),
  );
  router.post(
    '/orders/:id/items/:itemId/result/submit',
    ...auth('lab.result.write'),
    writeLimit,
    validate({ params: itemParams, body: revisionBody }),
    async (req, res) =>
      ok(
        res,
        await lab.submitResult(
          req.access,
          req.valid.params.id,
          req.valid.params.itemId,
          req.valid.body,
        ),
      ),
  );
  router.post(
    '/orders/:id/items/:itemId/result/return',
    ...auth('lab.result.verify'),
    writeLimit,
    validate({ params: itemParams, body: reasonBody }),
    async (req, res) =>
      ok(
        res,
        await lab.returnResult(
          req.access,
          req.valid.params.id,
          req.valid.params.itemId,
          req.valid.body,
        ),
      ),
  );
  router.post(
    '/orders/:id/items/:itemId/result/verify',
    ...auth('lab.result.verify'),
    writeLimit,
    validate({ params: itemParams, body: revisionBody }),
    async (req, res) =>
      ok(
        res,
        await lab.verifyResult(
          req.access,
          req.valid.params.id,
          req.valid.params.itemId,
          req.valid.body,
        ),
      ),
  );
  router.post(
    '/orders/:id/items/:itemId/result/amend',
    ...auth('lab.result.amend'),
    writeLimit,
    validate({ params: itemParams, body: resultAmendBody }),
    async (req, res) =>
      ok(
        res,
        await lab.amendResult(
          req.access,
          req.valid.params.id,
          req.valid.params.itemId,
          req.valid.body,
        ),
      ),
  );
  router.get(
    '/orders/:id/items/:itemId/result/history',
    ...auth('lab.result.write', 'lab.result.verify', 'lab.result.amend', 'diagnostic.result.read'),
    readLimit,
    validate({ params: itemParams }),
    async (req, res) =>
      ok(
        res,
        await lab.resultHistory(req.access, req.valid.params.id, req.valid.params.itemId, {
          visibility: (o) => diagnosticOrders.contentVisibility(req.access, o),
        }),
      ),
  );
  return router;
}

/** `/radiology` — the performing side: worklists, scheduling, studies, reporting, verification, amendment. */
export function createRadiologyRouter(container) {
  const { diagnosticOrders, radiology } = container;
  const router = Router();
  const { auth, readLimit, writeLimit } = createRouteHelpers(container, 'radiology');
  const READ = ['radiology.read'];

  router.get(
    '/dashboard',
    ...auth(...READ),
    readLimit,
    validate({ query: dashboardQuery }),
    async (req, res) => ok(res, await radiology.dashboard(req.access, req.valid.query.facilityId)),
  );
  router.get(
    '/orders',
    ...auth(...READ),
    readLimit,
    validate({ query: workOrderListQuery }),
    async (req, res) => {
      const { items, total } = await diagnosticOrders.listForPerforming(
        req.access,
        'radiology',
        req.valid.query,
      );
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/orders/:id',
    ...auth(...READ),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await diagnosticOrders.get(req.access, req.valid.params.id)),
  );
  router.post(
    '/orders/:id/accept',
    ...auth('radiology.manage'),
    writeLimit,
    validate({ params: idParams, body: noBody }),
    async (req, res) => ok(res, await diagnosticOrders.accept(req.access, req.valid.params.id)),
  );
  router.post(
    '/orders/:id/reject',
    ...auth('radiology.manage'),
    writeLimit,
    validate({ params: idParams, body: reasonBody }),
    async (req, res) =>
      ok(res, await diagnosticOrders.reject(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/orders/:id/items/:itemId/schedule',
    ...auth('radiology.manage'),
    writeLimit,
    validate({ params: itemParams, body: scheduleBody }),
    async (req, res) =>
      created(
        res,
        await radiology.schedule(
          req.access,
          req.valid.params.id,
          req.valid.params.itemId,
          req.valid.body,
        ),
      ),
  );

  router.get(
    '/studies',
    ...auth(...READ),
    readLimit,
    validate({ query: studyListQuery }),
    async (req, res) => {
      const { items, total } = await radiology.listStudies(req.access, req.valid.query);
      ok(
        res,
        items,
        paginationMeta({ page: req.valid.query.page, limit: req.valid.query.limit, total }),
      );
    },
  );
  router.get(
    '/studies/:id',
    ...auth('radiology.read', 'diagnostic.result.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await radiology.getStudy(req.access, req.valid.params.id)),
  );
  router.post(
    '/studies/:id/reschedule',
    ...auth('radiology.manage'),
    writeLimit,
    validate({ params: idParams, body: rescheduleBody }),
    async (req, res) =>
      ok(res, await radiology.reschedule(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/studies/:id/start',
    ...auth('radiology.study.write'),
    writeLimit,
    validate({ params: idParams, body: noBody }),
    async (req, res) => ok(res, await radiology.start(req.access, req.valid.params.id)),
  );
  router.post(
    '/studies/:id/complete',
    ...auth('radiology.study.write'),
    writeLimit,
    validate({ params: idParams, body: completeStudyBody }),
    async (req, res) =>
      ok(res, await radiology.complete(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/studies/:id/cancel',
    ...auth('radiology.manage'),
    writeLimit,
    validate({ params: idParams, body: reasonBody }),
    async (req, res) =>
      ok(res, await radiology.cancelStudy(req.access, req.valid.params.id, req.valid.body)),
  );

  // report
  router.put(
    '/studies/:id/report',
    ...auth('radiology.report.write'),
    writeLimit,
    validate({ params: idParams, body: reportSaveBody }),
    async (req, res) =>
      ok(res, await radiology.saveReport(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/studies/:id/report/submit',
    ...auth('radiology.report.write'),
    writeLimit,
    validate({ params: idParams, body: revisionBody }),
    async (req, res) =>
      ok(res, await radiology.submitReport(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/studies/:id/report/return',
    ...auth('radiology.report.verify'),
    writeLimit,
    validate({ params: idParams, body: reasonBody }),
    async (req, res) =>
      ok(res, await radiology.returnReport(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/studies/:id/report/verify',
    ...auth('radiology.report.verify'),
    writeLimit,
    validate({ params: idParams, body: revisionBody }),
    async (req, res) =>
      ok(res, await radiology.verifyReport(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/studies/:id/report/amend',
    ...auth('radiology.report.amend'),
    writeLimit,
    validate({ params: idParams, body: reportAmendBody }),
    async (req, res) =>
      ok(res, await radiology.amendReport(req.access, req.valid.params.id, req.valid.body)),
  );
  router.get(
    '/studies/:id/report/history',
    ...auth('radiology.read', 'diagnostic.result.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await radiology.reportHistory(req.access, req.valid.params.id)),
  );
  return router;
}

/** `/me/diagnostics` — the signed-in patient's own orders and released results. No route takes a patient id. */
export function createMeDiagnosticsRouter(container) {
  const { diagnosticReviews, patientSelf } = container;
  const router = Router();
  const { auth, readLimit } = createRouteHelpers(container, 'me-diagnostics');

  router.get(
    '/diagnostics',
    ...auth('self.diagnostic.read'),
    readLimit,
    validate({ query: selfListQuery }),
    async (req, res) => {
      const patient = await patientSelf.resolve(req.auth);
      const { page, limit } = req.valid.query;
      const { items, total } = await diagnosticReviews.selfList(patient, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );
  router.get(
    '/diagnostics/:id',
    ...auth('self.diagnostic.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => {
      const patient = await patientSelf.resolve(req.auth);
      ok(res, await diagnosticReviews.selfGet(patient, req.valid.params.id));
    },
  );
  router.get(
    '/diagnostics/:id/documents/:attachmentId/url',
    ...auth('self.diagnostic.read'),
    readLimit,
    validate({ params: attachmentParams }),
    async (req, res) => {
      const patient = await patientSelf.resolve(req.auth);
      ok(
        res,
        await diagnosticReviews.selfAttachmentUrl(
          patient,
          req.valid.params.id,
          req.valid.params.attachmentId,
        ),
      );
    },
  );
  return router;
}
