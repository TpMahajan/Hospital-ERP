import mongoose from 'mongoose';
import { DOCUMENT_CLASSIFICATIONS } from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/**
 * patient_documents — METADATA only (ADR-0022). The bytes live in object storage under a server-generated,
 * tenant-prefixed key (`hospitals/{org}/patients/{patient}/documents/…`). `objectKey` never leaves the API:
 * clients receive the document id and a short-lived signed URL issued after authorization.
 *
 * `patientId` is the CURRENT owner. A merge re-points it to the surviving patient and keeps the original in
 * `originalPatientId`; the key (which embeds the original id) is an opaque path, never used for authorization.
 * Documents are never physically deleted by the application: `status: deleted` revokes access, the object is retained.
 */
const documentSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  originalPatientId: { type: ObjectId, ref: 'Patient', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility' },
  objectKey: { type: String, required: true, immutable: true, maxlength: 1024 },
  filename: { type: String, required: true, maxlength: 120 },
  title: { type: String, trim: true, maxlength: 150 },
  mimeType: { type: String, required: true, maxlength: 120 },
  size: { type: Number, required: true, min: 1 },
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  classification: { type: String, enum: DOCUMENT_CLASSIFICATIONS, required: true },
  status: { type: String, enum: ['active', 'deleted'], default: 'active' },
  uploadedBy: { type: ObjectId, ref: 'User', required: true },
  deletedAt: { type: Date },
  deletedBy: { type: ObjectId, ref: 'User' },
  deleteReason: { type: String, maxlength: 300 },
});
documentSchema.index({ patientId: 1, status: 1, createdAt: -1 }); // a patient's documents
documentSchema.index({ objectKey: 1 }, { unique: true });
documentSchema.index({ originalPatientId: 1 }); // merge bookkeeping

export const PatientDocument = mongoose.model(
  'PatientDocument',
  documentSchema,
  'patient_documents',
);
