import mongoose from 'mongoose';
import { createSchema, ObjectId, Mixed } from '../../core/db/base-schema.js';

/**
 * patient_merge_records — the permanent, domain-level record of a merge (ADR-0024). The duplicate patient is kept
 * (status `merged`); this document says who merged what into what, why, and exactly what moved, so a merge is
 * explainable and a future "unmerge" is possible. Immutable once written.
 */
const mergeSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  survivorPatientId: { type: ObjectId, ref: 'Patient', required: true, immutable: true },
  mergedPatientId: { type: ObjectId, ref: 'Patient', required: true, immutable: true },
  survivorMrn: { type: String, required: true, immutable: true },
  mergedMrn: { type: String, required: true, immutable: true },
  reason: { type: String, required: true, maxlength: 300, immutable: true },
  mergedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  mergedAt: { type: Date, required: true, immutable: true },
  filledFields: { type: [String], default: [], immutable: true },
  moved: { type: Mixed, immutable: true }, // counts + ids of identifiers/contacts/documents/events re-pointed
});
mergeSchema.index({ mergedPatientId: 1 }, { unique: true }); // a patient can be merged away only once
mergeSchema.index({ survivorPatientId: 1, mergedAt: -1 });

export const PatientMergeRecord = mongoose.model(
  'PatientMergeRecord',
  mergeSchema,
  'patient_merge_records',
);
