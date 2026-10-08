import { Router } from 'express';
import { z } from 'zod';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import {
  nameSchema,
  codeSchema,
  addressSchema,
  contactSchema,
  timezoneSchema,
  localeSchema,
  currencySchema,
  statusReasonBody,
  statusQuery,
} from '../master-data/schemas.js';

const brandingSchema = z.strictObject({
  displayName: z.string().trim().max(100).nullable().optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour such as #0f766e')
    .nullable()
    .optional(),
  tagline: z.string().trim().max(160).nullable().optional(),
});

const profileFields = {
  legalName: z.string().trim().max(300).nullable().optional(),
  timezone: timezoneSchema.optional(),
  locale: localeSchema.optional(),
  currency: currencySchema.optional(),
  branding: brandingSchema.optional(),
  contact: contactSchema.optional(),
  address: addressSchema.optional(),
};
const createBody = z.strictObject({ name: nameSchema, code: codeSchema, ...profileFields });
const updateBody = z
  .strictObject({ name: nameSchema.optional(), ...profileFields })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');
const listSchema = listQuery({
  sortable: ['name', 'code', 'status', 'createdAt'],
  defaultSort: 'name',
  filters: { status: statusQuery },
});
const idParams = z.object({ id: objectId() });

export function createOrganizationRouter({ authMw, organizations }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get(
    '/',
    ...auth('organization.read'),
    validate({ query: listSchema }),
    async (req, res) => {
      const { page, limit } = req.valid.query;
      const { items, total } = await organizations.list(req.access, req.valid.query);
      ok(res, items, paginationMeta({ page, limit, total }));
    },
  );

  router.post(
    '/',
    ...auth('organization.create'),
    validate({ body: createBody }),
    async (req, res) => {
      created(res, await organizations.create(req.access, req.valid.body));
    },
  );

  router.get(
    '/:id',
    ...auth('organization.read'),
    validate({ params: idParams }),
    async (req, res) => {
      ok(res, await organizations.get(req.access, req.valid.params.id));
    },
  );

  router.patch(
    '/:id',
    ...auth('organization.update'),
    validate({ params: idParams, body: updateBody }),
    async (req, res) => {
      ok(res, await organizations.update(req.access, req.valid.params.id, req.valid.body));
    },
  );

  for (const [action, to, perm] of [
    ['activate', 'active', 'organization.deactivate'],
    ['deactivate', 'inactive', 'organization.deactivate'],
  ]) {
    router.post(
      `/:id/${action}`,
      ...auth(perm),
      validate({ params: idParams, body: statusReasonBody }),
      async (req, res) => {
        ok(
          res,
          await organizations.setStatus(req.access, req.valid.params.id, to, req.valid.body.reason),
        );
      },
    );
  }

  return router;
}
