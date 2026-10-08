import mongoose from 'mongoose';
import {
  PATIENT_STATUSES,
  DOB_PRECISIONS,
  BLOOD_GROUPS,
  CONTACT_KINDS,
  RELATIONSHIPS,
} from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';
import { searchable } from '../../core/db/searchable.js';
import { addressSchema } from '../organizations/organization.model.js';
import { nameKey, normalizePhone, normalizeEmail, identifierKey } from './patient.rules.js';

/**
 * The patient aggregate (ADR-0019, ADR-0020). Ownership: the Patient module. Every other module stores
 * `patientId` (an ObjectId) and nothing else about identity — there is exactly one patient identity.
 *
 *  - ORGANIZATION owns the patient (`organizationId`, immutable); facilities are *associations* (`associations`),
 *    so one patient can be seen across the branches of a hospital group while facility-level authorization
 *    still applies (access = the caller's scope covers an association).
 *  - `mrn` is unique per organization and independent of the ObjectId.
 *  - Embedded, bounded children that share the patient's lifecycle and are always read with it: identifiers (≤ 10),
 *    contacts (≤ 12), insurance references (≤ 5), medical profile (allergies ≤ 30, alerts ≤ 20, conditions ≤ 30).
 *  - Age is never stored: `dateOfBirth` + `dobPrecision` only.
 *  - Never hard-deleted. `status` carries the lifecycle (`merged` = absorbed into `mergedIntoPatientId`, kept for
 *    traceability); `deletedAt` is reserved for a future retention process.
 *  - Derived/denormalised fields (`sortName`, `keys`, `facilityIds`, `departmentIds`, `searchTokens`, identifier keys)
 *    are recomputed on every `save()`; never write patients with `updateOne`.
 */

const identifierSchema = new mongoose.Schema(
  {
    type: { type: String, required: true, match: /^[a-z][a-z0-9_]{1,29}$/ },
    value: { type: String, required: true, trim: true, maxlength: 60 },
    // Snapshot of the type's policy when the identifier was recorded.
    unique: { type: Boolean, default: false },
    sensitive: { type: Boolean, default: true },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    issuer: { type: String, trim: true, maxlength: 100 },
    // derived
    key: { type: String },
    uniqueKey: { type: String },
    addedBy: { type: ObjectId, ref: 'User' },
    deactivatedAt: { type: Date },
    deactivatedBy: { type: ObjectId, ref: 'User' },
    movedFromPatientId: { type: ObjectId, ref: 'Patient' },
  },
  { strict: 'throw', timestamps: true },
);

const contactSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: CONTACT_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    relationship: { type: String, enum: RELATIONSHIPS, required: true },
    phone: { type: String, required: true, trim: true, maxlength: 30 },
    alternatePhone: { type: String, trim: true, maxlength: 30 },
    address: { type: addressSchema },
    priority: { type: Number, min: 1, max: 99, default: 1 },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    isLegalGuardian: { type: Boolean, default: false },
    // The related person may themself be a patient (child → parent): a reference, never a copy of identity.
    relatedPatientId: { type: ObjectId, ref: 'Patient' },
    movedFromPatientId: { type: ObjectId, ref: 'Patient' },
    createdBy: { type: ObjectId, ref: 'User' },
    updatedBy: { type: ObjectId, ref: 'User' },
  },
  { strict: 'throw', timestamps: true },
);

const insuranceSchema = new mongoose.Schema(
  {
    provider: { type: String, required: true, trim: true, maxlength: 150 },
    policyNumber: { type: String, trim: true, maxlength: 60 },
    memberId: { type: String, trim: true, maxlength: 60 },
    validFrom: { type: Date },
    validTo: { type: Date },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  },
  { strict: 'throw', timestamps: true },
);

const allergySchema = new mongoose.Schema(
  {
    substance: { type: String, required: true, trim: true, maxlength: 150 },
    reaction: { type: String, trim: true, maxlength: 200 },
    severity: { type: String, enum: ['mild', 'moderate', 'severe', 'unknown'], default: 'unknown' },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  },
  { strict: 'throw' },
);
const alertSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 200 },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
  },
  { strict: 'throw' },
);
const conditionSchema = new mongoose.Schema(
  { text: { type: String, required: true, trim: true, maxlength: 200 } },
  { strict: 'throw' },
);

const bounded = (max) => ({
  validator: (v) => !v || v.length <= max,
  message: `At most ${max} entries`,
});

const patientSchema = createSchema(
  {
    organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
    mrn: { type: String, required: true, immutable: true, trim: true, maxlength: 40 },
    mrnSeq: { type: Number, immutable: true },

    status: { type: String, enum: PATIENT_STATUSES, default: 'active', required: true },
    statusChangedAt: { type: Date },
    statusChangedBy: { type: ObjectId, ref: 'User' },
    statusReason: { type: String, maxlength: 300 },
    deceasedAt: { type: Date },
    archivedAt: { type: Date },
    archivedBy: { type: ObjectId, ref: 'User' },
    archiveReason: { type: String, maxlength: 300 },

    name: {
      first: { type: String, required: true, trim: true, maxlength: 100 },
      middle: { type: String, trim: true, maxlength: 100 },
      last: { type: String, trim: true, maxlength: 100 },
      preferred: { type: String, trim: true, maxlength: 100 },
    },
    gender: { type: String, required: true, trim: true, match: /^[a-z][a-z0-9_]{1,29}$/ },
    bloodGroup: { type: String, enum: BLOOD_GROUPS },
    dateOfBirth: { type: Date, default: null },
    dobPrecision: { type: String, enum: DOB_PRECISIONS, required: true },

    contact: {
      mobile: { type: String, trim: true, maxlength: 30 },
      alternatePhone: { type: String, trim: true, maxlength: 30 },
      email: { type: String, trim: true, lowercase: true, maxlength: 254 },
      address: { type: addressSchema },
    },

    identifiers: { type: [identifierSchema], default: [], validate: bounded(10) },
    // derived: the unique keys of ACTIVE unique-type identifiers (a flat array, so the unique index below has no null entries
    // for non-unique identifiers — a multikey unique index over the embedded field would treat "missing" as a duplicate value)
    uniqueKeys: { type: [String], default: [] },
    contacts: { type: [contactSchema], default: [], validate: bounded(12) },
    insurance: { type: [insuranceSchema], default: [], validate: bounded(5) },
    medical: {
      allergies: { type: [allergySchema], default: [], validate: bounded(30) },
      alerts: { type: [alertSchema], default: [], validate: bounded(20) },
      conditions: { type: [conditionSchema], default: [], validate: bounded(30) },
      emergencyNotes: { type: String, trim: true, maxlength: 1000 },
      updatedAt: { type: Date },
      updatedBy: { type: ObjectId, ref: 'User' },
    },
    photoDocumentId: { type: ObjectId, ref: 'PatientDocument' },

    associations: {
      type: [
        new mongoose.Schema(
          {
            facilityId: { type: ObjectId, ref: 'Facility', required: true },
            departmentId: { type: ObjectId, ref: 'Department' },
            since: { type: Date, default: Date.now },
            by: { type: ObjectId, ref: 'User' },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      default: [],
      validate: bounded(100),
    },
    // derived from associations (indexed access paths)
    facilityIds: { type: [ObjectId], default: [] },
    departmentIds: { type: [ObjectId], default: [] },

    registration: {
      facilityId: { type: ObjectId, ref: 'Facility' },
      departmentId: { type: ObjectId, ref: 'Department' },
      by: { type: ObjectId, ref: 'User' },
      at: { type: Date },
      duplicateOverride: {
        level: { type: String, enum: ['weak', 'possible', 'strong'] },
        candidateCount: { type: Number },
        hiddenCount: { type: Number },
        reason: { type: String, maxlength: 300 },
      },
    },

    // Portal / mobile login for this patient (`users.patientId` is the reverse link; both are set together).
    userId: { type: ObjectId, ref: 'User' },

    mergedIntoPatientId: { type: ObjectId, ref: 'Patient' },
    mergedAt: { type: Date },
    mergedBy: { type: ObjectId, ref: 'User' },
    mergeReason: { type: String, maxlength: 300 },
    mergedFromPatientIds: { type: [ObjectId], default: [] },

    lastActivityAt: { type: Date },
    // derived
    sortName: { type: String },
    keys: {
      phones: { type: [String], default: [] },
      email: { type: String },
    },
    createdBy: { type: ObjectId, ref: 'User' },
    updatedBy: { type: ObjectId, ref: 'User' },
  },
  { softDelete: true },
);

searchable(patientSchema, (p) => [
  p.name?.first,
  p.name?.middle,
  p.name?.last,
  p.name?.preferred,
  p.mrn,
]);

patientSchema.pre('validate', function deriveFields() {
  this.sortName = nameKey(`${this.name?.last ?? ''} ${this.name?.first ?? ''}`);
  const phones = new Set();
  for (const raw of [this.contact?.mobile, this.contact?.alternatePhone]) {
    const n = raw && normalizePhone(raw);
    if (n) phones.add(n.key);
  }
  this.keys = { phones: [...phones], email: normalizeEmail(this.contact?.email) ?? undefined };
  for (const id of this.identifiers) {
    id.key = identifierKey(id.type, id.value);
    id.uniqueKey = id.unique && id.status === 'active' ? id.key : undefined;
  }
  this.uniqueKeys = [...new Set(this.identifiers.map((i) => i.uniqueKey).filter(Boolean))];
  const facilities = new Set();
  const departments = new Set();
  for (const a of this.associations) {
    facilities.add(String(a.facilityId));
    if (a.departmentId) departments.add(String(a.departmentId));
  }
  this.facilityIds = [...facilities];
  this.departmentIds = [...departments];
});

// ---- indexes: each one serves a documented query (docs/DATABASE_GUIDELINES.md §4)
patientSchema.index({ organizationId: 1, mrn: 1 }, { unique: true }); // MRN uniqueness; lookup by MRN
patientSchema.index(
  { organizationId: 1, uniqueKeys: 1 },
  { unique: true, partialFilterExpression: { 'uniqueKeys.0': { $exists: true } } },
); // one active holder per unique identifier
patientSchema.index({ organizationId: 1, 'identifiers.key': 1 }); // search / duplicate candidates by identifier
patientSchema.index({ organizationId: 1, 'keys.phones': 1 }); // search / duplicate candidates by phone
patientSchema.index({ organizationId: 1, 'keys.email': 1 }); // … by e-mail
patientSchema.index({ organizationId: 1, dateOfBirth: 1 }); // … by date of birth
patientSchema.index({ organizationId: 1, searchTokens: 1 }); // name / MRN prefix search
patientSchema.index({ organizationId: 1, status: 1, createdAt: -1 }); // default list, organization-wide
patientSchema.index({ organizationId: 1, facilityIds: 1, createdAt: -1 }); // facility-scoped list
patientSchema.index({ organizationId: 1, departmentIds: 1, createdAt: -1 }); // department-scoped list
patientSchema.index({ organizationId: 1, sortName: 1 }); // sort by name
patientSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } },
);
patientSchema.index(
  { mergedIntoPatientId: 1 },
  { partialFilterExpression: { mergedIntoPatientId: { $type: 'objectId' } } },
);

export const Patient = mongoose.model('Patient', patientSchema, 'patients');
