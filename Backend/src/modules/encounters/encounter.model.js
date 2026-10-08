import mongoose from 'mongoose';
import {
  CONSULTATION_SECTION_KEYS,
  CONSULTATION_SECTIONS,
  ENCOUNTER_SOURCES,
  ENCOUNTER_STATUSES,
  ENCOUNTER_TYPES,
  VISIT_PRIORITIES,
} from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

const sectionFields = Object.fromEntries(
  CONSULTATION_SECTION_KEYS.map((k) => [
    k,
    { type: String, trim: true, maxlength: CONSULTATION_SECTIONS[k].max },
  ]),
);

const consultationSchema = new mongoose.Schema(
  {
    ...sectionFields,
    followUp: {
      date: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
      instructions: { type: String, trim: true, maxlength: 1000 },
    },
    // Optimistic-concurrency token: every save states the revision it was based on; a stale save is refused, so two
    // people editing never overwrite each other silently.
    revision: { type: Number, default: 0, min: 0 },
    savedAt: { type: Date },
    savedBy: { type: ObjectId, ref: 'User' },
  },
  { _id: false, strict: 'throw' },
);

/**
 * encounters — the central clinical object: one patient visit (ADR-0028). An appointment is a PLAN; an encounter is the
 * VISIT. They are linked, not merged: walk-ins and direct encounters have no appointment.
 *
 * Clinical content lives in its own collections (vitals, diagnoses, notes, prescriptions, orders) keyed by `encounterId`;
 * only the working consultation draft is embedded, because it is one bounded, single-author document edited as a whole.
 * Once the encounter is completed the consultation is frozen; later additions are addendum notes.
 */
const encounterSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  // The treating provider. null until a doctor takes a walk-in from the department pool.
  providerId: { type: ObjectId, ref: 'User' },
  number: { type: String, required: true, immutable: true },
  type: { type: String, enum: ENCOUNTER_TYPES, default: 'opd', immutable: true },
  source: { type: String, enum: ENCOUNTER_SOURCES, required: true, immutable: true },
  status: { type: String, enum: ENCOUNTER_STATUSES, default: 'registered' },
  // Derived from status; backs the "one open encounter per patient per department" unique index.
  isOpen: { type: Boolean, default: true },
  appointmentId: { type: ObjectId, ref: 'Appointment', immutable: true },
  queueEntryId: { type: ObjectId, ref: 'QueueEntry' },
  reason: { type: String, trim: true, maxlength: 300 },
  priority: { type: String, enum: VISIT_PRIORITIES, default: 'routine' },
  // Payer / visit metadata foundation — billing (Phase 10) will reference, not replace, this.
  payer: {
    kind: { type: String, enum: ['self', 'insurance', 'corporate', 'other'], default: 'self' },
    reference: { type: String, trim: true, maxlength: 80 },
  },
  localDate: { type: String, required: true, immutable: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  registeredAt: { type: Date, required: true, immutable: true },
  waitingAt: { type: Date },
  startedAt: { type: Date },
  startedBy: { type: ObjectId, ref: 'User' },
  completedAt: { type: Date },
  completedBy: { type: ObjectId, ref: 'User' },
  cancelledAt: { type: Date },
  cancelledBy: { type: ObjectId, ref: 'User' },
  cancelReason: { type: String, maxlength: 300 },
  consultation: { type: consultationSchema, default: () => ({ revision: 0 }) },
  createdBy: { type: ObjectId, ref: 'User' },
  updatedBy: { type: ObjectId, ref: 'User' },
});
encounterSchema.pre('validate', function syncOpen() {
  this.isOpen = !['completed', 'cancelled'].includes(this.status);
});

encounterSchema.index({ organizationId: 1, number: 1 }, { unique: true });
encounterSchema.index(
  { appointmentId: 1 },
  { unique: true, partialFilterExpression: { appointmentId: { $type: 'objectId' } } },
);
// A patient cannot be registered twice into the same department while a visit is still open.
encounterSchema.index(
  { patientId: 1, departmentId: 1 },
  { unique: true, partialFilterExpression: { isOpen: true } },
);
encounterSchema.index({ organizationId: 1, facilityId: 1, localDate: 1, status: 1 });
encounterSchema.index({ departmentId: 1, localDate: 1, status: 1 });
encounterSchema.index({ providerId: 1, status: 1, registeredAt: -1 });
encounterSchema.index({ patientId: 1, registeredAt: -1 });

export const Encounter = mongoose.model('Encounter', encounterSchema, 'encounters');
