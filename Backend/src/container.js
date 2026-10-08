import { createLogger } from './core/logging/logger.js';
import { createDatabase } from './core/db/database.js';
import { createRedisClient } from './core/cache/redis.js';
import { CacheService, DisabledCacheProvider, RedisCacheProvider } from './core/cache/cache.js';
import {
  MemoryRateLimitStore,
  RedisRateLimitStore,
  ResilientRateLimitStore,
} from './core/security/rate-limit.js';
import { createPasswordHasher } from './core/crypto/password.js';
import { createStorageProvider } from './core/storage/providers.js';
import { createStorageService } from './core/storage/storage.service.js';
import { createRealtimeGateway } from './core/realtime/gateway.js';
import { REALTIME_CHANNELS } from '@hospital-erp/shared';
import { createAuditService } from './modules/audit/audit.service.js';
import { createTokenService } from './modules/auth/token.service.js';
import { createRbacService } from './modules/rbac/rbac.service.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createAuthMiddleware } from './modules/auth/auth.middleware.js';
import { createGuards } from './modules/rbac/guards.js';
import { createOrganizationService } from './modules/organizations/organization.service.js';
import { createFacilityService } from './modules/facilities/facility.service.js';
import { createDepartmentService } from './modules/departments/department.service.js';
import { createRoleService } from './modules/roles/role.service.js';
import { createUserService } from './modules/users/user.service.js';
import { createSessionAdminService } from './modules/sessions/session.service.js';
import { createSettingsService } from './modules/settings/settings.service.js';
import { createAdminService } from './modules/admin/admin.service.js';
import { createPatientTimelineService } from './modules/patients/patient-timeline.service.js';
import { createPatientService } from './modules/patients/patient.service.js';
import { createPatientDocumentService } from './modules/patients/patient-document.service.js';
import { createPatientMergeService } from './modules/patients/patient-merge.service.js';
import { createPatientSelfService } from './modules/patients/patient-self.service.js';
import { createPlacement } from './modules/scheduling/placement.js';
import { createProviderService } from './modules/scheduling/provider.service.js';
import { createAvailabilityService } from './modules/scheduling/availability.service.js';
import { createScheduleService } from './modules/scheduling/schedule.service.js';
import { createNotificationService } from './modules/notifications/notification.service.js';
import { createVisitEvents } from './modules/opd/events.js';
import { createAppointmentService } from './modules/appointments/appointment.service.js';
import { createEncounterService } from './modules/encounters/encounter.service.js';
import { createVisitService } from './modules/opd/visit.service.js';
import { createClinicalContext } from './modules/clinical/clinical-context.js';
import { createVitalsService } from './modules/clinical/vitals.service.js';
import { createDiagnosisService } from './modules/clinical/diagnosis.service.js';
import { createNoteService } from './modules/clinical/note.service.js';
import { createPrescriptionService } from './modules/clinical/prescription.service.js';
import { createOrderService } from './modules/clinical/order.service.js';
import { createClinicalSummaryService } from './modules/clinical/clinical-summary.service.js';
import { createDocumentationGuard } from './modules/clinical/completion.js';
import { createLookupService } from './modules/diagnostics/lookups.service.js';
import { createCatalogService } from './modules/diagnostics/catalog.service.js';
import { createDiagnosticEvents } from './modules/diagnostics/diagnostics.events.js';
import { createDiagnosticsCore } from './modules/diagnostics/diagnostics.core.js';
import { createDiagnosticOrderService } from './modules/diagnostics/order.service.js';
import { createLabService } from './modules/diagnostics/lab.service.js';
import { createRadiologyService } from './modules/diagnostics/radiology.service.js';
import { createReviewService } from './modules/diagnostics/review.service.js';
import { createAttachmentService } from './modules/diagnostics/attachment.service.js';
import './models.js'; // registers every model with mongoose

/**
 * Composition root. Every long-lived collaborator is constructed here, once, from config and
 * passed explicitly — no module reaches for globals, which keeps units testable and the
 * dependency direction (routes → services → repositories/providers) visible in one place.
 */
export function createContainer(config, { logger = createLogger(config) } = {}) {
  const state = { shuttingDown: false };
  const db = createDatabase(config, logger);

  const redis = config.redis.enabled ? createRedisClient(config, logger) : null;
  const cache = new CacheService({
    provider: redis ? new RedisCacheProvider(redis) : new DisabledCacheProvider(),
    enabled: config.cache.enabled,
    enabledNamespaces: config.cache.enabledNamespaces,
    defaultTtlSeconds: config.cache.defaultTtlSeconds,
    logger,
  });

  const memoryStore = new MemoryRateLimitStore();
  const rateLimitStore = redis
    ? new ResilientRateLimitStore(new RedisRateLimitStore(redis), memoryStore, logger)
    : memoryStore;

  const hasher = createPasswordHasher(config.auth.password.scrypt);
  const tokens = createTokenService(config);
  const audit = createAuditService({ config, logger });
  const rbac = createRbacService();
  const realtime = createRealtimeGateway({ config, logger });
  const authService = createAuthService({ config, logger, tokens, hasher, rbac, audit, realtime });
  const authMw = createAuthMiddleware({ authService, audit });
  const guards = createGuards({ audit });
  const organizations = createOrganizationService({ audit, guards, authService });
  const facilities = createFacilityService({ audit, guards });
  const departments = createDepartmentService({ audit, guards });
  const roles = createRoleService({ audit, guards });
  const users = createUserService({ audit, guards, authService, realtime, hasher, db });
  const sessions = createSessionAdminService({ audit, users, authService });
  const settings = createSettingsService({ audit, guards, config });
  const admin = createAdminService({ organizations, facilities, departments, users, roles });
  const storageProvider = createStorageProvider(config);
  const storage = createStorageService({ provider: storageProvider, config, audit });
  const patientTimeline = createPatientTimelineService();
  const patients = createPatientService({
    audit,
    guards,
    settings,
    timeline: patientTimeline,
    db,
    users,
  });
  const patientDocuments = createPatientDocumentService({
    patients,
    timeline: patientTimeline,
    storage,
  });
  const patientMerges = createPatientMergeService({
    guards,
    patients,
    timeline: patientTimeline,
    db,
  });
  // Documents re-point to the surviving patient in every merge (later modules register themselves the same way).
  patientMerges.registerParticipant('documents', patientDocuments.repoint);
  const patientSelf = createPatientSelfService({ patients, documents: patientDocuments });

  // ---- Phase 3: scheduling, appointments, OPD, encounters, clinical record (ADR-0025 … ADR-0030)
  // Real-time rooms are permission-gated: a socket joins `<scope>#queue` only where its user holds `queue.read`, etc.
  for (const [channel, permission] of Object.entries(REALTIME_CHANNELS))
    realtime.registerChannel(channel, permission);
  const notifications = createNotificationService({ realtime, logger });
  const events = createVisitEvents({ realtime, logger });
  const placement = createPlacement({ guards });
  const providers = createProviderService({ placement });
  const availability = createAvailabilityService({ placement, settings, providers });
  const schedules = createScheduleService({ audit, guards, placement, providers });
  const appointments = createAppointmentService({
    audit,
    guards,
    placement,
    providers,
    patients,
    timeline: patientTimeline,
    notifications,
    events,
    settings,
    db,
  });
  const encounters = createEncounterService({ audit, guards, placement, providers, events });
  const visits = createVisitService({
    audit,
    guards,
    placement,
    providers,
    patients,
    appointments,
    encounters,
    timeline: patientTimeline,
    events,
    settings,
    db,
  });
  const clinicalCtx = createClinicalContext({ encounters });
  const clinicalDeps = { audit, guards, ctx: clinicalCtx, providers, timeline: patientTimeline };
  const vitals = createVitalsService(clinicalDeps);
  const diagnoses = createDiagnosisService(clinicalDeps);
  const notes = createNoteService(clinicalDeps);
  const prescriptions = createPrescriptionService({ ...clinicalDeps, visits, db });
  const orders = createOrderService({ ...clinicalDeps, db });
  visits.registerCompletionGuard(createDocumentationGuard({ diagnoses }));
  const clinicalSummary = createClinicalSummaryService({
    encounters,
    vitals,
    diagnoses,
    prescriptions,
    orders,
  });
  // Every Phase 3 collection that references a patient follows a merge (ADR-0024 participant registry).
  patientMerges.registerParticipant('appointments', appointments.repoint);
  patientMerges.registerParticipant('visits', visits.repoint);
  patientMerges.registerParticipant('vitals', vitals.repoint);
  patientMerges.registerParticipant('diagnoses', diagnoses.repoint);
  patientMerges.registerParticipant('clinical_notes', notes.repoint);
  patientMerges.registerParticipant('prescriptions', prescriptions.repoint);
  patientMerges.registerParticipant('clinical_orders', orders.repoint);

  // ---- Phase 4: diagnostics — laboratory and radiology (ADR-0032 … ADR-0036)
  const diagnosticLookups = createLookupService({ audit, guards });
  const diagnosticCatalog = createCatalogService({ audit, guards, lookups: diagnosticLookups });
  const diagnosticEvents = createDiagnosticEvents({ realtime, logger });
  const diagnosticCore = createDiagnosticsCore({
    audit,
    guards,
    providers,
    placement,
    timeline: patientTimeline,
    notifications,
    lookups: diagnosticLookups,
  });
  const diagnosticDeps = {
    audit,
    guards,
    core: diagnosticCore,
    events: diagnosticEvents,
    db,
    lookups: diagnosticLookups,
    settings,
  };
  const diagnosticOrders = createDiagnosticOrderService({
    audit,
    guards,
    ctx: clinicalCtx,
    core: diagnosticCore,
    catalog: diagnosticCatalog,
    events: diagnosticEvents,
    db,
  });
  const lab = createLabService(diagnosticDeps);
  const radiology = createRadiologyService(diagnosticDeps);
  const diagnosticReviews = createReviewService({
    audit,
    guards,
    core: diagnosticCore,
    db,
    settings,
    storage,
  });
  const diagnosticAttachments = createAttachmentService({
    audit,
    guards,
    core: diagnosticCore,
    storage,
  });
  patientMerges.registerParticipant('diagnostics', diagnosticOrders.repoint);

  async function start() {
    await db.connect();
    if (redis) {
      // Redis is optional: a failed first connect is logged, never fatal. ioredis keeps retrying.
      await redis
        .connect()
        .catch((err) =>
          logger.warn({ err: { message: err.message } }, 'redis unavailable at startup'),
        );
    }
    for (const warning of config.warnings) logger.warn(warning);
  }

  async function stop() {
    await realtime.close().catch((err) => logger.warn({ err }, 'realtime close failed'));
    await rateLimitStore.close?.();
    if (redis) await redis.quit().catch(() => redis.disconnect());
    await db.disconnect();
  }

  return {
    config,
    logger,
    state,
    db,
    redis,
    cache,
    rateLimitStore,
    hasher,
    tokens,
    audit,
    rbac,
    realtime,
    authService,
    authMw,
    guards,
    organizations,
    facilities,
    departments,
    roles,
    users,
    sessions,
    settings,
    admin,
    storage,
    storageProvider,
    patientTimeline,
    patients,
    patientDocuments,
    patientMerges,
    patientSelf,
    notifications,
    placement,
    providers,
    availability,
    schedules,
    appointments,
    encounters,
    visits,
    vitals,
    diagnoses,
    notes,
    prescriptions,
    orders,
    clinicalSummary,
    diagnosticLookups,
    diagnosticCatalog,
    diagnosticOrders,
    lab,
    radiology,
    diagnosticReviews,
    diagnosticAttachments,
    start,
    stop,
  };
}
