import mongoose from 'mongoose';
import { TIMELINE_EVENT_TYPE_CODES } from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/**
 * patient_timeline_events — append-only event stream (ADR-0023). One document per thing that happened to a
 * patient, contributed by the module that owns it. Events carry a SHORT human summary and a reference to the
 * source record; they never copy clinical or demographic content. Updates and deletes throw.
 */
const timelineSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  type: { type: String, enum: TIMELINE_EVENT_TYPE_CODES, required: true, immutable: true },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', immutable: true },
  actorUserId: { type: ObjectId, ref: 'User', immutable: true },
  summary: { type: String, required: true, maxlength: 200, immutable: true },
  ref: {
    type: { type: String, maxlength: 40 },
    id: { type: String, maxlength: 64 },
  },
  // Set when the event was moved to a surviving patient by a merge.
  viaMergedPatientId: { type: ObjectId, ref: 'Patient' },
});
timelineSchema.index({ patientId: 1, occurredAt: -1, _id: -1 });

const blocked = () => {
  throw new Error('patient_timeline_events is append-only');
};
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'replaceOne',
]) {
  timelineSchema.pre(op, blocked);
}
// The one sanctioned mutation — re-pointing events to the surviving patient during a merge — goes through the
// driver (`PatientTimelineEvent.collection`) inside the merge transaction, deliberately outside these guards.

export const PatientTimelineEvent = mongoose.model(
  'PatientTimelineEvent',
  timelineSchema,
  'patient_timeline_events',
);
