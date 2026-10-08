import { Router } from 'express';
import { z } from 'zod';
import { validate, objectId } from '../../core/http/validate.js';
import { ok } from '../../core/http/response.js';

/**
 * The authenticated patient's own record (`/api/v1/me/patient`). The record is resolved from the login on the server;
 * these routes take NO patient id, so there is nothing for a client to tamper with. Document ids are looked up only
 * among the resolved patient's own documents.
 */
export function createMeRouter({ authMw, patientSelf }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/patient', ...auth('self.profile.read'), async (req, res) =>
    ok(res, await patientSelf.profile(req.auth)),
  );
  router.get('/patient/documents', ...auth('self.record.read'), async (req, res) =>
    ok(res, await patientSelf.documentList(req.auth)),
  );
  router.get(
    '/patient/documents/:documentId/url',
    ...auth('self.record.read'),
    validate({ params: z.object({ documentId: objectId() }) }),
    async (req, res) =>
      ok(res, await patientSelf.documentUrl(req.auth, req.valid.params.documentId)),
  );
  return router;
}
