import mongoose from 'mongoose';
import { isKnownPermission, PERMISSION_CODE_PATTERN } from '@hospital-erp/shared';
import { createSchema, ObjectId } from '../../core/db/base-schema.js';
import { searchable } from '../../core/db/searchable.js';

/**
 * permissions — mirror of the shared catalog (packages/shared/src/permissions.js), synced by
 * the seed script. The catalog in code is authoritative; this collection exists so tooling
 * and admin UIs can query/describe permissions and so roles can be validated against it.
 *
 * roles — a named bag of permission CODES. Codes are embedded (bounded, ~100 max, read with the
 * role on every authorization) rather than referenced.
 *   organizationId null → system role (template), immutable, synced from code
 *   organizationId set  → custom role owned by that organization
 */
const permissionSchema = createSchema({
  code: { type: String, required: true, match: PERMISSION_CODE_PATTERN },
  domain: { type: String, required: true },
  resource: { type: String, default: null },
  action: { type: String, required: true },
  description: { type: String },
  phase: { type: Number },
  status: { type: String, enum: ['active', 'planned', 'deprecated'], default: 'planned' },
});
permissionSchema.index({ code: 1 }, { unique: true });
permissionSchema.index({ domain: 1 });

const roleSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', default: null },
  key: { type: String, required: true, trim: true, match: /^[a-z][a-z0-9_]{1,63}$/ },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 500 },
  permissions: {
    type: [String],
    default: [],
    validate: {
      validator: (codes) => codes.every(isKnownPermission) && new Set(codes).size === codes.length,
      message: 'permissions must be unique, known permission codes',
    },
  },
  isSystem: { type: Boolean, default: false },
  defaultScope: { type: String, enum: ['platform', 'organization', 'facility', 'department'] },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  createdBy: { type: ObjectId, ref: 'User' },
  updatedBy: { type: ObjectId, ref: 'User' },
});
searchable(roleSchema, (r) => [r.name, r.key]);
roleSchema.index({ searchTokens: 1 });
// Unique per owner. Mongo treats null organizationId as one value, so system keys are unique too.
roleSchema.index({ organizationId: 1, key: 1 }, { unique: true });

export const Permission = mongoose.model('Permission', permissionSchema, 'permissions');
export const Role = mongoose.model('Role', roleSchema, 'roles');
