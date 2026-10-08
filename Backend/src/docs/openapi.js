import { ERROR_CODES, AUDIT_EVENT_NAMES, PERMISSION_CODES } from '@hospital-erp/shared';
import { SETTING_KEYS } from '../modules/settings/settings.registry.js';
import { buildPatientDocs } from './openapi-patients.js';
import { buildClinicalDocs } from './openapi-clinical.js';
import { buildDiagnosticsDocs } from './openapi-diagnostics.js';

/**
 * OpenAPI 3.1 description of the API. Served at /api/v1/openapi.json when API_DOCS_ENABLED=true (never in
 * production). Two tests keep it honest: every documented path is routed, and EVERY implemented route is
 * documented (`openapi.test.js`). Each operation states its authentication and the permission it requires
 * (`x-permission`); record-level scope rules are described in docs/SECURITY.md §3.
 */
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const errorRef = ref('Error');
const errBody = (description) => ({
  description,
  content: { 'application/json': { schema: errorRef } },
});
const E = {
  401: errBody('Not authenticated (UNAUTHENTICATED / TOKEN_EXPIRED)'),
  403: errBody(
    'Authenticated but not permitted for this scope (FORBIDDEN) — audited as ACCESS_DENIED',
  ),
  404: errBody('Not found, or not visible in the caller’s scope (NOT_FOUND)'),
  409: errBody('Conflict: duplicate, state conflict or protected resource (CONFLICT)'),
  422: errBody('Validation error (VALIDATION_ERROR) with per-field details'),
  429: errBody('Rate limited (RATE_LIMITED)'),
};
const secured = [{ bearerAuth: [] }];
const clientTypeHeader = { $ref: '#/components/parameters/ClientType' };
const listParams = [
  { $ref: '#/components/parameters/Page' },
  { $ref: '#/components/parameters/Limit' },
  { $ref: '#/components/parameters/Sort' },
  {
    name: 'q',
    in: 'query',
    schema: { type: 'string', maxLength: 100 },
    description: 'Prefix search (words are AND-ed)',
  },
];
const pathId = (name = 'id') => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', pattern: '^[a-f0-9]{24}$' },
});
const query = (name, schema, description) => ({
  name,
  in: 'query',
  schema,
  ...(description ? { description } : {}),
});
const json = (schema) => ({ required: true, content: { 'application/json': { schema } } });
const envelope = (data) => ({
  description: 'OK',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['success', 'data', 'requestId'],
        properties: {
          success: { const: true },
          data,
          meta: ref('PageMeta'),
          requestId: { type: 'string' },
        },
      },
    },
  },
});
const list = (item) => envelope({ type: 'array', items: ref(item) });

/** One operation. `permission` documents the permission code(s); omit for public endpoints. */
function op({
  tag,
  summary,
  description,
  permission,
  params = [],
  body,
  ok = envelope({ type: 'object' }),
  okStatus = 200,
  errors = [401, 403, 404, 422],
  isPublic = false,
}) {
  return {
    tags: [tag],
    summary,
    ...(description ? { description } : {}),
    ...(isPublic ? {} : { security: secured }),
    ...(permission ? { 'x-permission': permission } : {}),
    parameters: params,
    ...(body ? { requestBody: body } : {}),
    responses: {
      [okStatus]: okStatus === 204 ? { description: 'No content' } : ok,
      ...Object.fromEntries(errors.map((c) => [c, E[c]])),
    },
  };
}

const statusActions = (tag, plural, permission, schema) => ({
  activate: op({
    tag,
    summary: `Activate a ${plural}`,
    permission,
    params: [pathId()],
    body: json(ref('StatusReason')),
    ok: envelope(ref(schema)),
    errors: [401, 403, 404, 409, 422],
  }),
  deactivate: op({
    tag,
    summary: `Deactivate a ${plural}`,
    description: 'Blocked (409) while it still has active children.',
    permission,
    params: [pathId()],
    body: json(ref('StatusReason')),
    ok: envelope(ref(schema)),
    errors: [401, 403, 404, 409, 422],
  }),
});

export function buildOpenApiDocument(config) {
  const patientDocs = buildPatientDocs({
    op,
    ref,
    envelope,
    list,
    json,
    pathId,
    query,
    listParams,
  });
  const clinicalDocs = buildClinicalDocs({ op, ref, envelope, list, json, pathId, query });
  const diagnosticsDocs = buildDiagnosticsDocs({ op, ref, envelope, list, json, pathId, query });
  const org = statusActions(
    'Organizations',
    'organization',
    'organization.deactivate',
    'Organization',
  );
  const fac = statusActions('Facilities', 'facility', 'facility.deactivate', 'Facility');
  const dep = statusActions('Departments', 'department', 'department.deactivate', 'Department');
  const roleStatus = statusActions('Roles', 'custom role', 'role.update', 'Role');
  const userStatus = (verb) =>
    op({
      tag: 'Users',
      summary: `${verb} a user account`,
      permission: 'user.deactivate',
      params: [pathId()],
      body: json(ref('StatusReason')),
      ok: envelope(ref('User')),
      errors: [401, 403, 404, 409, 422],
    });

  return {
    openapi: '3.1.0',
    info: {
      title: 'Hospital ERP API',
      version: config.service.version,
      description:
        'REST API. Envelopes, error codes, pagination and rules: docs/API_CONVENTIONS.md. Authentication: Bearer access token; refresh via /auth/refresh. ' +
        'Every list endpoint is server-side paginated (limit ≤ 100) and filtered by the caller’s authorization scope before user filters.',
    },
    servers: [{ url: '/api/v1' }],
    tags: [
      'System',
      'Auth',
      'Organizations',
      'Facilities',
      'Departments',
      'Users',
      'Roles',
      'Permissions',
      'Sessions',
      'Settings',
      'Admin',
      'Audit',
      ...patientDocs.tags,
      ...clinicalDocs.tags,
      ...diagnosticsDocs.tags,
    ].map((name) => ({ name })),
    paths: {
      ...patientDocs.paths,
      ...clinicalDocs.paths,
      ...diagnosticsDocs.paths,
      '/': {
        get: op({
          tag: 'System',
          summary: 'Service info (connectivity check for clients)',
          isPublic: true,
          errors: [],
        }),
      },

      // ------------------------------------------------------------------ auth
      '/auth/login': {
        post: op({
          tag: 'Auth',
          summary: 'Log in with email + password',
          description:
            'Web: refresh token in an HttpOnly cookie. Mobile: in the body. Rate limited; locked, inactive and administratively locked accounts are refused after a correct password.',
          params: [clientTypeHeader],
          body: json(ref('LoginRequest')),
          ok: envelope(ref('Session')),
          errors: [401, 403, 422, 429],
          isPublic: true,
        }),
      },
      '/auth/refresh': {
        post: op({
          tag: 'Auth',
          summary: 'Rotate the refresh token and obtain a new access token',
          params: [clientTypeHeader],
          errors: [401, 403, 422, 429],
          isPublic: true,
        }),
      },
      '/auth/logout': {
        post: op({
          tag: 'Auth',
          summary: 'Revoke the current session (idempotent)',
          params: [clientTypeHeader],
          okStatus: 204,
          errors: [],
          isPublic: true,
        }),
      },
      '/auth/logout-all': {
        post: op({
          tag: 'Auth',
          summary: 'Revoke all other sessions of the caller',
          errors: [401],
        }),
      },
      '/auth/me': {
        get: op({
          tag: 'Auth',
          summary:
            'Current user, effective permissions and grants (and the linked patient, for a patient login)',
          description:
            'Allowed while a password change is pending. Permissions here are for UX only.',
          errors: [401],
        }),
      },
      '/auth/change-password': {
        post: op({
          tag: 'Auth',
          summary: 'Change password; revokes the caller’s other sessions',
          okStatus: 204,
          errors: [401, 422, 429],
        }),
      },
      '/auth/sessions': {
        get: op({
          tag: 'Auth',
          summary: 'List the caller’s own active sessions/devices',
          errors: [401],
        }),
      },
      '/auth/sessions/{sessionId}': {
        delete: op({
          tag: 'Auth',
          summary: 'Revoke one of the caller’s own sessions',
          params: [pathId('sessionId')],
          okStatus: 204,
          errors: [401, 404, 422],
        }),
      },

      // ------------------------------------------------------------------ organizations
      '/organizations': {
        get: op({
          tag: 'Organizations',
          summary: 'List organizations visible to the caller',
          permission: 'organization.read',
          params: [...listParams, query('status', { enum: ['active', 'inactive'] })],
          ok: list('Organization'),
        }),
        post: op({
          tag: 'Organizations',
          summary: 'Create an organization (platform administrators only)',
          permission: 'organization.create',
          body: json(ref('OrganizationCreate')),
          ok: envelope(ref('Organization')),
          okStatus: 201,
          errors: [401, 403, 409, 422],
        }),
      },
      '/organizations/{id}': {
        get: op({
          tag: 'Organizations',
          summary: 'Organization details with facility counts',
          permission: 'organization.read',
          params: [pathId()],
          ok: envelope(ref('Organization')),
        }),
        patch: op({
          tag: 'Organizations',
          summary:
            'Update organization profile, branding, contact, address, timezone, locale, currency',
          description: 'Code and status are not updatable here. Audited with a before/after diff.',
          permission: 'organization.update',
          params: [pathId()],
          body: json(ref('OrganizationUpdate')),
          ok: envelope(ref('Organization')),
        }),
      },
      '/organizations/{id}/activate': { post: org.activate },
      '/organizations/{id}/deactivate': {
        post: {
          ...org.deactivate,
          description:
            'Platform administrators only. Blocked while the organization has active facilities. Signs out every member immediately.',
        },
      },

      // ------------------------------------------------------------------ facilities
      '/facilities': {
        get: op({
          tag: 'Facilities',
          summary: 'List facilities visible to the caller',
          permission: 'facility.read',
          params: [
            ...listParams,
            query('status', { enum: ['active', 'inactive'] }),
            query('type', { type: 'string' }),
            query('organizationId', { type: 'string' }),
          ],
          ok: list('Facility'),
        }),
        post: op({
          tag: 'Facilities',
          summary: 'Create a facility',
          description:
            'The organization is taken from an authorized parent: `organizationId` is only needed when the caller can act in several organizations, and is verified against the caller’s scope.',
          permission: 'facility.create',
          body: json(ref('FacilityCreate')),
          ok: envelope(ref('Facility')),
          okStatus: 201,
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/facilities/{id}': {
        get: op({
          tag: 'Facilities',
          summary: 'Facility details with department counts',
          permission: 'facility.read',
          params: [pathId()],
          ok: envelope(ref('Facility')),
        }),
        patch: op({
          tag: 'Facilities',
          summary: 'Update a facility (name, type, address, contact)',
          description: 'Code and organization are immutable.',
          permission: 'facility.update',
          params: [pathId()],
          body: json(ref('FacilityUpdate')),
          ok: envelope(ref('Facility')),
        }),
      },
      '/facilities/{id}/activate': { post: fac.activate },
      '/facilities/{id}/deactivate': { post: fac.deactivate },

      // ------------------------------------------------------------------ departments
      '/departments': {
        get: op({
          tag: 'Departments',
          summary: 'List departments visible to the caller',
          permission: 'department.read',
          params: [
            ...listParams,
            query('status', { enum: ['active', 'inactive'] }),
            query('type', { enum: ['clinical', 'support', 'administrative'] }),
            query('facilityId', { type: 'string' }),
          ],
          ok: list('Department'),
        }),
        post: op({
          tag: 'Departments',
          summary: 'Create a department in a facility',
          description: 'The organization is derived from the facility, never from the request.',
          permission: 'department.create',
          body: json(ref('DepartmentCreate')),
          ok: envelope(ref('Department')),
          okStatus: 201,
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/departments/{id}': {
        get: op({
          tag: 'Departments',
          summary: 'Department details',
          permission: 'department.read',
          params: [pathId()],
          ok: envelope(ref('Department')),
        }),
        patch: op({
          tag: 'Departments',
          summary: 'Update a department (name, description, type)',
          description: 'Code, facility and organization are immutable.',
          permission: 'department.update',
          params: [pathId()],
          body: json(ref('DepartmentUpdate')),
          ok: envelope(ref('Department')),
        }),
      },
      '/departments/{id}/activate': { post: dep.activate },
      '/departments/{id}/deactivate': { post: dep.deactivate },

      // ------------------------------------------------------------------ users
      '/users': {
        get: op({
          tag: 'Users',
          summary: 'List users visible to the caller',
          description:
            'A user is visible when any part of their scope footprint is inside the caller’s scope.',
          permission: 'user.read',
          params: [
            ...listParams,
            query('status', { enum: ['active', 'inactive', 'pending'] }),
            query('userType', { enum: ['staff', 'patient', 'service', 'external'] }),
            query('roleId', { type: 'string' }),
            query('facilityId', { type: 'string' }),
            query('departmentId', { type: 'string' }),
            query('organizationId', { type: 'string' }),
          ],
          ok: list('User'),
        }),
        post: op({
          tag: 'Users',
          summary: 'Create a user (optionally with role assignments)',
          description:
            'Returns a one-time temporary password; the user must change it at first sign-in. The caller must cover the new user’s whole scope and may only assign roles within the delegation rule (SECURITY.md §3).',
          permission: 'user.create',
          body: json(ref('UserCreate')),
          ok: envelope(ref('UserCreated')),
          okStatus: 201,
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/users/{id}': {
        get: op({
          tag: 'Users',
          summary: 'User details with hydrated role assignments and caller capabilities',
          permission: 'user.read',
          params: [pathId()],
          ok: envelope(ref('User')),
        }),
        patch: op({
          tag: 'Users',
          summary: 'Update profile (name, phone, staff profile)',
          description:
            'Email, type and organization are not changeable. The caller must cover the user’s whole scope and cannot edit themselves here.',
          permission: 'user.update',
          params: [pathId()],
          body: json(ref('UserUpdate')),
          ok: envelope(ref('User')),
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/users/{id}/activate': { post: userStatus('Activate') },
      '/users/{id}/deactivate': {
        post: {
          ...userStatus('Deactivate'),
          description:
            'Revokes all sessions. The last active platform administrator cannot be deactivated.',
        },
      },
      '/users/{id}/lock': {
        post: {
          ...userStatus('Lock'),
          description:
            'Administrative lock: stays until unlocked; revokes all sessions; login is refused.',
        },
      },
      '/users/{id}/unlock': { post: userStatus('Unlock') },
      '/users/{id}/reset-password': {
        post: op({
          tag: 'Users',
          summary: 'Reset a user’s password to a new one-time temporary password',
          description:
            'Revokes all sessions and forces a change at next sign-in. The password is returned once and never stored, logged or audited.',
          permission: 'user.reset_password',
          params: [pathId()],
          ok: envelope({ type: 'object', properties: { temporaryPassword: { type: 'string' } } }),
          errors: [401, 403, 404],
        }),
      },
      '/users/{id}/role-assignments': {
        post: op({
          tag: 'Users',
          summary: 'Assign a role to a user within a scope',
          description:
            'Scope is platform-wide (organizationId null), organization, facility or department. Blocked: self-assignment, scopes outside the caller’s authority, and roles whose administrative/export permissions the caller does not hold there.',
          permission: 'role.assign',
          params: [pathId()],
          body: json(ref('AssignmentCreate')),
          ok: envelope(ref('User')),
          okStatus: 201,
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/users/{id}/role-assignments/{assignmentId}': {
        patch: op({
          tag: 'Users',
          summary: 'Change the scope of an existing assignment',
          permission: 'role.assign',
          params: [pathId(), pathId('assignmentId')],
          body: json({ type: 'object', required: ['scope'], properties: { scope: ref('Scope') } }),
          errors: [401, 403, 404, 409, 422],
        }),
        delete: op({
          tag: 'Users',
          summary: 'Remove a role assignment',
          description:
            'The last platform administrator’s super_admin assignment cannot be removed.',
          permission: 'role.assign',
          params: [pathId(), pathId('assignmentId')],
          errors: [401, 403, 404, 409],
        }),
      },
      '/users/{id}/sessions': {
        get: op({
          tag: 'Sessions',
          summary: 'Active sessions of one user',
          permission: 'session.read',
          params: [pathId()],
        }),
      },
      '/users/{id}/sessions/revoke': {
        post: op({
          tag: 'Sessions',
          summary: 'Revoke every session of one user',
          permission: 'session.revoke',
          params: [pathId()],
          errors: [401, 403, 404],
        }),
      },

      // ------------------------------------------------------------------ roles & permissions
      '/roles': {
        get: op({
          tag: 'Roles',
          summary:
            'List roles visible to the caller (system roles + their organizations’ custom roles)',
          permission: 'role.read',
          params: [
            ...listParams,
            query('isSystem', { enum: ['true', 'false'] }),
            query('status', { enum: ['active', 'inactive'] }),
            query('organizationId', { type: 'string' }),
          ],
          ok: list('Role'),
        }),
        post: op({
          tag: 'Roles',
          summary: 'Create a custom role',
          description:
            'Permissions must exist in the catalog. The caller cannot include administrative/export permissions they do not hold in that organization. `isSystem` cannot be set.',
          permission: 'role.create',
          body: json(ref('RoleCreate')),
          ok: envelope(ref('Role')),
          okStatus: 201,
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/roles/{id}': {
        get: op({
          tag: 'Roles',
          summary: 'Role details with assignment count',
          permission: 'role.read',
          params: [pathId()],
          ok: envelope(ref('Role')),
        }),
        patch: op({
          tag: 'Roles',
          summary: 'Update a custom role (name, description, permissions)',
          description:
            'System roles are reserved (403). Permission changes are audited with added/removed lists and the number of affected users.',
          permission: 'role.update',
          params: [pathId()],
          body: json(ref('RoleUpdate')),
          ok: envelope(ref('Role')),
          errors: [401, 403, 404, 409, 422],
        }),
        delete: op({
          tag: 'Roles',
          summary: 'Delete an unused custom role',
          permission: 'role.delete',
          params: [pathId()],
          okStatus: 204,
          errors: [401, 403, 404, 409],
        }),
      },
      '/roles/{id}/clone': {
        post: op({
          tag: 'Roles',
          summary: 'Clone any visible role into a custom role',
          permission: 'role.create',
          params: [pathId()],
          body: json(ref('RoleClone')),
          ok: envelope(ref('Role')),
          okStatus: 201,
          errors: [401, 403, 404, 409, 422],
        }),
      },
      '/roles/{id}/activate': { post: roleStatus.activate },
      '/roles/{id}/deactivate': {
        post: {
          ...roleStatus.deactivate,
          description: 'An inactive role grants nothing, immediately, to everyone holding it.',
        },
      },
      '/permissions': {
        get: op({
          tag: 'Permissions',
          summary: 'Permission catalog',
          permission: 'permission.read',
          params: [
            ...listParams,
            query('domain', { type: 'string' }),
            query('status', { enum: ['active', 'planned', 'deprecated'] }),
          ],
          ok: list('Permission'),
        }),
      },
      '/permissions/{code}': {
        get: op({
          tag: 'Permissions',
          summary: 'One permission and the roles (visible to the caller) that hold it',
          permission: 'permission.read',
          params: [
            { name: 'code', in: 'path', required: true, schema: { enum: PERMISSION_CODES } },
          ],
        }),
      },

      // ------------------------------------------------------------------ sessions / settings / admin / audit
      '/sessions': {
        get: op({
          tag: 'Sessions',
          summary: 'Sessions of users visible to the caller',
          description: 'Refresh-token material is never returned.',
          permission: 'session.read',
          params: [
            ...listParams.slice(0, 3),
            query('userId', { type: 'string' }),
            query('status', { enum: ['active', 'revoked'] }),
          ],
          ok: list('SessionAdmin'),
        }),
      },
      '/sessions/{id}': {
        delete: op({
          tag: 'Sessions',
          summary: 'Revoke a session',
          permission: 'session.revoke',
          params: [pathId()],
          errors: [401, 403, 404],
        }),
      },
      '/settings': {
        get: op({
          tag: 'Settings',
          summary: 'Effective settings for an organization (and optional facility)',
          description: 'Resolution: facility → organization → default. Only registry keys exist.',
          permission: 'settings.read',
          params: [
            query('organizationId', { type: 'string' }),
            query('facilityId', { type: 'string' }),
          ],
        }),
      },
      '/settings/security-policy': {
        get: op({
          tag: 'Settings',
          summary: 'Read-only security policy enforced from the environment',
          permission: 'settings.read',
          errors: [401, 403],
        }),
      },
      '/settings/{key}': {
        put: op({
          tag: 'Settings',
          summary: 'Set a setting value at organization or facility level',
          description: `Keys: ${SETTING_KEYS.join(', ')}.`,
          permission: 'settings.update',
          params: [{ name: 'key', in: 'path', required: true, schema: { enum: SETTING_KEYS } }],
          body: json({
            type: 'object',
            required: ['organizationId', 'value'],
            properties: {
              organizationId: { type: 'string' },
              facilityId: { type: 'string' },
              value: {},
            },
          }),
        }),
        delete: op({
          tag: 'Settings',
          summary: 'Remove an override (revert to the inherited value)',
          permission: 'settings.update',
          params: [
            { name: 'key', in: 'path', required: true, schema: { enum: SETTING_KEYS } },
            query('organizationId', { type: 'string' }),
            query('facilityId', { type: 'string' }),
          ],
        }),
      },
      '/admin/summary': {
        get: op({
          tag: 'Admin',
          summary: 'Administration overview (foundation facts only, scope-filtered)',
          description:
            'Sections appear only for callers holding the corresponding read permission. No clinical or financial metrics exist yet.',
          permission:
            'organization.read | facility.read | department.read | user.read | role.read | audit.read | session.read',
          errors: [401, 403],
        }),
      },
      '/audit/logs': {
        get: op({
          tag: 'Audit',
          summary: 'Audit trail within the caller’s scope',
          permission: 'audit.read',
          params: [
            ...listParams.slice(0, 3),
            query('event', { enum: AUDIT_EVENT_NAMES }),
            query('category', { enum: ['security', 'administration', 'data'] }),
            query('outcome', { enum: ['success', 'failure', 'denied'] }),
            query('actorUserId', { type: 'string' }),
            query('targetType', { type: 'string' }),
            query('targetId', { type: 'string' }),
            query('from', { type: 'string', format: 'date-time' }),
            query('to', { type: 'string', format: 'date-time' }),
          ],
        }),
      },
    },
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      parameters: {
        ClientType: {
          name: 'X-Client-Type',
          in: 'header',
          required: true,
          schema: { enum: ['web', 'mobile'] },
          description: 'web: refresh token travels in an HttpOnly cookie. mobile: in the body.',
        },
        Page: { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
        Limit: {
          name: 'limit',
          in: 'query',
          schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
        },
        Sort: {
          name: 'sort',
          in: 'query',
          schema: { type: 'string' },
          description: 'Comma list of allow-listed fields, "-" prefix = descending',
        },
      },
      schemas: {
        ...patientDocs.schemas,
        ...clinicalDocs.schemas,
        ...diagnosticsDocs.schemas,
        Error: {
          type: 'object',
          required: ['success', 'error', 'requestId'],
          properties: {
            success: { const: false },
            error: {
              type: 'object',
              required: ['code', 'message', 'details'],
              properties: {
                code: { enum: Object.keys(ERROR_CODES) },
                message: { type: 'string' },
                details: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      path: { type: 'string' },
                      message: { type: 'string' },
                      code: { type: 'string' },
                    },
                  },
                },
              },
            },
            requestId: { type: 'string' },
          },
        },
        PageMeta: {
          type: 'object',
          properties: {
            pagination: {
              type: 'object',
              properties: {
                page: { type: 'integer' },
                limit: { type: 'integer' },
                total: { type: 'integer' },
                totalPages: { type: 'integer' },
              },
            },
          },
        },
        StatusReason: {
          type: 'object',
          additionalProperties: false,
          properties: { reason: { type: 'string', maxLength: 300 } },
        },
        LoginRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string' },
            password: { type: 'string' },
            device: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                platform: { type: 'string' },
                appVersion: { type: 'string' },
              },
            },
          },
        },
        Session: {
          type: 'object',
          properties: {
            accessToken: { type: 'string' },
            expiresIn: { type: 'integer' },
            tokenType: { const: 'Bearer' },
            refreshToken: { type: 'string', description: 'mobile only' },
            sessionId: { type: 'string' },
            mustChangePassword: { type: 'boolean' },
            user: { type: 'object' },
            permissions: { type: 'array', items: { type: 'string' } },
            grants: { type: 'array', items: { type: 'object' } },
          },
        },
        Scope: {
          type: 'object',
          required: ['organizationId'],
          additionalProperties: false,
          properties: {
            organizationId: { type: ['string', 'null'], description: 'null = platform-wide' },
            facilityIds: { type: 'array', items: { type: 'string' }, maxItems: 50 },
            departmentIds: {
              type: 'array',
              items: { type: 'string' },
              maxItems: 100,
              description: 'Requires exactly one facility (their owner)',
            },
          },
        },
        Address: {
          type: 'object',
          properties: {
            line1: { type: 'string' },
            line2: { type: 'string' },
            city: { type: 'string' },
            state: { type: 'string' },
            postalCode: { type: 'string' },
            country: { type: 'string' },
          },
        },
        Contact: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            phone: { type: 'string' },
            website: { type: 'string' },
          },
        },
        Organization: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            code: { type: 'string' },
            legalName: { type: ['string', 'null'] },
            timezone: { type: 'string', examples: ['Asia/Kolkata'] },
            locale: { type: 'string', examples: ['en-IN'] },
            currency: { type: 'string', examples: ['INR'] },
            branding: {
              type: 'object',
              properties: {
                displayName: { type: 'string' },
                primaryColor: { type: 'string' },
                tagline: { type: 'string' },
              },
            },
            contact: ref('Contact'),
            address: ref('Address'),
            status: { enum: ['active', 'inactive'] },
          },
        },
        OrganizationCreate: {
          type: 'object',
          required: ['name', 'code'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            code: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$' },
            legalName: { type: 'string' },
            timezone: { type: 'string' },
            locale: { type: 'string' },
            currency: { type: 'string' },
            branding: { type: 'object' },
            contact: ref('Contact'),
            address: ref('Address'),
          },
        },
        OrganizationUpdate: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string' },
            legalName: { type: 'string' },
            timezone: { type: 'string' },
            locale: { type: 'string' },
            currency: { type: 'string' },
            branding: { type: 'object' },
            contact: ref('Contact'),
            address: ref('Address'),
          },
        },
        Facility: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            organizationId: { type: 'string' },
            name: { type: 'string' },
            code: { type: 'string' },
            type: { enum: ['hospital', 'clinic', 'diagnostic_center', 'pharmacy', 'other'] },
            address: ref('Address'),
            contact: ref('Contact'),
            status: { enum: ['active', 'inactive'] },
          },
        },
        FacilityCreate: {
          type: 'object',
          required: ['name', 'code'],
          additionalProperties: false,
          properties: {
            organizationId: { type: 'string' },
            name: { type: 'string' },
            code: { type: 'string' },
            type: { type: 'string' },
            address: ref('Address'),
            contact: ref('Contact'),
          },
        },
        FacilityUpdate: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string' },
            type: { type: 'string' },
            address: ref('Address'),
            contact: ref('Contact'),
          },
        },
        Department: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            organizationId: { type: 'string' },
            facilityId: { type: 'string' },
            name: { type: 'string' },
            code: { type: 'string' },
            description: { type: ['string', 'null'] },
            type: { enum: ['clinical', 'support', 'administrative'] },
            status: { enum: ['active', 'inactive'] },
          },
        },
        DepartmentCreate: {
          type: 'object',
          required: ['facilityId', 'name', 'code'],
          additionalProperties: false,
          properties: {
            facilityId: { type: 'string' },
            name: { type: 'string' },
            code: { type: 'string' },
            description: { type: 'string' },
            type: { type: 'string' },
          },
        },
        DepartmentUpdate: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            type: { type: 'string' },
          },
        },
        StaffProfile: {
          type: 'object',
          additionalProperties: false,
          properties: {
            employeeId: { type: 'string' },
            designation: { type: 'string' },
            facilityId: { type: 'string' },
            departmentId: { type: 'string' },
            joinedOn: { type: 'string', format: 'date' },
            licenses: {
              type: 'array',
              maxItems: 5,
              items: {
                type: 'object',
                properties: {
                  kind: { type: 'string' },
                  number: { type: 'string' },
                  authority: { type: 'string' },
                },
              },
            },
          },
        },
        StaffProfileView: {
          type: 'object',
          description:
            'Staff profile as returned by the API. GET /users/{id} also names the facility and department.',
          properties: {
            employeeId: { type: ['string', 'null'] },
            designation: { type: ['string', 'null'] },
            facilityId: { type: ['string', 'null'] },
            departmentId: { type: ['string', 'null'] },
            joinedOn: { type: ['string', 'null'], format: 'date' },
            licenses: { type: 'array', items: { type: 'object' } },
            facility: { type: ['object', 'null'], description: 'GET /users/{id} only.' },
            department: { type: ['object', 'null'], description: 'GET /users/{id} only.' },
          },
        },
        User: {
          type: 'object',
          description: 'Never contains credentials, hashes or internal indexes.',
          properties: {
            id: { type: 'string' },
            email: { type: 'string' },
            name: { type: 'object' },
            phone: { type: ['string', 'null'] },
            userType: { enum: ['staff', 'patient', 'service', 'external'] },
            status: { enum: ['active', 'inactive', 'pending'] },
            organizationId: { type: ['string', 'null'] },
            staffProfile: { oneOf: [ref('StaffProfileView'), { type: 'null' }] },
            locked: { type: 'boolean' },
            mustChangePassword: { type: 'boolean' },
            roleAssignments: { type: 'array', items: { type: 'object' } },
            capabilities: { type: 'object' },
          },
        },
        UserCreate: {
          type: 'object',
          required: ['email', 'name'],
          additionalProperties: false,
          properties: {
            organizationId: { type: ['string', 'null'] },
            email: { type: 'string' },
            name: {
              type: 'object',
              required: ['first'],
              properties: { first: { type: 'string' }, last: { type: 'string' } },
            },
            phone: { type: 'string' },
            userType: { enum: ['staff', 'external'] },
            staffProfile: ref('StaffProfile'),
            roleAssignments: { type: 'array', maxItems: 10, items: ref('AssignmentCreate') },
          },
        },
        UserCreated: {
          type: 'object',
          properties: {
            user: ref('User'),
            temporaryPassword: { type: 'string', description: 'Shown once.' },
          },
        },
        UserUpdate: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'object' },
            phone: { type: ['string', 'null'] },
            staffProfile: { oneOf: [ref('StaffProfile'), { type: 'null' }] },
          },
        },
        AssignmentCreate: {
          type: 'object',
          required: ['roleId', 'scope'],
          additionalProperties: false,
          properties: { roleId: { type: 'string' }, scope: ref('Scope') },
        },
        Role: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            organizationId: { type: ['string', 'null'], description: 'null = system role' },
            key: { type: 'string' },
            name: { type: 'string' },
            description: { type: ['string', 'null'] },
            permissions: { type: 'array', items: { type: 'string' } },
            isSystem: { type: 'boolean' },
            defaultScope: { type: ['string', 'null'] },
            status: { enum: ['active', 'inactive'] },
            assignmentCount: { type: 'integer' },
          },
        },
        RoleCreate: {
          type: 'object',
          required: ['name', 'permissions'],
          additionalProperties: false,
          properties: {
            organizationId: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            permissions: { type: 'array', items: { enum: PERMISSION_CODES } },
            defaultScope: { enum: ['organization', 'facility', 'department'] },
          },
        },
        RoleUpdate: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            permissions: { type: 'array', items: { enum: PERMISSION_CODES } },
            defaultScope: { type: 'string' },
          },
        },
        RoleClone: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            organizationId: { type: 'string' },
            description: { type: 'string' },
          },
        },
        Permission: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            domain: { type: 'string' },
            resource: { type: ['string', 'null'] },
            action: { type: 'string' },
            description: { type: 'string' },
            phase: { type: 'integer' },
            status: { enum: ['active', 'planned', 'deprecated'] },
          },
        },
        SessionAdmin: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            userId: { type: 'string' },
            user: { type: 'object' },
            device: { type: 'object' },
            ip: { type: ['string', 'null'] },
            createdAt: { type: 'string' },
            lastUsedAt: { type: 'string' },
            expiresAt: { type: 'string' },
            status: { enum: ['active', 'revoked', 'expired'] },
          },
        },
      },
    },
  };
}
