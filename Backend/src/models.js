/**
 * Importing this file registers every foundation model with mongoose so that
 * `database.syncIndexes()` sees all of them. Add new domain models here.
 */
export { Organization, Facility, Department } from './modules/organizations/organization.model.js';
export { User, Credential } from './modules/users/user.model.js';
export { Permission, Role } from './modules/rbac/rbac.models.js';
export { Session } from './modules/auth/session.model.js';
export { AuditLog } from './modules/audit/audit.model.js';
export { SystemSetting } from './modules/settings/setting.model.js';
export { Counter } from './modules/numbering/counter.model.js';
export { Patient } from './modules/patients/patient.model.js';
export { PatientDocument } from './modules/patients/patient-document.model.js';
export { PatientTimelineEvent } from './modules/patients/patient-timeline.model.js';
export { PatientMergeRecord } from './modules/patients/patient-merge.model.js';
export { DoctorSchedule, ScheduleBlock } from './modules/scheduling/schedule.model.js';
export { Appointment } from './modules/appointments/appointment.model.js';
export { QueueEntry } from './modules/opd/queue.model.js';
export { Encounter } from './modules/encounters/encounter.model.js';
export {
  Vitals,
  Diagnosis,
  ClinicalNote,
  Prescription,
  ClinicalOrder,
} from './modules/clinical/clinical.models.js';
export { Notification } from './modules/notifications/notification.model.js';
export {
  DiagnosticLookup,
  DiagnosticCatalogItem,
  DiagnosticOrder,
  DiagnosticOrderItem,
  Specimen,
  LabResult,
  RadiologyStudy,
  DiagnosticReport,
  DiagnosticVersion,
  DiagnosticReview,
  DiagnosticAttachment,
} from './modules/diagnostics/diagnostics.models.js';
