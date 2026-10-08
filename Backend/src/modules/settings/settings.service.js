import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { notFound, validationError } from '../../core/errors/app-error.js';
import { inList } from '../../core/db/query.js';
import { zodDetails } from '../../core/http/error-handler.js';
import { SystemSetting } from './setting.model.js';
import { Organization, Facility } from '../organizations/organization.model.js';
import { SETTINGS_REGISTRY } from './settings.registry.js';

/**
 * Settings: typed, scoped, audited. Reads need `settings.read` at the target scope, writes `settings.update`.
 * The target (organization / facility) is validated server-side; a facility must belong to the stated organization.
 */
export function createSettingsService({ audit, guards, config }) {
  async function resolveTarget(access, permission, { organizationId, facilityId }) {
    const target = { organizationId, ...(facilityId ? { facilityId } : {}) };
    // Not visible at the requested scope → "not found": never confirm another tenant's organization/facility.
    if (!access.can('settings.read', target)) throw notFound('Organization not found');
    const org = await Organization.findOne(
      { _id: organizationId, deletedAt: null },
      { status: 1 },
    ).lean();
    if (!org) throw notFound('Organization not found');
    let facility = null;
    if (facilityId) {
      facility = await Facility.findOne(
        { _id: facilityId, organizationId, deletedAt: null },
        { status: 1 },
      ).lean();
      if (!facility) throw notFound('Facility not found');
    }
    if (permission !== 'settings.read') await guards.requireAt(access, permission, target);
    return { org, facility, target };
  }

  const definition = (key) => {
    const def = SETTINGS_REGISTRY[key];
    if (!def) throw notFound(`Unknown setting "${key}"`);
    return def;
  };

  async function list(access, scope) {
    await resolveTarget(access, 'settings.read', scope);
    const docs = await SystemSetting.find({
      organizationId: scope.organizationId,
      facilityId: inList([null, scope.facilityId ?? null]),
    }).lean();
    return Object.entries(SETTINGS_REGISTRY).map(([key, def]) => {
      const facilityDoc =
        scope.facilityId &&
        docs.find(
          (d) => d.key === key && d.facilityId && String(d.facilityId) === String(scope.facilityId),
        );
      const orgDoc = docs.find((d) => d.key === key && !d.facilityId);
      const source = facilityDoc ? 'facility' : orgDoc ? 'organization' : 'default';
      return {
        key,
        description: def.description,
        scopes: def.scopes,
        value: (facilityDoc ?? orgDoc)?.value ?? def.default,
        source,
        overriddenHere: scope.facilityId ? source === 'facility' : source === 'organization',
        default: def.default,
      };
    });
  }

  async function set(access, key, { organizationId, facilityId, value }) {
    const def = definition(key);
    const level = facilityId ? 'facility' : 'organization';
    if (!def.scopes.includes(level)) {
      throw validationError([
        {
          path: 'facilityId',
          message: `${key} cannot be set at ${level} level`,
          code: 'invalid_scope',
        },
      ]);
    }
    const { org, target } = await resolveTarget(access, 'settings.update', {
      organizationId,
      facilityId,
    });
    const parsed = def.schema.safeParse(value);
    if (!parsed.success)
      throw validationError(
        zodDetails(parsed.error).map((d) => ({ ...d, path: `value${d.path ? `.${d.path}` : ''}` })),
      );
    const filter = { organizationId, facilityId: facilityId ?? null, key };
    const existing = await SystemSetting.findOne(filter);
    const before = existing?.value ?? null;
    if (existing) {
      existing.value = parsed.data;
      existing.updatedBy = access.userId;
      await existing.save();
    } else {
      await SystemSetting.create({
        ...filter,
        value: parsed.data,
        description: def.description,
        updatedBy: access.userId,
      });
    }
    await audit.record({
      event: AUDIT_EVENTS.SETTINGS_CHANGED,
      organizationId: org._id,
      facilityId: target.facilityId,
      target: { type: 'Setting', id: key },
      metadata: { key, level },
      changes: { before, after: parsed.data },
    });
    return { key, value: parsed.data, level };
  }

  async function reset(access, key, scope) {
    definition(key);
    const { org, target } = await resolveTarget(access, 'settings.update', scope);
    const existing = await SystemSetting.findOne({
      organizationId: scope.organizationId,
      facilityId: scope.facilityId ?? null,
      key,
    });
    if (!existing) return { key, reset: false };
    const before = existing.value;
    await existing.deleteOne();
    await audit.record({
      event: AUDIT_EVENTS.SETTINGS_CHANGED,
      organizationId: org._id,
      facilityId: target.facilityId,
      target: { type: 'Setting', id: key },
      metadata: {
        key,
        level: scope.facilityId ? 'facility' : 'organization',
        action: 'reset_to_inherited',
      },
      changes: { before, after: null },
    });
    return { key, reset: true };
  }

  /**
   * Effective value of a setting for internal callers (other services applying configuration). No authorization:
   * the caller is responsible for being entitled to act in `organizationId`. Facility override → organization → default.
   */
  async function resolve(organizationId, key, facilityId) {
    const def = definition(key);
    const docs = await SystemSetting.find({
      organizationId,
      facilityId: inList([null, facilityId ?? null]),
      key,
    }).lean();
    const facilityDoc =
      facilityId && docs.find((d) => d.facilityId && String(d.facilityId) === String(facilityId));
    const orgDoc = docs.find((d) => !d.facilityId);
    return (facilityDoc ?? orgDoc)?.value ?? def.default;
  }

  /** Read-only view of the security policy that is enforced from the environment (not editable here). */
  function securityPolicy() {
    const a = config.auth;
    return {
      editable: false,
      source: 'environment',
      note: 'These limits are deployment configuration. Changing them is a controlled release, not a runtime setting.',
      password: {
        minLength: a.password.minLength,
        maxLength: 128,
        hashing: 'scrypt',
        rules: [
          'Must differ from the current password',
          'Must not contain the part of the email before @',
        ],
      },
      lockout: {
        maxFailedAttempts: a.lockout.maxFailedAttempts,
        durationMinutes: a.lockout.durationMinutes,
      },
      session: {
        accessTokenMinutes: Math.round(a.accessTokenTtlSeconds / 60),
        idleTimeoutDays: a.refreshIdleTtlDays,
        absoluteLifetimeDays: a.refreshAbsoluteTtlDays,
      },
    };
  }

  return { list, set, reset, resolve, securityPolicy };
}
