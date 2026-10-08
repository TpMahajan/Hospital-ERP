import mongoose from 'mongoose';
import {
  CODING_SYSTEMS,
  DIAGNOSIS_RANKS,
  DIAGNOSIS_TYPES,
  DURATION_UNITS,
  MEDICATION_ROUTES,
  NOTE_STATUSES,
  NOTE_TYPES,
  ORDER_PRIORITIES,
  ORDER_STATUSES,
  ORDER_TYPES,
  PRESCRIPTION_STATUSES,
  VITAL_RANGES,
} from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';

/** Every clinical record carries its full scope so list queries and authorization never need a join. */
const scope = () => ({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
  facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
  departmentId: { type: ObjectId, ref: 'Department', required: true, immutable: true },
  patientId: { type: ObjectId, ref: 'Patient', required: true },
  encounterId: { type: ObjectId, ref: 'Encounter', required: true, immutable: true },
});

// ------------------------------------------------------------------------------------------------ vitals
const vital = (k) => ({
  type: Number,
  min: VITAL_RANGES[k].min,
  max: VITAL_RANGES[k].max,
});

/**
 * vitals — one measurement SET (a nurse's round), immutable once recorded. A wrong entry is voided with a reason
 * (`entered_in_error`) and a new set is recorded; values are never edited. The system stores what was measured and
 * never classifies it (no "normal/abnormal" flags — the brief forbids inventing clinical interpretation).
 */
const vitalsSchema = createSchema({
  ...scope(),
  recordedAt: { type: Date, required: true, immutable: true },
  recordedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  temperatureC: { ...vital('temperatureC'), immutable: true },
  heartRate: { ...vital('heartRate'), immutable: true },
  respiratoryRate: { ...vital('respiratoryRate'), immutable: true },
  systolic: { ...vital('systolic'), immutable: true },
  diastolic: { ...vital('diastolic'), immutable: true },
  spo2: { ...vital('spo2'), immutable: true },
  heightCm: { ...vital('heightCm'), immutable: true },
  weightKg: { ...vital('weightKg'), immutable: true },
  bmi: { type: Number, immutable: true },
  painScore: { ...vital('painScore'), immutable: true },
  note: { type: String, trim: true, maxlength: 300, immutable: true },
  status: { type: String, enum: ['active', 'entered_in_error'], default: 'active' },
  voidedAt: { type: Date },
  voidedBy: { type: ObjectId, ref: 'User' },
  voidReason: { type: String, maxlength: 300 },
});
vitalsSchema.index({ encounterId: 1, recordedAt: -1 });
vitalsSchema.index({ patientId: 1, recordedAt: -1 }); // trends across visits
export const Vitals = mongoose.model('Vitals', vitalsSchema, 'vitals');

// ------------------------------------------------------------------------------------------------ diagnoses
/**
 * diagnoses — a clinician's diagnosis for one encounter. Free text first (`text`), with an OPTIONAL `coding` pair so a
 * terminology service (ICD-10/11, SNOMED) can be introduced later without migrating this collection. There is at most one
 * ACTIVE primary diagnosis per encounter (partial unique index).
 */
const diagnosisSchema = createSchema({
  ...scope(),
  providerId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  text: { type: String, required: true, trim: true, minlength: 2, maxlength: 300 },
  type: { type: String, enum: DIAGNOSIS_TYPES, default: 'provisional' },
  rank: { type: String, enum: DIAGNOSIS_RANKS, default: 'secondary' },
  coding: {
    system: { type: String, enum: CODING_SYSTEMS },
    code: { type: String, trim: true, maxlength: 30 },
  },
  notes: { type: String, trim: true, maxlength: 1000 },
  status: { type: String, enum: ['active', 'entered_in_error'], default: 'active' },
  recordedAt: { type: Date, required: true, immutable: true },
  voidedAt: { type: Date },
  voidedBy: { type: ObjectId, ref: 'User' },
  voidReason: { type: String, maxlength: 300 },
  updatedBy: { type: ObjectId, ref: 'User' },
});
diagnosisSchema.index({ encounterId: 1, status: 1, recordedAt: 1 });
diagnosisSchema.index({ patientId: 1, recordedAt: -1 });
diagnosisSchema.index(
  { encounterId: 1 },
  { unique: true, partialFilterExpression: { rank: 'primary', status: 'active' } },
);
export const Diagnosis = mongoose.model('Diagnosis', diagnosisSchema, 'diagnoses');

// ------------------------------------------------------------------------------------------------ notes
const amendmentSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, maxlength: 300 },
    // The text this amendment REPLACED — the prior version is never lost.
    previousContent: { type: String, required: true },
  },
  { _id: false, strict: 'throw' },
);

/**
 * clinical_notes — authored narrative notes. A `draft` is editable by its author (revision-checked); `final` is signed
 * and read-only: the ONLY way to change it is an amendment, which requires a reason and keeps the replaced text.
 */
const noteSchema = createSchema({
  ...scope(),
  authorId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  type: { type: String, enum: NOTE_TYPES, required: true, immutable: true },
  title: { type: String, trim: true, maxlength: 120 },
  content: { type: String, required: true, trim: true, minlength: 1, maxlength: 10000 },
  status: { type: String, enum: NOTE_STATUSES, default: 'draft' },
  revision: { type: Number, default: 0 },
  finalizedAt: { type: Date },
  amendments: {
    type: [amendmentSchema],
    default: [],
    validate: { validator: (v) => v.length <= 25, message: 'At most 25 amendments' },
  },
});
noteSchema.index({ encounterId: 1, createdAt: -1 });
noteSchema.index({ patientId: 1, createdAt: -1 });
export const ClinicalNote = mongoose.model('ClinicalNote', noteSchema, 'clinical_notes');

// ------------------------------------------------------------------------------------------------ prescriptions
const itemSchema = new mongoose.Schema(
  {
    medicationName: { type: String, required: true, trim: true, maxlength: 150 },
    dosage: { type: String, required: true, trim: true, maxlength: 60 },
    route: { type: String, enum: MEDICATION_ROUTES, default: 'oral' },
    frequency: { type: String, required: true, trim: true, maxlength: 60 },
    duration: {
      value: { type: Number, min: 1, max: 365 },
      unit: { type: String, enum: DURATION_UNITS },
    },
    quantity: { type: Number, min: 1, max: 9999 },
    instructions: { type: String, trim: true, maxlength: 300 },
  },
  { strict: 'throw' },
);

/**
 * prescriptions — a prescription FOUNDATION (ADR-0028): what the doctor prescribed, nothing about stock or dispensing
 * (Phase 7). Items are embedded: they are bounded (≤ 30), written as one unit and share the prescription's lifecycle.
 * `draft` is editable (revision-checked); `issued` is immutable; an issued prescription is only ever cancelled, with a
 * reason. One DRAFT per encounter at a time (partial unique index) — a double-click can never create two.
 */
const prescriptionSchema = createSchema({
  ...scope(),
  providerId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  number: { type: String, required: true, immutable: true },
  status: { type: String, enum: PRESCRIPTION_STATUSES, default: 'draft' },
  notes: { type: String, trim: true, maxlength: 1000 },
  items: {
    type: [itemSchema],
    default: [],
    validate: { validator: (v) => v.length <= 30, message: 'At most 30 items' },
  },
  revision: { type: Number, default: 0 },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  issuedAt: { type: Date },
  cancelledAt: { type: Date },
  cancelledBy: { type: ObjectId, ref: 'User' },
  cancelReason: { type: String, maxlength: 300 },
});
prescriptionSchema.index({ organizationId: 1, number: 1 }, { unique: true });
prescriptionSchema.index({ encounterId: 1, createdAt: -1 });
prescriptionSchema.index({ patientId: 1, createdAt: -1 });
prescriptionSchema.index(
  { encounterId: 1 },
  { unique: true, partialFilterExpression: { status: 'draft' } },
);
export const Prescription = mongoose.model('Prescription', prescriptionSchema, 'prescriptions');

// ------------------------------------------------------------------------------------------------ clinical orders
/**
 * clinical_orders — the generic request one clinician makes of another service (lab, radiology, pharmacy, procedure).
 * Foundation only: this phase can create and cancel a request; accepting, performing and resulting belong to the owning
 * module, which will extend `status` and reference `_id`. `catalogCode` is reserved for the future catalog item.
 */
const orderSchema = createSchema({
  ...scope(),
  orderedBy: { type: ObjectId, ref: 'User', required: true, immutable: true },
  number: { type: String, required: true, immutable: true },
  type: { type: String, enum: ORDER_TYPES, required: true, immutable: true },
  description: { type: String, required: true, trim: true, minlength: 2, maxlength: 300 },
  catalogCode: { type: String, trim: true, maxlength: 40 },
  // Set when the order is a laboratory/radiology order: its workflow lives in the diagnostics module (ADR-0032).
  diagnosticOrderId: { type: ObjectId, ref: 'DiagnosticOrder', immutable: true },
  priority: { type: String, enum: ORDER_PRIORITIES, default: 'routine' },
  clinicalNotes: { type: String, trim: true, maxlength: 1000 },
  status: { type: String, enum: ORDER_STATUSES, default: 'requested' },
  requestedAt: { type: Date, required: true, immutable: true },
  cancelledAt: { type: Date },
  cancelledBy: { type: ObjectId, ref: 'User' },
  cancelReason: { type: String, maxlength: 300 },
});
orderSchema.index({ organizationId: 1, number: 1 }, { unique: true });
orderSchema.index({ encounterId: 1, requestedAt: -1 });
orderSchema.index({ patientId: 1, requestedAt: -1 });
orderSchema.index({ organizationId: 1, type: 1, status: 1, requestedAt: -1 }); // the owning module's worklist
export const ClinicalOrder = mongoose.model('ClinicalOrder', orderSchema, 'clinical_orders');
