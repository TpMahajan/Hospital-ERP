import { Router } from 'express';
import express from 'express';
import { validate, paginationMeta } from '../../core/http/validate.js';
import { ok, created, noContent } from '../../core/http/response.js';
import { rateLimit } from '../../core/security/rate-limit.js';
import { AppError } from '../../core/errors/app-error.js';
import {
  associationBody,
  contactIn,
  contactParams,
  contactPatch,
  documentDeleteBody,
  documentParams,
  duplicateCheckBody,
  formOptionsQuery,
  idParams,
  identifierIn,
  identifierParams,
  insuranceBody,
  listSchema,
  medicalBody,
  mergeBody,
  portalBody,
  previewMergeBody,
  registerBody,
  statusBody,
  timelineQuery,
  updateBody,
  uploadQuery,
} from './patient.schemas.js';

/** Patient endpoints (`/api/v1/patients`). Every route: authentication → permission gate → validation → service (scope). */
export function createPatientRouter({
  authMw,
  patients,
  documents,
  timeline,
  merges,
  config,
  rateLimitStore,
}) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];
  const limiter = (name, max) =>
    rateLimit({
      store: rateLimitStore,
      name,
      max,
      windowSeconds: config.rateLimit.windowSeconds,
      enabled: config.rateLimit.enabled,
    });
  // Patient data is sensitive and searchable: tighter than the global limit, to blunt enumeration and bulk harvesting.
  const readLimit = limiter('patients-read', Math.max(30, Math.floor(config.rateLimit.max / 2)));
  const writeLimit = limiter('patients-write', Math.max(20, Math.floor(config.rateLimit.max / 4)));
  const uploadLimit = limiter(
    'patients-upload',
    Math.max(10, Math.floor(config.rateLimit.max / 10)),
  );

  router.get(
    '/',
    ...auth('patient.read'),
    readLimit,
    validate({ query: listSchema }),
    async (req, res) => {
      const { page, limit } = req.valid.query;
      const { items, total } = await patients.list(req.access, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );

  // ---- static paths before "/:id"
  router.get(
    '/form-options',
    ...auth('patient.create'),
    validate({ query: formOptionsQuery }),
    async (req, res) => ok(res, await patients.formOptions(req.access, req.valid.query)),
  );
  router.post(
    '/duplicate-check',
    ...auth('patient.create'),
    writeLimit,
    validate({ body: duplicateCheckBody }),
    async (req, res) => ok(res, await patients.duplicateCheck(req.access, req.valid.body)),
  );
  router.post(
    '/',
    ...auth('patient.create'),
    writeLimit,
    validate({ body: registerBody }),
    async (req, res) => {
      created(res, await patients.register(req.access, req.valid.body));
    },
  );

  router.get(
    '/:id',
    ...auth('patient.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => {
      ok(res, await patients.get(req.access, req.valid.params.id));
    },
  );
  router.patch(
    '/:id',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: idParams, body: updateBody }),
    async (req, res) =>
      ok(res, await patients.update(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/status',
    ...auth('patient.update', 'patient.archive'),
    writeLimit,
    validate({ params: idParams, body: statusBody }),
    async (req, res) =>
      ok(res, await patients.changeStatus(req.access, req.valid.params.id, req.valid.body)),
  );

  // ---- contacts (emergency contacts, guardians, attendants)
  router.get(
    '/:id/contacts',
    ...auth('patient.read'),
    validate({ params: idParams }),
    async (req, res) => ok(res, await patients.listContacts(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/contacts',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: idParams, body: contactIn }),
    async (req, res) =>
      created(res, await patients.addContact(req.access, req.valid.params.id, req.valid.body)),
  );
  router.patch(
    '/:id/contacts/:contactId',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: contactParams, body: contactPatch }),
    async (req, res) =>
      ok(
        res,
        await patients.updateContact(
          req.access,
          req.valid.params.id,
          req.valid.params.contactId,
          req.valid.body,
        ),
      ),
  );

  // ---- identifiers
  router.post(
    '/:id/identifiers',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: idParams, body: identifierIn }),
    async (req, res) =>
      created(res, await patients.addIdentifier(req.access, req.valid.params.id, req.valid.body)),
  );
  router.delete(
    '/:id/identifiers/:identifierId',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: identifierParams }),
    async (req, res) =>
      ok(
        res,
        await patients.deactivateIdentifier(
          req.access,
          req.valid.params.id,
          req.valid.params.identifierId,
        ),
      ),
  );

  // ---- medical profile & insurance references
  router.get(
    '/:id/medical-profile',
    ...auth('patient.read'),
    validate({ params: idParams }),
    async (req, res) => ok(res, await patients.getMedical(req.access, req.valid.params.id)),
  );
  router.put(
    '/:id/medical-profile',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: idParams, body: medicalBody }),
    async (req, res) =>
      ok(res, await patients.setMedical(req.access, req.valid.params.id, req.valid.body)),
  );
  router.put(
    '/:id/insurance',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: idParams, body: insuranceBody }),
    async (req, res) =>
      ok(
        res,
        await patients.setInsurance(req.access, req.valid.params.id, req.valid.body.insurance),
      ),
  );

  // ---- facility associations and the patient's own login
  router.post(
    '/:id/facilities',
    ...auth('patient.update'),
    writeLimit,
    validate({ params: idParams, body: associationBody }),
    async (req, res) =>
      created(
        res,
        await patients.associateFacility(req.access, req.valid.params.id, req.valid.body),
      ),
  );
  router.post(
    '/:id/portal-account',
    ...auth('patient.update', 'user.create'),
    writeLimit,
    validate({ params: idParams, body: portalBody }),
    async (req, res) =>
      created(
        res,
        await patients.linkPortalAccount(req.access, req.valid.params.id, req.valid.body),
      ),
  );

  // ---- timeline
  router.get(
    '/:id/timeline',
    ...auth('patient.read'),
    readLimit,
    validate({ params: idParams, query: timelineQuery }),
    async (req, res) => {
      const patient = await patients.loadVisible(req.access, req.valid.params.id);
      const { page, limit } = req.valid.query;
      const { items, total } = await timeline.list(req.access, patient, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );

  // ---- documents (bytes in object storage, metadata in MongoDB, access by short-lived signed URL)
  router.get(
    '/:id/documents',
    ...auth('file.read'),
    validate({ params: idParams }),
    async (req, res) => ok(res, await documents.list(req.access, req.valid.params.id)),
  );
  router.post(
    '/:id/documents',
    ...auth('file.upload'),
    uploadLimit,
    validate({ params: idParams, query: uploadQuery }),
    // Raw bytes: the Content-Type is the file's declared type (re-verified by magic bytes, never trusted).
    express.raw({ type: () => true, limit: config.storage.maxFileBytes }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new AppError('VALIDATION_ERROR', {
          details: [
            { path: 'file', message: 'Send the file as the request body', code: 'invalid_file' },
          ],
        });
      }
      const { filename, classification, title } = req.valid.query;
      created(
        res,
        await documents.upload(req.access, req.valid.params.id, {
          buffer: req.body,
          filename,
          contentType: req.get('content-type'),
          classification,
          title,
        }),
      );
    },
  );
  router.get(
    '/:id/documents/:documentId/url',
    ...auth('file.read'),
    readLimit,
    validate({ params: documentParams }),
    async (req, res) =>
      ok(
        res,
        await documents.accessUrl(req.access, req.valid.params.id, req.valid.params.documentId),
      ),
  );
  router.delete(
    '/:id/documents/:documentId',
    ...auth('file.delete'),
    writeLimit,
    validate({ params: documentParams, body: documentDeleteBody }),
    async (req, res) => {
      await documents.remove(
        req.access,
        req.valid.params.id,
        req.valid.params.documentId,
        req.valid.body.reason,
      );
      noContent(res);
    },
  );
  router.get(
    '/:id/photo',
    ...auth('file.read'),
    readLimit,
    validate({ params: idParams }),
    async (req, res) => ok(res, await documents.photoUrl(req.access, req.valid.params.id)),
  );

  // ---- merge (preview → confirm)
  router.post(
    '/:id/merge/preview',
    ...auth('patient.merge'),
    writeLimit,
    validate({ params: idParams, body: previewMergeBody }),
    async (req, res) =>
      ok(res, await merges.preview(req.access, req.valid.params.id, req.valid.body)),
  );
  router.post(
    '/:id/merge',
    ...auth('patient.merge'),
    writeLimit,
    validate({ params: idParams, body: mergeBody }),
    async (req, res) =>
      ok(res, await merges.merge(req.access, req.valid.params.id, req.valid.body)),
  );

  return router;
}
