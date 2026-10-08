import { notFound, validationError } from '../../core/errors/app-error.js';
import { inList } from '../../core/db/query.js';
import { Organization, Facility, Department } from '../organizations/organization.model.js';
import { holdsInFacility } from '../rbac/delegation.js';

/**
 * Resolves WHERE something happens (facility → department → the organization's time zone) from client-supplied ids,
 * without ever trusting them (ADR-0020's rule, reused by every Phase 3 module):
 *
 *   - a facility the caller holds nothing in is "not found" (never confirm another tenant's facility exists);
 *   - a facility the caller can see but lacks `permission` for at the exact element is 403 + ACCESS_DENIED audit;
 *   - a department must belong to that facility; both must be active.
 */
export function createPlacement({ guards }) {
  async function resolve(access, permission, { facilityId, departmentId }) {
    const facility = await Facility.findOne({ _id: facilityId, deletedAt: null }).lean();
    if (!facility || !holdsInFacility(access, permission, facility.organizationId, facility._id))
      throw notFound('Facility not found');
    const department = await Department.findOne({
      _id: departmentId,
      facilityId: facility._id,
      organizationId: facility.organizationId,
      deletedAt: null,
    }).lean();
    if (!department) throw notFound('Department not found');
    if (facility.status !== 'active' || department.status !== 'active')
      throw validationError([
        {
          path: facility.status !== 'active' ? 'facilityId' : 'departmentId',
          message: 'This place is inactive',
          code: 'inactive',
        },
      ]);
    const target = {
      organizationId: facility.organizationId,
      facilityId: facility._id,
      departmentId: department._id,
    };
    if (!access.can(permission, target)) await guards.deny(permission, target);
    const org = await Organization.findOne(
      { _id: facility.organizationId },
      { timezone: 1, status: 1 },
    ).lean();
    return {
      organizationId: facility.organizationId,
      facility,
      department,
      target,
      timezone: org?.timezone ?? 'UTC',
    };
  }

  /** Facility only (blocks, facility-level lists): same visibility rule, no department. */
  async function resolveFacility(access, permission, facilityId) {
    const facility = await Facility.findOne({ _id: facilityId, deletedAt: null }).lean();
    if (!facility || !holdsInFacility(access, permission, facility.organizationId, facility._id))
      throw notFound('Facility not found');
    const target = { organizationId: facility.organizationId, facilityId: facility._id };
    if (!access.can(permission, target)) await guards.deny(permission, target);
    const org = await Organization.findOne(
      { _id: facility.organizationId },
      { timezone: 1 },
    ).lean();
    return {
      organizationId: facility.organizationId,
      facility,
      target,
      timezone: org?.timezone ?? 'UTC',
    };
  }

  /**
   * Facility VISIBILITY for read screens (the queue board): the caller must hold `permission` somewhere in the facility,
   * and the data itself is then narrowed by `scopeFilter` to exactly the departments they may see. Unlike `resolveFacility`
   * there is no facility-level `can` check — a department-scoped nurse legitimately has none (Phase 1 rule).
   */
  async function facilityContext(access, permission, facilityId) {
    const facility = await Facility.findOne({ _id: facilityId, deletedAt: null }).lean();
    if (!facility || !holdsInFacility(access, permission, facility.organizationId, facility._id))
      throw notFound('Facility not found');
    const org = await Organization.findOne(
      { _id: facility.organizationId },
      { timezone: 1 },
    ).lean();
    return { organizationId: facility.organizationId, facility, timezone: org?.timezone ?? 'UTC' };
  }

  /** Names for display: `{ facilities: Map, departments: Map }` keyed by id string (one query each). */
  async function names(items) {
    const ids = (field) => [
      ...new Set(
        items
          .map((i) => i[field])
          .filter(Boolean)
          .map(String),
      ),
    ];
    const [facs, deps] = await Promise.all([
      Facility.find({ _id: inList(ids('facilityId')) }, { name: 1, code: 1 }).lean(),
      Department.find({ _id: inList(ids('departmentId')) }, { name: 1, code: 1 }).lean(),
    ]);
    return {
      facilities: new Map(facs.map((f) => [String(f._id), f])),
      departments: new Map(deps.map((d) => [String(d._id), d])),
    };
  }

  /**
   * "Where can this caller work?" — the facilities and departments covered by their grants of `permission`, for the
   * pickers on every scheduling / OPD screen. Staff such as receptionists and nurses do not hold `facility.read`, so the
   * pickers cannot use the administration lists; this answers from the caller's OWN scopes instead and never lists a place
   * outside them. Only active places are returned.
   */
  async function myPlaces(access, permission) {
    const { all, scopes } = access.scopesFor(permission);
    if (!all && !scopes.length) return { facilities: [] };
    const clauses = scopes.map((s) => ({
      organizationId: s.organizationId,
      ...(s.facilityIds.length ? { facilityId: inList(s.facilityIds) } : {}),
      ...(s.departmentIds.length ? { _id: inList(s.departmentIds) } : {}),
    }));
    const departments = await Department.find(
      { deletedAt: null, status: 'active', ...(all ? {} : { $or: clauses }) },
      { name: 1, code: 1, type: 1, facilityId: 1 },
    )
      .sort({ name: 1 })
      .limit(1000)
      .lean();
    const facilityIds = [...new Set(departments.map((d) => String(d.facilityId)))];
    const facilities = await Facility.find(
      { _id: inList(facilityIds), deletedAt: null, status: 'active' },
      { name: 1, code: 1, organizationId: 1 },
    )
      .sort({ name: 1 })
      .limit(100)
      .lean();
    const orgs = await Organization.find(
      { _id: inList([...new Set(facilities.map((f) => String(f.organizationId)))]) },
      { timezone: 1 },
    ).lean();
    const zoneOf = new Map(orgs.map((o) => [String(o._id), o.timezone ?? 'UTC']));
    return {
      // a facility with no usable department cannot host anything yet, so pickers never see it
      facilities: facilities
        .filter((f) => departments.some((d) => String(d.facilityId) === String(f._id)))
        .map((f) => ({
          id: String(f._id),
          name: f.name,
          code: f.code,
          // the clinic's own calendar: screens that turn a date + clock time into an instant need it
          timezone: zoneOf.get(String(f.organizationId)) ?? 'UTC',
          departments: departments
            .filter((d) => String(d.facilityId) === String(f._id))
            .map((d) => ({ id: String(d._id), name: d.name, code: d.code, type: d.type ?? null })),
        })),
    };
  }

  return { resolve, resolveFacility, facilityContext, names, myPlaces };
}
