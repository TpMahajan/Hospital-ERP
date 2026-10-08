import mongoose from 'mongoose';
import {
  DIAGNOSTIC_LOOKUP_KINDS,
  DIAGNOSTIC_PRIORITIES,
  DIAGNOSTIC_TYPES,
  DX_ITEM_STATUSES,
  DX_ORDER_STATUSES,
  LAB_RESULT_STATUSES,
  LATERALITIES,
  REPORT_STATUSES,
  RESULT_FLAG_CODES,
  RESULT_VALUE_TYPES,
  REVIEW_SUBJECT_TYPES,
  SPECIMEN_STATUSES,
  STUDY_STATUSES,
} from '@hospital-erp/shared';
import { createSchema, Mixed, ObjectId } from '../../core/db/base-schema.js';
import { searchable } from '../../core/db/searchable.js';

/**
 * Diagnostics collections (ADR-0032 … ADR-0036). The unit of work is the ORDER ITEM — one investigation — kept in its own
 * collection so that every state change is a single-document atomic update with a status precondition (two collectors
 * cannot both collect a tube; two verifiers cannot both verify), and so worklists are plain indexed queries instead of
 * array unwinds. An order is a header whose `status` is derived from its items.
 *
 * Every record copies the scope fields it is authorized by (organization, facility, ORDERING department, and the
 * PERFORMING department where the work is done) so list queries and authorization never need a join.
 */

const scope = () => ({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  // The clinical (ordering) department — what doctors' and the patient's records are scoped by.
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  // Where the work is performed (laboratory / radiology department). Null = facility-level only.
  performingDepartmentId: { type: ObjectId, ref: 'Department', immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  encounterId: { type: ObjectId, ref: 'Encounter', required: true, immutable: true },
});

// ---------------------------------------------------------------------------------------------- lookups

/**
 * diagnostic_lookups — configurable vocabularies that are DATA: specimen types, specimen rejection reasons, imaging
 * modalities. Seeded with defaults per organization on first use; an organization may add, rename or retire entries
 * (retiring keeps old records readable).
 */
const lookupSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  kind: { type: String, enum: DIAGNOSTIC_LOOKUP_KINDS, required: true, immutable: true },
  code: { type: String, required: true, immutable: true, match: /^[a-z][a-z0-9_]{1,39}$/ },
  label: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
  sortOrder: { type: Number, default: 100, min: 0, max: 10000 },
  active: { type: Boolean, default: true },
});
lookupSchema.index({ organizationId: 1, kind: 1, code: 1 }, { unique: true });
lookupSchema.index({ organizationId: 1, kind: 1, active: 1, sortOrder: 1 });
export const DiagnosticLookup = mongoose.model(
  'DiagnosticLookup',
  lookupSchema,
  'diagnostic_lookups',
);

// ---------------------------------------------------------------------------------------------- catalog

const rangeSchema = new mongoose.Schema(
  {
    sex: { type: String, enum: ['any', 'male', 'female'], default: 'any' },
    ageMinYears: { type: Number, min: 0, max: 150 },
    ageMaxYears: { type: Number, min: 0, max: 150 },
    low: { type: Number },
    high: { type: Number },
    criticalLow: { type: Number },
    criticalHigh: { type: Number },
    text: { type: String, trim: true, maxlength: 120 },
  },
  { _id: false, strict: 'throw' },
);

/** One measurable (or describable) part of an investigation: haemoglobin, WBC, "culture result" … */
export const parameterSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, match: /^[a-z][a-z0-9_]{0,39}$/ },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    valueType: { type: String, enum: RESULT_VALUE_TYPES, required: true },
    unit: { type: String, trim: true, maxlength: 24 },
    decimals: { type: Number, min: 0, max: 6 },
    required: { type: Boolean, default: true },
    options: { type: [{ type: String, trim: true, maxlength: 40 }], default: undefined },
    abnormalValues: { type: [{ type: String, trim: true, maxlength: 40 }], default: undefined },
    ranges: { type: [rangeSchema], default: undefined },
  },
  { _id: false, strict: 'throw' },
);

/**
 * diagnostic_catalog — the investigation catalog (laboratory tests and imaging studies). Not hard-coded anywhere: a
 * hospital configures it. `parameters` define the RESULT STRUCTURE of a laboratory investigation (a profile has many, a
 * single test one, a culture a free-text row); an imaging investigation has none and is reported as findings + impression.
 */
const catalogSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  code: { type: String, required: true, immutable: true, match: /^[A-Z0-9][A-Z0-9_.-]{1,29}$/ },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  shortName: { type: String, trim: true, maxlength: 40 },
  category: { type: String, trim: true, maxlength: 60 },
  type: { type: String, enum: DIAGNOSTIC_TYPES, required: true, immutable: true },
  description: { type: String, trim: true, maxlength: 500 },
  specimenType: { type: String, match: /^[a-z][a-z0-9_]{1,39}$/ }, // lookup code (laboratory)
  preparation: { type: String, trim: true, maxlength: 500 },
  fastingRequired: { type: Boolean, default: false },
  fastingHours: { type: Number, min: 1, max: 24 },
  turnaroundMinutes: { type: Number, min: 1, max: 43200 },
  modality: { type: String, match: /^[a-z][a-z0-9_]{1,39}$/ }, // lookup code (radiology)
  defaultBodyPart: { type: String, trim: true, maxlength: 80 },
  performingDepartmentId: { type: ObjectId, ref: 'Department' },
  facilityIds: { type: [ObjectId], default: [], validate: (v) => v.length <= 50 }, // empty = every facility
  parameters: {
    type: [parameterSchema],
    default: [],
    validate: { validator: (v) => v.length <= 60, message: 'At most 60 parameters' },
  },
  metadata: { type: Mixed },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  statusChangedAt: { type: Date },
  statusChangedBy: { type: ObjectId, ref: 'User' },
  statusReason: { type: String, maxlength: 300 },
  createdBy: { type: ObjectId, ref: 'User' },
  updatedBy: { type: ObjectId, ref: 'User' },
});
searchable(catalogSchema, (c) => [c.code, c.name, c.shortName, c.category]);
catalogSchema.index({ organizationId: 1, code: 1 }, { unique: true });
catalogSchema.index({ organizationId: 1, type: 1, status: 1, name: 1 });
catalogSchema.index({ organizationId: 1, searchTokens: 1 });
export const DiagnosticCatalogItem = mongoose.model(
  'DiagnosticCatalogItem',
  catalogSchema,
  'diagnostic_catalog',
);

// ---------------------------------------------------------------------------------------------- orders

/**
 * diagnostic_orders — one request, to one performing service (laboratory OR radiology), for one or more investigations.
 * Extends the Phase 3 clinical order foundation: `clinicalOrderId` links the generic `clinical_orders` row, whose status
 * mirrors this one so the visit's Orders list stays truthful. `status` is derived from the items.
 */
const orderSchema = createSchema({
  ...scope(),
  clinicalOrderId: { type: ObjectId, ref: 'ClinicalOrder', immutable: true },
  number: { type: String, required: true, immutable: true },
  type: { type: String, enum: DIAGNOSTIC_TYPES, required: true, immutable: true },
  priority: { type: String, enum: DIAGNOSTIC_PRIORITIES, default: 'routine' },
  priorityRank: { type: Number, default: 0 },
  clinicalIndication: { type: String, trim: true, maxlength: 1000 },
  orderedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  status: { type: String, enum: DX_ORDER_STATUSES, default: 'placed' },
  itemCount: { type: Number, required: true, immutable: true },
  placedAt: { type: Date, required: true, immutable: true },
  acceptedAt: { type: Date },
  acceptedBy: { type: ObjectId, ref: 'User' },
  completedAt: { type: Date },
  cancelledAt: { type: Date },
  cancelledBy: { type: ObjectId, ref: 'User' },
  cancelReason: { type: String, maxlength: 300 },
  rejectedAt: { type: Date },
  rejectedBy: { type: ObjectId, ref: 'User' },
  rejectReason: { type: String, maxlength: 300 },
  revision: { type: Number, default: 0 },
});
orderSchema.index({ organizationId: 1, number: 1 }, { unique: true });
orderSchema.index({ encounterId: 1, placedAt: -1 });
orderSchema.index({ patientId: 1, placedAt: -1 });
// The performing department's worklist: a facility's orders of one type by status, urgent first.
orderSchema.index({
  organizationId: 1,
  facilityId: 1,
  type: 1,
  status: 1,
  priorityRank: -1,
  placedAt: 1,
});
orderSchema.index({ orderedBy: 1, placedAt: -1 });
export const DiagnosticOrder = mongoose.model('DiagnosticOrder', orderSchema, 'diagnostic_orders');

/**
 * diagnostic_order_items — one investigation of an order and its progress. The catalog definition is SNAPSHOTTED here
 * (name, specimen, preparation, result parameters …) so editing the catalog never alters work already in flight.
 */
const itemSchema = createSchema({
  ...scope(),
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  seq: { type: Number, required: true, immutable: true },
  investigationId: {
    type: ObjectId,
    ref: 'DiagnosticCatalogItem',
    required: true,
    immutable: true,
  },
  type: { type: String, enum: DIAGNOSTIC_TYPES, required: true, immutable: true },
  code: { type: String, required: true, immutable: true },
  name: { type: String, required: true, immutable: true },
  shortName: { type: String },
  category: { type: String },
  specimenType: { type: String },
  fastingRequired: { type: Boolean, default: false },
  fastingHours: { type: Number },
  preparation: { type: String },
  turnaroundMinutes: { type: Number },
  modality: { type: String },
  defaultBodyPart: { type: String },
  parameters: { type: [parameterSchema], default: [] },
  priority: { type: String, enum: DIAGNOSTIC_PRIORITIES, default: 'routine' },
  priorityRank: { type: Number, default: 0 },
  status: { type: String, enum: DX_ITEM_STATUSES, default: 'placed' },
  recollectionRequired: { type: Boolean, default: false },
  lastRejection: { code: { type: String }, label: { type: String } },
  specimenId: { type: ObjectId, ref: 'Specimen' },
  resultId: { type: ObjectId, ref: 'LabResult' },
  studyId: { type: ObjectId, ref: 'RadiologyStudy' },
  // Roll-ups kept on the item so the doctor's results inbox is one indexed query (maintained by the services).
  abnormal: { type: Boolean, default: false },
  critical: { type: Boolean, default: false },
  contentVersion: { type: Number, default: 0 },
  reviewStatus: { type: String, enum: ['none', 'pending', 'reviewed'], default: 'none' },
  verifiedAt: { type: Date },
  completedAt: { type: Date },
  orderedBy: { type: ObjectId, ref: 'User', immutable: true },
});
itemSchema.index({ orderId: 1, seq: 1 }, { unique: true });
itemSchema.index({ orderId: 1, investigationId: 1 }, { unique: true });
itemSchema.index({
  organizationId: 1,
  facilityId: 1,
  type: 1,
  status: 1,
  priorityRank: -1,
  createdAt: 1,
});
itemSchema.index({ patientId: 1, createdAt: -1 });
// Doctor's results inbox: completed items by review state, newest first.
itemSchema.index({
  organizationId: 1,
  departmentId: 1,
  status: 1,
  reviewStatus: 1,
  verifiedAt: -1,
});
export const DiagnosticOrderItem = mongoose.model(
  'DiagnosticOrderItem',
  itemSchema,
  'diagnostic_order_items',
);

// ---------------------------------------------------------------------------------------------- specimens

/** specimens — one collected container; may serve several investigations that need the same specimen type. */
const specimenSchema = createSchema({
  ...scope(),
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  itemIds: { type: [ObjectId], required: true, immutable: true },
  specimenNumber: { type: String, required: true, immutable: true },
  accessionNumber: { type: String, required: true, immutable: true },
  specimenType: { type: String, required: true, immutable: true },
  specimenTypeLabel: { type: String, immutable: true },
  container: { type: String, trim: true, maxlength: 40 },
  status: { type: String, enum: SPECIMEN_STATUSES, default: 'collected' },
  collectedAt: { type: Date, required: true },
  collectedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  collectionLocation: { type: String, trim: true, maxlength: 60 },
  note: { type: String, trim: true, maxlength: 300 },
  receivedAt: { type: Date },
  receivedBy: { type: ObjectId, ref: 'User' },
  processingAt: { type: Date },
  processingBy: { type: ObjectId, ref: 'User' },
  completedAt: { type: Date },
  rejectedAt: { type: Date },
  rejectedBy: { type: ObjectId, ref: 'User' },
  rejectionCode: { type: String },
  rejectionLabel: { type: String },
  rejectionNote: { type: String, maxlength: 300 },
});
specimenSchema.index({ organizationId: 1, specimenNumber: 1 }, { unique: true });
specimenSchema.index({ organizationId: 1, accessionNumber: 1 }, { unique: true });
specimenSchema.index({ orderId: 1 });
specimenSchema.index({ patientId: 1, collectedAt: -1 });
specimenSchema.index({ organizationId: 1, facilityId: 1, status: 1, collectedAt: -1 });
export const Specimen = mongoose.model('Specimen', specimenSchema, 'specimens');

// ---------------------------------------------------------------------------------------------- laboratory results

const rowSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    valueType: { type: String, enum: RESULT_VALUE_TYPES, required: true },
    value: { type: String, maxlength: 500, default: '' },
    unit: { type: String },
    referenceText: { type: String, maxlength: 120 },
    flag: { type: String, enum: RESULT_FLAG_CODES, default: 'none' },
    note: { type: String, trim: true, maxlength: 200 },
    required: { type: Boolean, default: true },
  },
  { _id: false, strict: 'throw' },
);

/**
 * laboratory_results — the structured result of ONE investigation: one row per parameter. Entry, submission and
 * verification are separate steps; once verified the content is only ever changed by an AMENDMENT, which appends a new
 * immutable version (`diagnostic_report_versions`) and keeps every earlier one.
 */
const labResultSchema = createSchema({
  ...scope(),
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  itemId: { type: ObjectId, ref: 'DiagnosticOrderItem', required: true, immutable: true },
  specimenIds: { type: [ObjectId], default: [] },
  status: { type: String, enum: LAB_RESULT_STATUSES, default: 'draft' },
  rows: { type: [rowSchema], default: [], validate: (v) => v.length <= 60 },
  interpretation: { type: String, trim: true, maxlength: 2000 },
  revision: { type: Number, default: 0 },
  contentVersion: { type: Number, default: 0 },
  amendmentCount: { type: Number, default: 0 },
  enteredBy: { type: ObjectId, ref: 'User' },
  enteredAt: { type: Date },
  submittedBy: { type: ObjectId, ref: 'User' },
  submittedAt: { type: Date },
  verifiedBy: { type: ObjectId, ref: 'User' },
  verifiedAt: { type: Date },
  amendedBy: { type: ObjectId, ref: 'User' },
  amendedAt: { type: Date },
  returnedBy: { type: ObjectId, ref: 'User' },
  returnedAt: { type: Date },
  returnReason: { type: String, maxlength: 300 },
});
labResultSchema.index({ itemId: 1 }, { unique: true });
labResultSchema.index({ orderId: 1 });
labResultSchema.index({ patientId: 1, verifiedAt: -1 });
labResultSchema.index({ organizationId: 1, facilityId: 1, status: 1, submittedAt: 1 });
export const LabResult = mongoose.model('LabResult', labResultSchema, 'laboratory_results');

// ---------------------------------------------------------------------------------------------- radiology

/** radiology_studies — one imaging study for one order item: scheduled, acquired, then reported (`diagnostic_reports`). */
const studySchema = createSchema({
  ...scope(),
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  itemId: { type: ObjectId, ref: 'DiagnosticOrderItem', required: true, immutable: true },
  accessionNumber: { type: String, required: true, immutable: true },
  modality: { type: String, required: true },
  modalityLabel: { type: String },
  bodyPart: { type: String, trim: true, maxlength: 80 },
  laterality: { type: String, enum: LATERALITIES, default: 'not_applicable' },
  scheduledStart: { type: Date, required: true },
  scheduledEnd: { type: Date, required: true },
  durationMinutes: { type: Number, min: 5, max: 480 },
  room: { type: String, trim: true, maxlength: 40 },
  studyDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  status: { type: String, enum: STUDY_STATUSES, default: 'scheduled' },
  technicianId: { type: ObjectId, ref: 'User' },
  startedAt: { type: Date },
  completedAt: { type: Date },
  notes: { type: String, trim: true, maxlength: 500 },
  cancelledAt: { type: Date },
  cancelledBy: { type: ObjectId, ref: 'User' },
  cancelReason: { type: String, maxlength: 300 },
  reportId: { type: ObjectId, ref: 'DiagnosticReport' },
  // Denormalized from the report so the reporting queues are one indexed query.
  reportStatus: { type: String, enum: ['none', 'draft', 'submitted', 'verified'], default: 'none' },
  // Extension points for a later PACS / DICOM integration (nothing is implemented against them).
  studyInstanceUid: { type: String, trim: true, maxlength: 64 },
  externalStudyId: { type: String, trim: true, maxlength: 64 },
  pacsRef: { type: String, trim: true, maxlength: 200 },
  dicomMetadataRef: { type: String, trim: true, maxlength: 200 },
});
studySchema.index({ organizationId: 1, accessionNumber: 1 }, { unique: true });
// One live study per order item: a double-click or a race can never schedule it twice.
studySchema.index(
  { itemId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['scheduled', 'in_progress', 'completed'] } },
  },
);
studySchema.index({ organizationId: 1, facilityId: 1, status: 1, scheduledStart: 1 });
studySchema.index({ facilityId: 1, room: 1, scheduledStart: 1 });
studySchema.index({ organizationId: 1, facilityId: 1, status: 1, reportStatus: 1, completedAt: 1 });
studySchema.index({ patientId: 1, studyDate: -1 });
export const RadiologyStudy = mongoose.model('RadiologyStudy', studySchema, 'radiology_studies');

/** diagnostic_reports — the narrative report of one study: findings and impression, with its own draft → verified flow. */
const reportSchema = createSchema({
  ...scope(),
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  itemId: { type: ObjectId, ref: 'DiagnosticOrderItem', required: true, immutable: true },
  studyId: { type: ObjectId, ref: 'RadiologyStudy', required: true, immutable: true },
  status: { type: String, enum: REPORT_STATUSES, default: 'draft' },
  technique: { type: String, trim: true, maxlength: 2000 },
  findings: { type: String, trim: true, maxlength: 8000 },
  impression: { type: String, trim: true, maxlength: 4000 },
  revision: { type: Number, default: 0 },
  contentVersion: { type: Number, default: 0 },
  amendmentCount: { type: Number, default: 0 },
  authorId: { type: ObjectId, ref: 'User' },
  savedAt: { type: Date },
  submittedBy: { type: ObjectId, ref: 'User' },
  submittedAt: { type: Date },
  verifiedBy: { type: ObjectId, ref: 'User' },
  verifiedAt: { type: Date },
  amendedBy: { type: ObjectId, ref: 'User' },
  amendedAt: { type: Date },
  returnedBy: { type: ObjectId, ref: 'User' },
  returnedAt: { type: Date },
  returnReason: { type: String, maxlength: 300 },
});
reportSchema.index({ studyId: 1 }, { unique: true });
reportSchema.index({ orderId: 1 });
reportSchema.index({ patientId: 1, verifiedAt: -1 });
reportSchema.index({ organizationId: 1, facilityId: 1, status: 1, submittedAt: 1 });
export const DiagnosticReport = mongoose.model(
  'DiagnosticReport',
  reportSchema,
  'diagnostic_reports',
);

/**
 * diagnostic_report_versions — IMMUTABLE history of verified content (laboratory results and radiology reports). Version 1
 * is written at verification, every amendment appends the next. Nothing here is ever updated or deleted: the previous
 * values of a corrected result are always recoverable.
 */
const versionSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  performingDepartmentId: { type: ObjectId, ref: 'Department', immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  subjectType: { type: String, enum: REVIEW_SUBJECT_TYPES, required: true, immutable: true },
  subjectId: { type: ObjectId, required: true, immutable: true },
  version: { type: Number, required: true, immutable: true },
  kind: { type: String, enum: ['verified', 'amended'], required: true, immutable: true },
  content: { type: Mixed, required: true, immutable: true },
  reason: { type: String, maxlength: 300, immutable: true },
  actorId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  at: { type: Date, required: true, immutable: true },
});
versionSchema.index({ subjectType: 1, subjectId: 1, version: 1 }, { unique: true });
versionSchema.index({ patientId: 1, at: -1 });
const blocked = () => {
  throw new Error('diagnostic_report_versions is append-only');
};
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'replaceOne',
])
  versionSchema.pre(op, blocked);
export const DiagnosticVersion = mongoose.model(
  'DiagnosticVersion',
  versionSchema,
  'diagnostic_report_versions',
);

// ---------------------------------------------------------------------------------------------- reviews & attachments

/** diagnostic_reviews — a clinician acknowledging a verified result at a specific content version (an amendment needs a new review). */
const reviewSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  encounterId: { type: ObjectId, ref: 'Encounter', immutable: true },
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  itemId: { type: ObjectId, ref: 'DiagnosticOrderItem', required: true, immutable: true },
  subjectType: { type: String, enum: REVIEW_SUBJECT_TYPES, required: true, immutable: true },
  subjectId: { type: ObjectId, required: true, immutable: true },
  contentVersion: { type: Number, required: true, immutable: true },
  reviewedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  reviewedAt: { type: Date, required: true, immutable: true },
  note: { type: String, trim: true, maxlength: 300, immutable: true },
});
reviewSchema.index(
  { subjectType: 1, subjectId: 1, contentVersion: 1, reviewedBy: 1 },
  { unique: true },
);
reviewSchema.index({ patientId: 1, reviewedAt: -1 });
reviewSchema.index({ itemId: 1, contentVersion: -1 });
export const DiagnosticReview = mongoose.model(
  'DiagnosticReview',
  reviewSchema,
  'diagnostic_reviews',
);

/**
 * diagnostic_attachments — metadata only; the bytes live in S3 behind the storage abstraction (private, signed URLs, never a
 * raw bucket URL). `patientVisible` marks a document the patient may open once the order's results are released.
 */
const attachmentSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  performingDepartmentId: { type: ObjectId, ref: 'Department', immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  orderId: { type: ObjectId, ref: 'DiagnosticOrder', required: true, immutable: true },
  itemId: { type: ObjectId, ref: 'DiagnosticOrderItem', immutable: true },
  objectKey: { type: String, required: true, immutable: true },
  filename: { type: String, required: true },
  title: { type: String, trim: true, maxlength: 120 },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  sha256: { type: String },
  patientVisible: { type: Boolean, default: false },
  status: { type: String, enum: ['active', 'deleted'], default: 'active' },
  uploadedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  deletedAt: { type: Date },
  deletedBy: { type: ObjectId, ref: 'User' },
  deleteReason: { type: String, maxlength: 300 },
});
attachmentSchema.index({ orderId: 1, status: 1, createdAt: -1 });
attachmentSchema.index({ patientId: 1, status: 1 });
export const DiagnosticAttachment = mongoose.model(
  'DiagnosticAttachment',
  attachmentSchema,
  'diagnostic_attachments',
);
