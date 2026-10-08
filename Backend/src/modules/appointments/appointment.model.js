import mongoose from 'mongoose';
import {
  APPOINTMENT_SOURCES,
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  SLOT_HOLDING_STATUSES,
} from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

const historySchema = new mongoose.Schema(
  {
    from: { type: String, enum: [...APPOINTMENT_STATUSES, null] },
    to: { type: String, enum: APPOINTMENT_STATUSES, required: true },
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: 'User' },
    reason: { type: String, maxlength: 300 },
  },
  { _id: false, strict: 'throw' },
);

/**
 * appointments — a booked slot with one provider (ADR-0026).
 *
 * `holdsSlot` is derived from `status` and exists for ONE reason: a partial unique index over (provider, start) so that the
 * database — not only the application — refuses a second claim on the same slot. The service additionally serialises
 * bookings per provider-day inside a transaction (interval overlap cannot be expressed as a unique index).
 *
 * The patient is referenced, never copied. `notes` are INTERNAL staff notes and are never returned to the patient.
 */
const appointmentSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  providerId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  number: { type: String, required: true, immutable: true },
  type: { type: String, enum: APPOINTMENT_TYPES, default: 'consultation' },
  source: { type: String, enum: APPOINTMENT_SOURCES, default: 'reception' },
  startAt: { type: Date, required: true, immutable: true },
  endAt: { type: Date, required: true, immutable: true },
  // The slot as the organization's calendar sees it — what the UI groups and filters by.
  localDate: { type: String, required: true, immutable: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  startTime: { type: String, required: true, immutable: true },
  timezone: { type: String, required: true, immutable: true },
  status: { type: String, enum: APPOINTMENT_STATUSES, default: 'scheduled' },
  holdsSlot: { type: Boolean, default: true },
  reason: { type: String, trim: true, maxlength: 300 },
  notes: { type: String, trim: true, maxlength: 1000 },
  history: { type: [historySchema], default: [] },
  confirmedAt: { type: Date },
  checkedInAt: { type: Date },
  encounterId: { type: ObjectId, ref: 'Encounter' },
  cancellation: {
    at: { type: Date },
    by: { type: ObjectId, ref: 'User' },
    reason: { type: String, maxlength: 300 },
  },
  rescheduledFromId: { type: ObjectId, ref: 'Appointment' },
  rescheduledToId: { type: ObjectId, ref: 'Appointment' },
  createdBy: { type: ObjectId, ref: 'User' },
  updatedBy: { type: ObjectId, ref: 'User' },
});

appointmentSchema.pre('validate', function syncHoldsSlot() {
  this.holdsSlot = SLOT_HOLDING_STATUSES.includes(this.status);
});

// The database-level backstop against double booking.
appointmentSchema.index(
  { providerId: 1, startAt: 1 },
  { unique: true, partialFilterExpression: { holdsSlot: true } },
);
appointmentSchema.index({ organizationId: 1, number: 1 }, { unique: true });
// Calendar / list: a facility's day, filtered by department/provider/status.
appointmentSchema.index({ organizationId: 1, facilityId: 1, localDate: 1, startAt: 1 });
appointmentSchema.index({ providerId: 1, localDate: 1, startAt: 1 }); // provider day view + availability
appointmentSchema.index({ departmentId: 1, localDate: 1, status: 1 });
appointmentSchema.index({ patientId: 1, startAt: -1 }); // patient's appointments (self + chart)
// An appointment is checked in at most once → at most one encounter per appointment.
appointmentSchema.index(
  { encounterId: 1 },
  { unique: true, partialFilterExpression: { encounterId: { $type: 'objectId' } } },
);

export const Appointment = mongoose.model('Appointment', appointmentSchema, 'appointments');
