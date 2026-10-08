import { Router } from 'express';
import { z } from 'zod';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import { nameSchema, codeSchema, statusReasonBody, statusQuery } from '../master-data/schemas.js';

const TYPES = ['clinical', 'support', 'administrative'];
const description = z.string().trim().max(500).nullable().optional();
const createBody = z.strictObject({
  facilityId: objectId(),
  name: nameSchema,
  code: codeSchema,
  description,
  type: z.enum(TYPES).optional(),
});
const updateBody = z
  .strictObject({ name: nameSchema.optional(), description, type: z.enum(TYPES).optional() })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');
const listSchema = listQuery({
  sortable: ['name', 'code', 'status', 'type', 'createdAt'],
  defaultSort: 'name',
  filters: {
    status: statusQuery,
    type: z.enum(TYPES).optional(),
    facilityId: objectId().optional(),
  },
});
const idParams = z.object({ id: objectId() });

export function createDepartmentRouter({ authMw, departments }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/', ...auth('department.read'), validate({ query: listSchema }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const { items, total } = await departments.list(req.access, req.valid.query);
    ok(res, items, paginationMeta({ page, limit, total }));
  });
  router.post(
    '/',
    ...auth('department.create'),
    validate({ body: createBody }),
    async (req, res) => {
      created(res, await departments.create(req.access, req.valid.body));
    },
  );
  router.get(
    '/:id',
    ...auth('department.read'),
    validate({ params: idParams }),
    async (req, res) => {
      ok(res, await departments.get(req.access, req.valid.params.id));
    },
  );
  router.patch(
    '/:id',
    ...auth('department.update'),
    validate({ params: idParams, body: updateBody }),
    async (req, res) => {
      ok(res, await departments.update(req.access, req.valid.params.id, req.valid.body));
    },
  );
  for (const [action, to] of [
    ['activate', 'active'],
    ['deactivate', 'inactive'],
  ]) {
    router.post(
      `/:id/${action}`,
      ...auth('department.deactivate'),
      validate({ params: idParams, body: statusReasonBody }),
      async (req, res) => {
        ok(
          res,
          await departments.setStatus(req.access, req.valid.params.id, to, req.valid.body.reason),
        );
      },
    );
  }
  return router;
}
