import mongoose from 'mongoose';
import { createSchema, ObjectId, Mixed } from '../../core/db/base-schema.js';

/**
 * system_settings — runtime configuration owned by the product (Project Context §17
 * "Configuration"): hospital-changeable values that need no deploy.
 *
 *   organizationId null → platform default; set → organization override.
 * Resolution order: facility override → organization value → registry default.
 *
 * NOT for secrets or infrastructure config (those are environment variables / Secrets Manager).
 * Phase 1 adds the typed registry (settings.registry.js) and the settings API; only keys declared in the registry can be stored.
 */
const settingSchema = createSchema({
  organizationId: { type: ObjectId, ref: 'Organization', default: null },
  // Optional facility-level override of the organization value (resolution: facility → organization → default).
  facilityId: { type: ObjectId, ref: 'Facility', default: null },
  key: { type: String, required: true, match: /^[a-z][a-z0-9_.-]{1,100}$/ },
  value: { type: Mixed, required: true },
  description: { type: String, maxlength: 300 },
  updatedBy: { type: ObjectId, ref: 'User' },
});
settingSchema.index({ organizationId: 1, facilityId: 1, key: 1 }, { unique: true });

export const SystemSetting = mongoose.model('SystemSetting', settingSchema, 'system_settings');
