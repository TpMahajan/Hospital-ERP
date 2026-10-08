import mongoose from 'mongoose';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';
import { searchable } from '../../core/db/searchable.js';
import { computeScopeIndex } from '../rbac/footprint.js';

/**
 * User = identity + status + role assignments. Secrets live in `credentials`, never here, so
 * ordinary user reads can never leak a password hash.
 *
 * Role assignment scope semantics (see modules/rbac/access.js — the authoritative engine):
 *   organizationId null            → platform-wide (all organizations)
 *   organizationId set, no lists   → the whole organization
 *   facilityIds non-empty          → only those facilities
 *   departmentIds non-empty        → only those departments (within the facility scope)
 * Empty arrays mean "all within the parent", never "none".
 *
 * `organizationId` on the user is the HOME organization (null for platform operators).
 * Email is the login identifier and is globally unique (a person belongs to one login even
 * if they work across organizations — see ADR-0006).
 */
const scopeSchema = new mongoose.Schema(
  {
    organizationId: { type: ObjectId, ref: 'Organization', default: null },
    facilityIds: { type: [{ type: ObjectId, ref: 'Facility' }], default: [] },
    departmentIds: { type: [{ type: ObjectId, ref: 'Department' }], default: [] },
  },
  { _id: false, strict: 'throw' },
);

// Each assignment has its own `_id` so it can be addressed by the API (change scope / remove).
const assignmentSchema = new mongoose.Schema(
  {
    roleId: { type: ObjectId, ref: 'Role', required: true },
    scope: { type: scopeSchema, required: true },
    assignedAt: { type: Date, default: Date.now },
    assignedBy: { type: ObjectId, ref: 'User' },
  },
  { strict: 'throw' },
);

/**
 * Staff profile — the OPERATIONAL hospital identity, separate from the authentication identity.
 * Present only for `userType: staff`. Phase 1 holds just what administration needs; rosters, attendance,
 * leave and credentialing workflows are Phase 11 (HR) and will extend this, not replace it.
 */
const staffProfileSchema = new mongoose.Schema(
  {
    employeeId: { type: String, trim: true, maxlength: 40 },
    designation: { type: String, trim: true, maxlength: 100 },
    facilityId: { type: ObjectId, ref: 'Facility' },
    departmentId: { type: ObjectId, ref: 'Department' },
    joinedOn: { type: Date },
    // References to professional registrations (not documents): bounded.
    licenses: {
      type: [
        new mongoose.Schema(
          {
            kind: { type: String, trim: true, maxlength: 60, required: true },
            number: { type: String, trim: true, maxlength: 60, required: true },
            authority: { type: String, trim: true, maxlength: 100 },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      default: undefined,
      validate: { validator: (v) => !v || v.length <= 5, message: 'At most 5 license references' },
    },
  },
  { _id: false, strict: 'throw' },
);

const userSchema = createSchema(
  {
    organizationId: { type: ObjectId, ref: 'Organization', default: null },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 30 },
    name: {
      first: { type: String, required: true, trim: true, maxlength: 100 },
      last: { type: String, trim: true, maxlength: 100 },
    },
    // staff: hospital staff · patient: patient portal/app login (Phase 2) · service: integrations ·
    // external: non-staff humans such as TPA executives or external auditors
    userType: { type: String, enum: ['staff', 'patient', 'service', 'external'], default: 'staff' },
    // pending: invited, not yet usable · active · inactive: deactivated (reversible)
    status: { type: String, enum: ['pending', 'active', 'inactive'], default: 'active' },
    staffProfile: { type: staffProfileSchema },
    // For `userType: patient`: the patient record this login IS (set with `patients.userId`). Identity resolution for
    // the mobile/portal app reads this server-side value; a client-supplied patient id is never an authority.
    patientId: { type: ObjectId, ref: 'Patient' },
    roleAssignments: { type: [assignmentSchema], default: [] },
    // Denormalised union of every org/facility/department the user touches (home org, assignments,
    // staff profile). Recomputed on every save; makes "users visible to this administrator" an
    // indexed query. Never exposed by the API.
    scopeIndex: {
      platform: { type: Boolean, default: false },
      organizationIds: { type: [ObjectId], default: [] },
      facilityIds: { type: [ObjectId], default: [] },
      departmentIds: { type: [ObjectId], default: [] },
    },
    preferences: {
      locale: { type: String, default: 'en' },
      theme: { type: String, enum: ['system', 'light', 'dark'], default: 'system' },
    },
    lastLoginAt: { type: Date },
    createdBy: { type: ObjectId, ref: 'User' },
    updatedBy: { type: ObjectId, ref: 'User' },
  },
  { softDelete: true },
);
searchable(userSchema, (u) => [u.name?.first, u.name?.last, u.email, u.staffProfile?.employeeId]);
userSchema.pre('validate', function syncScopeIndex() {
  this.scopeIndex = computeScopeIndex({
    organizationId: this.organizationId,
    roleAssignments: this.roleAssignments,
    staffProfile: this.staffProfile,
  });
});
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ organizationId: 1, status: 1 });
// Scoped administrator lists: "users touching my organization / facility / department", then prefix search.
userSchema.index({ 'scopeIndex.organizationIds': 1, status: 1 });
userSchema.index({ 'scopeIndex.facilityIds': 1, status: 1 });
userSchema.index({ 'scopeIndex.departmentIds': 1, status: 1 });
userSchema.index({ searchTokens: 1 });
userSchema.index(
  { patientId: 1 },
  { unique: true, partialFilterExpression: { patientId: { $type: 'objectId' } } },
);
// Employee id is unique within an organization, but only when one is set (partial index).
userSchema.index(
  { organizationId: 1, 'staffProfile.employeeId': 1 },
  { unique: true, partialFilterExpression: { 'staffProfile.employeeId': { $type: 'string' } } },
);
// "Which users hold this role?" — needed when a role's permissions change (Phase 1).
userSchema.index({ 'roleAssignments.roleId': 1 });

/**
 * Credential: one document per user, holding everything needed to verify a password and to
 * throttle guessing. Separate collection so it is never populated or projected by accident.
 */
const credentialSchema = createSchema({
  userId: { type: ObjectId, ref: 'User', required: true },
  passwordHash: { type: String, required: true },
  passwordChangedAt: { type: Date, default: Date.now },
  mustChangePassword: { type: Boolean, default: false },
  // Administrative lock: stays until an administrator unlocks. Distinct from the automatic, time-limited
  // lock (`lockedUntil`) so that expiry of the latter can never undo the former.
  adminLocked: { type: Boolean, default: false },
  adminLockedAt: { type: Date },
  adminLockedBy: { type: ObjectId, ref: 'User' },
  failedLoginCount: { type: Number, default: 0 },
  lastFailedLoginAt: { type: Date },
  lockedUntil: { type: Date },
});
credentialSchema.index({ userId: 1 }, { unique: true });

export const User = mongoose.model('User', userSchema, 'users');
export const Credential = mongoose.model('Credential', credentialSchema, 'credentials');
