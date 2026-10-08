import { Router } from 'express';
import { z } from 'zod';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import {
  nameSchema,
  codeSchema,
  addressSchema,
  contactSchema,
  statusReasonBody,
  statusQuery,
} from '../master-data/schemas.js';

const TYPES = ['hospital', 'clinic', 'diagnostic_center', 'pharmacy', 'other'];
const createBody = z.strictObject({
  organizationId: objectId().optional(),
  name: nameSchema,
  code: codeSchema,
  type: z.enum(TYPES).optional(),
  address: addressSchema.optional(),
  contact: contactSchema.optional(),
});
const updateBody = z
  .strictObject({
    name: nameSchema.optional(),
    type: z.enum(TYPES).optional(),
    address: addressSchema.optional(),
    contact: contactSchema.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');
const listSchema = listQuery({
  sortable: ['name', 'code', 'status', 'type', 'createdAt'],
  defaultSort: 'name',
  filters: {
    status: statusQuery,
    type: z.enum(TYPES).optional(),
    organizationId: objectId().optional(),
  },
});
const idParams = z.object({ id: objectId() });

export function createFacilityRouter({ authMw, facilities }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/', ...auth('facility.read'), validate({ query: listSchema }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const { items, total } = await facilities.list(req.access, req.valid.query);
    ok(res, items, paginationMeta({ page, limit, total }));
  });
  router.post('/', ...auth('facility.create'), validate({ body: createBody }), async (req, res) => {
    created(res, await facilities.create(req.access, req.valid.body));
  });
  router.get('/:id', ...auth('facility.read'), validate({ params: idParams }), async (req, res) => {
    ok(res, await facilities.get(req.access, req.valid.params.id));
  });
  router.patch(
    '/:id',
    ...auth('facility.update'),
    validate({ params: idParams, body: updateBody }),
    async (req, res) => {
      ok(res, await facilities.update(req.access, req.valid.params.id, req.valid.body));
    },
  );
  for (const [action, to] of [
    ['activate', 'active'],
    ['deactivate', 'inactive'],
  ]) {
    router.post(
      `/:id/${action}`,
      ...auth('facility.deactivate'),
      validate({ params: idParams, body: statusReasonBody }),
      async (req, res) => {
        ok(
          res,
          await facilities.setStatus(req.access, req.valid.params.id, to, req.valid.body.reason),
        );
      },
    );
  }
  return router;
}
