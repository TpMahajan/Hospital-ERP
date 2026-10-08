import { Router } from 'express';
import { z } from 'zod';
import { validate, listQuery, paginationMeta, objectId } from '../../core/http/validate.js';
import { ok, created } from '../../core/http/response.js';
import { statusReasonBody } from '../master-data/schemas.js';

const text = (max, min = 1) => z.string().trim().min(min).max(max);
const phone = z
  .string()
  .trim()
  .regex(/^[0-9+()\-.\s]{5,30}$/, 'Digits, spaces and + ( ) - . only')
  .nullable()
  .optional();

/** An explicit `organizationId: null` means platform-wide — it can never be reached by omission. */
export const scopeBody = z.strictObject({
  organizationId: objectId().nullable(),
  facilityIds: z.array(objectId()).max(50).optional(),
  departmentIds: z.array(objectId()).max(100).optional(),
});
const assignmentBody = z.strictObject({ roleId: objectId(), scope: scopeBody });

const staffProfile = z.strictObject({
  employeeId: text(40).nullable().optional(),
  designation: text(100).nullable().optional(),
  facilityId: objectId().nullable().optional(),
  departmentId: objectId().nullable().optional(),
  joinedOn: z.iso.date().nullable().optional(),
  licenses: z
    .array(
      z.strictObject({
        kind: text(60),
        number: text(60),
        authority: text(100).nullable().optional(),
      }),
    )
    .max(5)
    .optional(),
});
const personName = z.strictObject({ first: text(100), last: text(100).nullable().optional() });

const createBody = z.strictObject({
  organizationId: objectId().nullable().optional(),
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  name: personName,
  phone,
  userType: z.enum(['staff', 'external']).optional(),
  staffProfile: staffProfile.optional(),
  roleAssignments: z.array(assignmentBody).max(10).optional(),
});
const updateBody = z
  .strictObject({
    name: z
      .strictObject({ first: text(100).optional(), last: text(100).nullable().optional() })
      .optional(),
    phone,
    staffProfile: staffProfile.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');

const listSchema = listQuery({
  sortable: ['name', 'email', 'status', 'userType', 'createdAt', 'lastLoginAt'],
  defaultSort: 'name',
  filters: {
    status: z.enum(['active', 'inactive', 'pending']).optional(),
    userType: z.enum(['staff', 'patient', 'service', 'external']).optional(),
    roleId: objectId().optional(),
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    organizationId: objectId().optional(),
  },
});
const idParams = z.object({ id: objectId() });
const assignmentParams = z.object({ id: objectId(), assignmentId: objectId() });

export function createUserRouter({ authMw, users, sessions }) {
  const router = Router();
  const auth = (...perms) => [authMw.authenticate(), authMw.requirePermission(...perms)];

  router.get('/', ...auth('user.read'), validate({ query: listSchema }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const { items, total } = await users.list(req.access, req.valid.query);
    ok(res, items, paginationMeta({ page, limit, total }));
  });
  router.post('/', ...auth('user.create'), validate({ body: createBody }), async (req, res) => {
    created(res, await users.create(req.access, req.valid.body));
  });
  router.get('/:id', ...auth('user.read'), validate({ params: idParams }), async (req, res) => {
    ok(res, await users.get(req.access, req.valid.params.id));
  });
  router.patch(
    '/:id',
    ...auth('user.update'),
    validate({ params: idParams, body: updateBody }),
    async (req, res) => {
      ok(res, await users.update(req.access, req.valid.params.id, req.valid.body));
    },
  );

  const statusRoutes = [
    ['activate', 'activate'],
    ['deactivate', 'deactivate'],
    ['lock', 'lock'],
    ['unlock', 'unlock'],
  ];
  for (const [path, method] of statusRoutes) {
    router.post(
      `/:id/${path}`,
      ...auth('user.deactivate'),
      validate({ params: idParams, body: statusReasonBody }),
      async (req, res) => {
        ok(res, await users[method](req.access, req.valid.params.id, req.valid.body.reason));
      },
    );
  }
  router.post(
    '/:id/reset-password',
    ...auth('user.reset_password'),
    validate({ params: idParams }),
    async (req, res) => {
      ok(res, await users.resetPassword(req.access, req.valid.params.id));
    },
  );

  router.post(
    '/:id/role-assignments',
    ...auth('role.assign'),
    validate({ params: idParams, body: assignmentBody }),
    async (req, res) => {
      created(res, await users.addAssignment(req.access, req.valid.params.id, req.valid.body));
    },
  );
  router.patch(
    '/:id/role-assignments/:assignmentId',
    ...auth('role.assign'),
    validate({ params: assignmentParams, body: z.strictObject({ scope: scopeBody }) }),
    async (req, res) => {
      ok(
        res,
        await users.changeAssignmentScope(
          req.access,
          req.valid.params.id,
          req.valid.params.assignmentId,
          req.valid.body.scope,
        ),
      );
    },
  );
  router.delete(
    '/:id/role-assignments/:assignmentId',
    ...auth('role.assign'),
    validate({ params: assignmentParams }),
    async (req, res) => {
      ok(
        res,
        await users.removeAssignment(
          req.access,
          req.valid.params.id,
          req.valid.params.assignmentId,
        ),
      );
    },
  );

  router.get(
    '/:id/sessions',
    ...auth('session.read'),
    validate({ params: idParams }),
    async (req, res) => {
      ok(res, await sessions.listForUser(req.access, req.valid.params.id));
    },
  );
  router.post(
    '/:id/sessions/revoke',
    ...auth('session.revoke'),
    validate({ params: idParams }),
    async (req, res) => {
      ok(res, await sessions.revokeAllForUser(req.access, req.valid.params.id));
    },
  );

  return router;
}
