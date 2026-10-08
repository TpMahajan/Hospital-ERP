import { inList, startsWithToken } from '../../core/db/query.js';
import { User } from '../users/user.model.js';
import { Role } from '../rbac/rbac.models.js';
import { buildAccessContext } from '../rbac/access.js';
import { validationError } from '../../core/errors/app-error.js';
import { DoctorSchedule } from './schedule.model.js';

/** Provider = an existing active STAFF user who holds `clinical.write` covering the place (ADR-0026). No separate entity. */
export const PROVIDER_PERMISSION = 'clinical.write';

export const providerName = (u) =>
  [u?.name?.first, u?.name?.last].filter(Boolean).join(' ') || 'Unknown provider';

export const providerDto = (u, extra = {}) => ({
  id: String(u._id),
  displayName: providerName(u),
  designation: u.staffProfile?.designation ?? null,
  ...extra,
});

export function createProviderService({ placement }) {
  async function rolesGrantingProvider(organizationId) {
    return Role.find(
      {
        permissions: PROVIDER_PERMISSION,
        status: 'active',
        organizationId: inList([null, organizationId]),
      },
      { permissions: 1, key: 1, status: 1 },
    ).lean();
  }

  /** Does this user act as a provider at `target` (clinical.write granted there)? */
  async function isProviderAt(user, target, rolesById) {
    const ctx = buildAccessContext(user._id, user.roleAssignments, rolesById);
    return ctx.can(PROVIDER_PERMISSION, target);
  }

  /** Validated provider for a place, or a field-level 422 (the id came from the client — never trusted). */
  async function assertProvider(organizationId, providerId, target, path = 'providerId') {
    const user = await User.findOne({
      _id: providerId,
      organizationId,
      userType: 'staff',
      status: 'active',
      deletedAt: null,
    });
    const roles = await rolesGrantingProvider(organizationId);
    const rolesById = new Map(roles.map((r) => [String(r._id), r]));
    if (!user || !(await isProviderAt(user, target, rolesById)))
      throw validationError([
        { path, message: 'This person is not an available provider here', code: 'not_a_provider' },
      ]);
    return user;
  }

  /**
   * Providers a caller may use at a place: active staff holding clinical.write there. `permission` is the caller's own
   * gate for the place (schedule.read for booking screens, schedule.manage for the schedule editor).
   */
  async function list(access, permission, { facilityId, departmentId, q, scheduledOnly }) {
    const place = await placement.resolve(access, permission, { facilityId, departmentId });
    const roles = await rolesGrantingProvider(place.organizationId);
    if (!roles.length) return { items: [] };
    const rolesById = new Map(roles.map((r) => [String(r._id), r]));
    const filter = {
      organizationId: place.organizationId,
      userType: 'staff',
      status: 'active',
      deletedAt: null,
      'roleAssignments.roleId': inList(roles.map((r) => String(r._id))),
      ...(q ? { searchTokens: startsWithToken(String(q).toLowerCase().slice(0, 40)) } : {}),
    };
    const users = await User.find(filter)
      .select('name staffProfile roleAssignments')
      .sort({ 'name.first': 1, 'name.last': 1 })
      .limit(500);
    const scheduled = new Set(
      (
        await DoctorSchedule.find(
          {
            organizationId: place.organizationId,
            facilityId: place.facility._id,
            departmentId: place.department._id,
            status: 'active',
          },
          { providerId: 1 },
        ).lean()
      ).map((s) => String(s.providerId)),
    );
    const items = [];
    for (const u of users) {
      if (!(await isProviderAt(u, place.target, rolesById))) continue;
      const has = scheduled.has(String(u._id));
      if (scheduledOnly && !has) continue;
      items.push(providerDto(u, { hasSchedule: has }));
    }
    return { items };
  }

  async function names(ids) {
    const unique = [...new Set(ids.filter(Boolean).map(String))];
    if (!unique.length) return new Map();
    const users = await User.find({ _id: inList(unique) }, { name: 1, staffProfile: 1 }).lean();
    return new Map(users.map((u) => [String(u._id), providerDto(u)]));
  }

  return { list, assertProvider, names, isProviderAt, rolesGrantingProvider };
}
