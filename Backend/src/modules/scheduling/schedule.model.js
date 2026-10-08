import mongoose from 'mongoose';
import { BLOCK_KINDS, SLOT_MINUTES, WEEKDAYS } from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const rangeSchema = new mongoose.Schema(
  {
    start: { type: String, required: true, match: HHMM },
    end: { type: String, required: true, match: HHMM },
  },
  { _id: false, strict: 'throw' },
);
const daySchema = new mongoose.Schema(
  {
    day: { type: String, enum: WEEKDAYS, required: true },
    ranges: { type: [rangeSchema], default: [] },
  },
  { _id: false, strict: 'throw' },
);

/**
 * doctor_schedules — the weekly working pattern of ONE provider at ONE facility department (ADR-0026).
 *
 * The provider is an existing staff `users` document (never a separate "doctor" entity). The pattern is a template:
 * concrete slots are COMPUTED from it on demand (availability), and the appointments collection is the only place a
 * slot is ever claimed — so changing a schedule can never corrupt existing bookings, and there is no slot table to
 * keep in sync. Times are local clock times of the organization's zone; `validFrom/validTo` are local calendar dates.
 */
const scheduleSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  providerId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  slotMinutes: {
    type: Number,
    required: true,
    min: SLOT_MINUTES.min,
    max: SLOT_MINUTES.max,
    validate: { validator: Number.isInteger, message: 'slotMinutes must be a whole number' },
  },
  weekly: {
    type: [daySchema],
    default: [],
    validate: {
      validator: (v) => v.length <= 7 && new Set(v.map((d) => d.day)).size === v.length,
      message: 'One entry per weekday',
    },
  },
  validFrom: { type: String, match: DATE },
  validTo: { type: String, match: DATE },
  notes: { type: String, trim: true, maxlength: 300 },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  statusChangedAt: { type: Date },
  statusChangedBy: { type: ObjectId, ref: 'User' },
  createdBy: { type: ObjectId, ref: 'User' },
  updatedBy: { type: ObjectId, ref: 'User' },
});
// One ACTIVE pattern per provider per place; a deactivated one may be replaced. Also serves "who works here".
scheduleSchema.index(
  { providerId: 1, facilityId: 1, departmentId: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } },
);
scheduleSchema.index({ organizationId: 1, facilityId: 1, departmentId: 1, status: 1 });
scheduleSchema.index({ providerId: 1, status: 1 });

export const DoctorSchedule = mongoose.model('DoctorSchedule', scheduleSchema, 'doctor_schedules');

/**
 * schedule_blocks — periods when a provider is unavailable at ONE facility (leave, a blocked session). Leave that spans
 * facilities is several blocks created together, each inside the creator's authority. Removal is a status change.
 */
const blockSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  providerId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  kind: { type: String, enum: BLOCK_KINDS, required: true },
  startAt: { type: Date, required: true, immutable: true },
  endAt: { type: Date, required: true, immutable: true },
  reason: { type: String, trim: true, maxlength: 300 },
  status: { type: String, enum: ['active', 'removed'], default: 'active' },
  removedAt: { type: Date },
  removedBy: { type: ObjectId, ref: 'User' },
  createdBy: { type: ObjectId, ref: 'User' },
});
// Overlap lookups for one provider over a time window (availability and booking).
blockSchema.index({ providerId: 1, status: 1, startAt: 1 });
blockSchema.index({ organizationId: 1, facilityId: 1, startAt: -1 });

export const ScheduleBlock = mongoose.model('ScheduleBlock', blockSchema, 'schedule_blocks');
