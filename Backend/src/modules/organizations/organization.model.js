import mongoose from 'mongoose';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';
import { searchable } from '../../core/db/searchable.js';
import { isValidTimezone, isValidLocale, isValidCurrency } from './locale.js';

/**
 * Organization hierarchy (Project Context §5):  Organization → Facility → Department.
 *
 *   organizations  tenant root (a hospital group). Owner: Organization module. Referenced by ObjectId from
 *                  every business collection as `organizationId`.
 *   facilities     a branch/site. `organizationId` is set at creation from the authorized parent and never
 *                  changes. Owner: Facility module.
 *   departments    a department within ONE facility. `organizationId` is denormalised from the facility
 *                  (needed for scope filtering without a $lookup) and is immutable. Owner: Department module.
 *
 * Units / wards / rooms / beds and billable services are intentionally NOT modelled yet (ADR-0016): they
 * arrive with their workflows (OPD/IPD/billing) as separate collections that reference `departmentId`.
 *
 * Lifecycle (all three): status `active ⇄ inactive`, soft-delete via `deletedAt` reserved for a future
 * archival feature. A parent cannot be deactivated while it has active children; a child cannot be
 * created or activated under an inactive parent. Codes are immutable identifiers.
 *
 * Every write goes through `doc.save()` so `searchTokens` stay in sync (see core/db/searchable.js).
 */

const STATUS = ['active', 'inactive'];
const CODE = {
  type: String,
  required: true,
  trim: true,
  uppercase: true,
  match: /^[A-Z0-9][A-Z0-9_-]{1,19}$/,
};

export const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200 },
    city: { type: String, trim: true, maxlength: 100 },
    state: { type: String, trim: true, maxlength: 100 },
    postalCode: { type: String, trim: true, maxlength: 20 },
    country: { type: String, trim: true, maxlength: 100 },
  },
  { _id: false, strict: 'throw' },
);

const contactSchema = new mongoose.Schema(
  {
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 30 },
    website: { type: String, trim: true, maxlength: 200 },
  },
  { _id: false, strict: 'throw' },
);

const statusFields = {
  status: { type: String, enum: STATUS, default: 'active' },
  statusChangedAt: { type: Date },
  statusChangedBy: { type: ObjectId, ref: 'User' },
  statusReason: { type: String, maxlength: 300 },
};

const organizationSchema = createSchema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    code: CODE,
    legalName: { type: String, trim: true, maxlength: 300 },
    timezone: {
      type: String,
      default: 'UTC',
      validate: { validator: isValidTimezone, message: 'Unknown IANA timezone' },
    },
    locale: {
      type: String,
      default: 'en',
      validate: { validator: isValidLocale, message: 'Invalid BCP 47 locale' },
    },
    currency: {
      type: String,
      default: 'INR',
      validate: { validator: isValidCurrency, message: 'Unknown ISO 4217 currency' },
    },
    branding: {
      displayName: { type: String, trim: true, maxlength: 100 },
      primaryColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/ },
      tagline: { type: String, trim: true, maxlength: 160 },
    },
    contact: { type: contactSchema },
    address: { type: addressSchema },
    ...statusFields,
    createdBy: { type: ObjectId, ref: 'User' },
    updatedBy: { type: ObjectId, ref: 'User' },
  },
  { softDelete: true },
);
searchable(organizationSchema, (d) => [d.name, d.code, d.legalName]);
organizationSchema.index({ code: 1 }, { unique: true });
organizationSchema.index({ status: 1 });
organizationSchema.index({ searchTokens: 1 });

const facilitySchema = createSchema(
  {
    organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    code: { ...CODE, immutable: true },
    type: {
      type: String,
      enum: ['hospital', 'clinic', 'diagnostic_center', 'pharmacy', 'other'],
      default: 'hospital',
    },
    address: { type: addressSchema },
    contact: { type: contactSchema },
    ...statusFields,
    createdBy: { type: ObjectId, ref: 'User' },
    updatedBy: { type: ObjectId, ref: 'User' },
  },
  { softDelete: true },
);
searchable(facilitySchema, (d) => [d.name, d.code, d.address?.city]);
// Uniqueness within the owner; also serves "facilities of an organization (filtered by status)" lists.
facilitySchema.index({ organizationId: 1, code: 1 }, { unique: true });
facilitySchema.index({ organizationId: 1, status: 1, name: 1 });
facilitySchema.index({ organizationId: 1, searchTokens: 1 });

const departmentSchema = createSchema(
  {
    organizationId: { type: ObjectId, ref: 'Organization', required: true, immutable: true },
    facilityId: { type: ObjectId, ref: 'Facility', required: true, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    code: { ...CODE, immutable: true },
    description: { type: String, trim: true, maxlength: 500 },
    type: { type: String, enum: ['clinical', 'support', 'administrative'], default: 'clinical' },
    ...statusFields,
    createdBy: { type: ObjectId, ref: 'User' },
    updatedBy: { type: ObjectId, ref: 'User' },
  },
  { softDelete: true },
);
searchable(departmentSchema, (d) => [d.name, d.code]);
departmentSchema.index({ facilityId: 1, code: 1 }, { unique: true });
departmentSchema.index({ organizationId: 1, facilityId: 1, status: 1, name: 1 });
departmentSchema.index({ facilityId: 1, searchTokens: 1 });

export const Organization = mongoose.model('Organization', organizationSchema, 'organizations');
export const Facility = mongoose.model('Facility', facilitySchema, 'facilities');
export const Department = mongoose.model('Department', departmentSchema, 'departments');
