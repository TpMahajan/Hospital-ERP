import { Router } from 'express';
import { z } from 'zod';
import { PERMISSION_CODES } from '@hospital-erp/shared';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok, created, noContent } from '../../core/http/response.js';
import { statusReasonBody } from '../master-data/schemas.js';

const name = z.string().trim().min(2).max(100);
const description = z.string().trim().max(500).nullable().optional();
const permissions = z.array(z.enum(PERMISSION_CODES)).max(PERMISSION_CODES.length);
const scopeLevel = z.enum(['organization', 'facility', 'department']);

const createBody = z.strictObject({
  organizationId: objectId().optional(),
  name,
  description,
  permissions,
  defaultScope: scopeLevel.optional(),
});
const updateBody = z
  .strictObject({
    name: name.optional(),
    description,
    permissions: permissions.optional(),
    defaultScope: scopeLevel.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');
const cloneBody = z.strictObject({ name, organizationId: objectId().optional(), description });
const listSchema = listQuery({
  sortable: ['name', 'key', 'createdAt', 'status'],
  defaultSort: 'name',
  filters: {
    isSystem: z.enum(['true', 'false']).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    organizationId: objectId().optional(),
  },
});
const idParams = z.object({ id: objectId() });

export function createRoleRouter({ authMw, roles }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/', ...auth('role.read'), validate({ query: listSchema }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const { items, total } = await roles.list(req.access, req.valid.query);
    ok(res, items, paginationMeta({ page, limit, total }));
  });
  router.post('/', ...auth('role.create'), validate({ body: createBody }), async (req, res) => {
    created(res, await roles.createCustom(req.access, req.valid.body));
  });
  router.get('/:id', ...auth('role.read'), validate({ params: idParams }), async (req, res) => {
    ok(res, await roles.get(req.access, req.valid.params.id));
  });
  router.patch(
    '/:id',
    ...auth('role.update'),
    validate({ params: idParams, body: updateBody }),
    async (req, res) => {
      ok(res, await roles.update(req.access, req.valid.params.id, req.valid.body));
    },
  );
  router.delete(
    '/:id',
    ...auth('role.delete'),
    validate({ params: idParams }),
    async (req, res) => {
      await roles.remove(req.access, req.valid.params.id);
      noContent(res);
    },
  );
  router.post(
    '/:id/clone',
    ...auth('role.create'),
    validate({ params: idParams, body: cloneBody }),
    async (req, res) => {
      created(res, await roles.clone(req.access, req.valid.params.id, req.valid.body));
    },
  );
  for (const [action, to] of [
    ['activate', 'active'],
    ['deactivate', 'inactive'],
  ]) {
    router.post(
      `/:id/${action}`,
      ...auth('role.update'),
      validate({ params: idParams, body: statusReasonBody }),
      async (req, res) => {
        ok(res, await roles.setStatus(req.access, req.valid.params.id, to, req.valid.body.reason));
      },
    );
  }
  return router;
}
