import express from 'express';
import {
  requestContext,
  accessLog,
  noStore,
  rejectOperatorKeys,
  requireJson,
  notFoundHandler,
} from './core/http/middleware.js';
import { errorHandler } from './core/http/error-handler.js';
import { securityHeaders, corsMiddleware } from './core/security/http-security.js';
import { rateLimit } from './core/security/rate-limit.js';
import { ok } from './core/http/response.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createPermissionRouter } from './modules/permissions/permission.routes.js';
import { createOrganizationRouter } from './modules/organizations/organization.routes.js';
import { createFacilityRouter } from './modules/facilities/facility.routes.js';
import { createDepartmentRouter } from './modules/departments/department.routes.js';
import { createUserRouter } from './modules/users/user.routes.js';
import { createSessionAdminRouter } from './modules/sessions/session.routes.js';
import { createSettingsRouter } from './modules/settings/settings.routes.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { createRoleRouter } from './modules/roles/role.routes.js';
import { createAuditRouter } from './modules/audit/audit.routes.js';
import { createPatientRouter } from './modules/patients/patient.routes.js';
import { createMeRouter } from './modules/patients/me.routes.js';
import { createScheduleRouter } from './modules/scheduling/schedule.routes.js';
import {
  createAppointmentRouter,
  createMeAppointmentRouter,
} from './modules/appointments/appointment.routes.js';
import { createOpdRouter } from './modules/opd/opd.routes.js';
import { createEncounterRouter } from './modules/encounters/encounter.routes.js';
import { createClinicalRouter } from './modules/clinical/clinical.routes.js';
import { createNotificationRouter } from './modules/notifications/notification.routes.js';
import {
  createDiagnosticsRouter,
  createLaboratoryRouter,
  createMeDiagnosticsRouter,
  createRadiologyRouter,
} from './modules/diagnostics/diagnostics.routes.js';
import { buildOpenApiDocument } from './docs/openapi.js';

/**
 * Builds the Express app from the container. Middleware order matters:
 *   request id/context → access log → security headers → CORS → health (unthrottled)
 *   → /api: no-store → rate limit → content-type guard → body parser → operator-key guard
 *   → versioned routes → 404 → error handler
 */
export function createApp(container) {
  const { config, logger } = container;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.server.trustProxy);
  app.set('etag', false);

  app.use(requestContext());
  app.use(accessLog(logger));
  app.use(securityHeaders(config));
  app.use(corsMiddleware(config));

  // Probes are infrastructure traffic: before the rate limiter, no auth, no body parsing.
  app.use(createHealthRouter(container));

  const api = express.Router();
  api.use(noStore());
  api.use(
    rateLimit({
      store: container.rateLimitStore,
      name: 'global',
      max: config.rateLimit.max,
      windowSeconds: config.rateLimit.windowSeconds,
      enabled: config.rateLimit.enabled,
    }),
  );
  // Patient document upload is the one endpoint whose body is the file itself (validated by magic bytes in the service).
  const isRawUpload = (req) =>
    req.method === 'POST' &&
    (/^\/v1\/patients\/[a-f\d]{24}\/documents\/?$/i.test(req.path) ||
      /^\/v1\/diagnostics\/orders\/[a-f\d]{24}\/attachments\/?$/i.test(req.path));
  api.use(requireJson({ exempt: isRawUpload }));
  api.use(express.json({ limit: config.server.jsonBodyLimit, strict: true }));
  api.use(rejectOperatorKeys());

  const v1 = express.Router();
  v1.get('/', (_req, res) => {
    ok(res, { name: config.service.name, version: config.service.version, apiVersion: 'v1' });
  });
  if (config.server.docsEnabled) {
    v1.get('/openapi.json', (_req, res) => res.json(buildOpenApiDocument(config)));
  }
  // `mount` also records the mount path so tests can enumerate every implemented route (see docs/route-list.js).
  const mounts = [];
  const mount = (path, router) => {
    mounts.push({ path, router });
    v1.use(path, router);
  };
  mount('/auth', createAuthRouter(container));
  mount('/organizations', createOrganizationRouter(container));
  mount('/facilities', createFacilityRouter(container));
  mount('/departments', createDepartmentRouter(container));
  mount('/users', createUserRouter(container));
  mount('/roles', createRoleRouter(container));
  mount('/permissions', createPermissionRouter(container));
  mount('/sessions', createSessionAdminRouter(container));
  mount('/settings', createSettingsRouter(container));
  mount('/admin', createAdminRouter(container));
  mount('/audit', createAuditRouter(container));
  mount(
    '/patients',
    createPatientRouter({
      ...container,
      documents: container.patientDocuments,
      timeline: container.patientTimeline,
      merges: container.patientMerges,
    }),
  );
  mount('/me', createMeRouter(container));
  mount('/me', createMeAppointmentRouter(container));
  mount('/schedules', createScheduleRouter(container));
  mount('/appointments', createAppointmentRouter(container));
  mount('/opd', createOpdRouter(container));
  mount('/encounters', createEncounterRouter(container));
  mount('/clinical', createClinicalRouter(container));
  mount('/notifications', createNotificationRouter(container));
  mount('/diagnostics', createDiagnosticsRouter(container));
  mount('/laboratory', createLaboratoryRouter(container));
  mount('/radiology', createRadiologyRouter(container));
  mount('/me', createMeDiagnosticsRouter(container));
  app.locals.apiMounts = mounts;

  api.use('/v1', v1);
  app.use('/api', api);

  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return app;
}
