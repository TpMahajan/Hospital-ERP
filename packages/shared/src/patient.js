import { DIAGNOSTIC_TIMELINE_TYPES } from './diagnostics.js';
/**
 * Patient-domain vocabulary shared by the API, the web app and the mobile app's contract tests.
 * The patient domain owns identity, demographics, relationships, documents and patient-level metadata
 * (ADR-0019 – ADR-0023). Clinical content (encounters, notes, diagnoses …) belongs to the Phase 4 clinical domain.
 */

/** Lifecycle. `merged` is system-only: it is reached by the merge workflow and never means "deleted". */
export const PATIENT_STATUSES = Object.freeze([
  'active',
  'inactive',
  'deceased',
  'merged',
  'archived',
]);

/**
 * Controlled transitions: from → { to: permission required }. A status absent here has no manual transitions.
 * Correcting a deceased flag, archiving and restoring need the elevated `patient.archive`.
 */
export const PATIENT_STATUS_TRANSITIONS = Object.freeze({
  active: Object.freeze({
    inactive: 'patient.update',
    deceased: 'patient.update',
    archived: 'patient.archive',
  }),
  inactive: Object.freeze({
    active: 'patient.update',
    deceased: 'patient.update',
    archived: 'patient.archive',
  }),
  deceased: Object.freeze({ active: 'patient.archive', archived: 'patient.archive' }),
  archived: Object.freeze({ active: 'patient.archive', inactive: 'patient.archive' }),
  merged: Object.freeze({}),
});

export const DOB_PRECISIONS = Object.freeze(['exact', 'approximate', 'unknown']);

export const BLOOD_GROUPS = Object.freeze(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);

/**
 * Default controlled value lists. Organizations may replace them through settings
 * (`patient.gender_options`, `patient.identifier_types`); the API validates against the effective list.
 */
export const DEFAULT_GENDER_OPTIONS = Object.freeze([
  Object.freeze({ code: 'male', label: 'Male' }),
  Object.freeze({ code: 'female', label: 'Female' }),
  Object.freeze({ code: 'other', label: 'Other' }),
  Object.freeze({ code: 'unknown', label: 'Unknown / not disclosed' }),
]);

/** unique: at most one ACTIVE patient per organization may hold a value · sensitive: values are masked in every response. */
export const DEFAULT_IDENTIFIER_TYPES = Object.freeze([
  Object.freeze({ code: 'government_id', label: 'Government ID', unique: true, sensitive: true }),
  Object.freeze({ code: 'hospital_id', label: 'Hospital ID', unique: true, sensitive: false }),
  Object.freeze({ code: 'insurance_id', label: 'Insurance ID', unique: false, sensitive: false }),
  Object.freeze({ code: 'other', label: 'Other approved ID', unique: false, sensitive: true }),
]);

export const DEFAULT_MRN_FORMAT = Object.freeze({ prefix: null, digits: 6, separator: '-' });

/** Emergency contacts, guardians and attendants share one extensible relationship model. */
export const CONTACT_KINDS = Object.freeze(['emergency', 'guardian', 'attendant']);

export const RELATIONSHIPS = Object.freeze([
  'spouse',
  'parent',
  'child',
  'sibling',
  'grandparent',
  'relative',
  'friend',
  'guardian',
  'attendant',
  'other',
]);

export const DOCUMENT_CLASSIFICATIONS = Object.freeze([
  'identity',
  'referral',
  'consent',
  'external_report',
  'insurance',
  'profile_photo',
  'other',
]);

/**
 * Duplicate-detection match levels (ADR-0021). Score thresholds: strong ≥ 75 · possible ≥ 50 · weak ≥ 30.
 */
export const MATCH_LEVELS = Object.freeze({ strong: 75, possible: 50, weak: 30 });

/**
 * Patient timeline event registry (ADR-0023). The timeline is an append-only event stream; modules contribute
 * events by registering a type here in the phase that ships them — types for modules that do not exist yet
 * are deliberately NOT listed. `requires` is an extra permission needed to SEE events of that type.
 */
const PATIENT_TIMELINE_TYPES = {
  'patient.registered': { label: 'Registered', source: 'patients', requires: null },
  'patient.demographics_updated': { label: 'Details updated', source: 'patients', requires: null },
  'patient.contact_added': { label: 'Contact added', source: 'patients', requires: null },
  'patient.contact_updated': { label: 'Contact updated', source: 'patients', requires: null },
  'patient.identifier_added': { label: 'Identifier added', source: 'patients', requires: null },
  'patient.identifier_deactivated': {
    label: 'Identifier deactivated',
    source: 'patients',
    requires: null,
  },
  'patient.insurance_updated': { label: 'Insurance updated', source: 'patients', requires: null },
  'patient.medical_profile_updated': {
    label: 'Medical information updated',
    source: 'patients',
    requires: null,
  },
  'patient.status_changed': { label: 'Status changed', source: 'patients', requires: null },
  'patient.facility_associated': {
    label: 'Facility associated',
    source: 'patients',
    requires: null,
  },
  'patient.portal_linked': { label: 'Patient account linked', source: 'patients', requires: null },
  'patient.document_uploaded': {
    label: 'Document uploaded',
    source: 'patient-documents',
    requires: 'file.read',
  },
  'patient.document_removed': {
    label: 'Document removed',
    source: 'patient-documents',
    requires: 'file.read',
  },
  'patient.merged_in': { label: 'Duplicate record merged in', source: 'patients', requires: null },
  'patient.merged_into': {
    label: 'Merged into another record',
    source: 'patients',
    requires: null,
  },
};

// Phase 3 contributions (ADR-0029). Summaries never carry clinical text; `requires` gates who sees the event.
const CLINICAL_TIMELINE_TYPES = {
  'appointment.booked': {
    label: 'Appointment booked',
    source: 'appointments',
    requires: 'appointment.read',
  },
  'appointment.confirmed': {
    label: 'Appointment confirmed',
    source: 'appointments',
    requires: 'appointment.read',
  },
  'appointment.rescheduled': {
    label: 'Appointment rescheduled',
    source: 'appointments',
    requires: 'appointment.read',
  },
  'appointment.cancelled': {
    label: 'Appointment cancelled',
    source: 'appointments',
    requires: 'appointment.read',
  },
  'appointment.no_show': {
    label: 'Missed appointment',
    source: 'appointments',
    requires: 'appointment.read',
  },
  'opd.checked_in': { label: 'Checked in', source: 'opd', requires: 'opd.read' },
  'opd.walk_in': { label: 'Walk-in registered', source: 'opd', requires: 'opd.read' },
  'queue.token_issued': { label: 'Queue token issued', source: 'opd', requires: 'queue.read' },
  'encounter.opened': { label: 'Visit opened', source: 'encounters', requires: 'encounter.read' },
  'encounter.started': {
    label: 'Consultation started',
    source: 'encounters',
    requires: 'encounter.read',
  },
  'encounter.completed': {
    label: 'Visit completed',
    source: 'encounters',
    requires: 'encounter.read',
  },
  'encounter.cancelled': {
    label: 'Visit cancelled',
    source: 'encounters',
    requires: 'encounter.read',
  },
  'vitals.recorded': { label: 'Vitals recorded', source: 'clinical', requires: 'vitals.read' },
  'diagnosis.recorded': {
    label: 'Diagnosis recorded',
    source: 'clinical',
    requires: 'diagnosis.read',
  },
  'prescription.issued': {
    label: 'Prescription issued',
    source: 'clinical',
    requires: 'prescription.read',
  },
  'clinical_note.added': {
    label: 'Clinical note added',
    source: 'clinical',
    requires: 'clinical.read',
  },
  'clinical_order.requested': {
    label: 'Order requested',
    source: 'clinical',
    requires: 'clinical.order.read',
  },
};

export const TIMELINE_EVENT_TYPES = Object.freeze({
  ...PATIENT_TIMELINE_TYPES,
  ...CLINICAL_TIMELINE_TYPES,
  ...DIAGNOSTIC_TIMELINE_TYPES,
});

export const TIMELINE_EVENT_TYPE_CODES = Object.freeze(Object.keys(TIMELINE_EVENT_TYPES));
