import mongoose from 'mongoose';
import { PRIORITY_RANK, QUEUE_STATUSES, VISIT_PRIORITIES } from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/**
 * opd_queue — one entry per OPD visit that is, or was, in line for a doctor (ADR-0027).
 *
 * Order is COMPUTED by the server, never stored as an editable position: highest `priorityRank` first, then earliest
 * `orderAt` (arrival, or the moment a skipped patient was put back), then token number. Staff change a patient's
 * place only through audited actions (re-prioritise, skip, re-queue) — there is no "set position" operation.
 * Token numbers are per department per local day and never reused.
 */
const queueSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  // null = department pool: any provider of the department may take the patient.
  providerId: { type: ObjectId, ref: 'User' },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  encounterId: { type: ObjectId, ref: 'Encounter', required: true, immutable: true },
  appointmentId: { type: ObjectId, ref: 'Appointment' },
  queueDate: { type: String, required: true, immutable: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  tokenNumber: { type: Number, required: true, immutable: true, min: 1 },
  tokenLabel: { type: String, required: true, immutable: true },
  priority: { type: String, enum: VISIT_PRIORITIES, default: 'routine' },
  priorityRank: {
    type: Number,
    default: 0,
    min: 0,
    max: Math.max(...Object.values(PRIORITY_RANK)),
  },
  priorityReason: { type: String, maxlength: 300 },
  status: { type: String, enum: QUEUE_STATUSES, default: 'waiting' },
  checkedInAt: { type: Date, required: true, immutable: true },
  orderAt: { type: Date, required: true },
  calledAt: { type: Date },
  calledBy: { type: ObjectId, ref: 'User' },
  callCount: { type: Number, default: 0 },
  consultationStartedAt: { type: Date },
  completedAt: { type: Date },
  skippedAt: { type: Date },
  cancelledAt: { type: Date },
  cancelledBy: { type: ObjectId, ref: 'User' },
  cancelReason: { type: String, maxlength: 300 },
  createdBy: { type: ObjectId, ref: 'User' },
});
queueSchema.index({ encounterId: 1 }, { unique: true }); // an encounter is queued once
queueSchema.index({ departmentId: 1, queueDate: 1, tokenNumber: 1 }, { unique: true });
// The board and "call next": a department's day by status, in service order.
queueSchema.index({
  facilityId: 1,
  departmentId: 1,
  queueDate: 1,
  status: 1,
  priorityRank: -1,
  orderAt: 1,
});
queueSchema.index({ providerId: 1, queueDate: 1, status: 1 });
queueSchema.index({ patientId: 1, queueDate: -1 });

export const QueueEntry = mongoose.model('QueueEntry', queueSchema, 'opd_queue');
