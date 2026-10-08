import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { searchFilter } from '../../core/db/searchable.js';
import { inList } from '../../core/db/query.js';
import {
  allOf,
  applyPatch,
  paginate,
  saveUnique,
  snapshot,
  transitionStatus,
} from '../master-data/index.js';
import { Organization, Facility, Department } from '../organizations/organization.model.js';

const UPDATABLE = ['name', 'type', 'address', 'contact'];

export const toFacilityDto = (f) => ({
  id: String(f._id),
  organizationId: String(f.organizationId),
  name: f.name,
  code: f.code,
  type: f.type,
  address: f.address ?? {},
  contact: f.contact ?? {},
  status: f.status,
  statusChangedAt: f.statusChangedAt ?? null,
  statusReason: f.statusReason ?? null,
  createdAt: f.createdAt,
  updatedAt: f.updatedAt,
});

const facilityTarget = (f) => ({ organizationId: f.organizationId, facilityId: f._id });

/**
 * Facility (branch). A facility belongs to exactly one organization; that relationship is established here,
 * server-side, from an organization the caller is authorized for — never trusted from the request — and is
 * immutable afterwards.
 */
export function createFacilityService({ audit, guards }) {
  async function load(id) {
    const f = await Facility.findOne({ _id: id, deletedAt: null });
    if (!f) throw notFound('Facility not found');
    return f;
  }

  /** Which organization a create applies to: explicit, or the caller's only one. */
  function resolveOrganizationId(access, permission, requested) {
    if (requested) return requested;
    const { all, scopes } = access.scopesFor(permission);
    const orgs = all
      ? []
      : [...new Set(scopes.filter((s) => !s.facilityIds.length).map((s) => s.organizationId))];
    if (orgs.length === 1) return orgs[0];
    throw validationError([
      {
        path: 'organizationId',
        message: 'organizationId is required (you can act in more than one organization)',
        code: 'required',
      },
    ]);
  }

  const visibleFilter = (access) =>
    allOf(
      { deletedAt: null },
      scopeFilter(access, 'facility.read', { facilityField: '_id', departmentField: null }),
    );

  async function list(access, { page, limit, sort, q, status, type, organizationId }) {
    const filter = allOf(
      visibleFilter(access),
      searchFilter(q),
      status ? { status } : {},
      type ? { type } : {},
      organizationId ? { organizationId } : {},
    );
    const { items, total } = await paginate(Facility, { filter, sort, page, limit });
    const orgs = await Organization.find(
      { _id: inList([...new Set(items.map((i) => String(i.organizationId)))]) },
      { name: 1, code: 1 },
    ).lean();
    const byId = new Map(
      orgs.map((o) => [String(o._id), { id: String(o._id), name: o.name, code: o.code }]),
    );
    return {
      items: items.map((f) => ({
        ...toFacilityDto(f),
        organization: byId.get(String(f.organizationId)) ?? null,
      })),
      total,
    };
  }

  async function get(access, id) {
    const f = await load(id);
    if (!access.can('facility.read', facilityTarget(f))) throw notFound('Facility not found');
    const [departments, activeDepartments] = await Promise.all([
      Department.countDocuments({ facilityId: f._id, deletedAt: null }),
      Department.countDocuments({ facilityId: f._id, deletedAt: null, status: 'active' }),
    ]);
    const org = await Organization.findById(f.organizationId, { name: 1, code: 1 }).lean();
    return {
      ...toFacilityDto(f),
      organization: org ? { id: String(org._id), name: org.name, code: org.code } : null,
      counts: { departments, activeDepartments },
    };
  }

  async function create(access, body) {
    const organizationId = resolveOrganizationId(access, 'facility.create', body.organizationId);
    await guards.requireAt(access, 'facility.create', { organizationId });
    const org = await Organization.findOne({ _id: organizationId, deletedAt: null });
    if (!org) throw notFound('Organization not found');
    if (org.status !== 'active') {
      throw conflict('Organization is inactive', {
        details: [
          { path: 'organizationId', message: 'Organization is inactive', code: 'inactive_parent' },
        ],
      });
    }
    const { organizationId: _ignored, ...fields } = body;
    const facility = new Facility({
      ...fields,
      organizationId: org._id,
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    await saveUnique(facility, {
      field: 'code',
      message: 'A facility with this code already exists in the organization',
    });
    await audit.record({
      event: AUDIT_EVENTS.FACILITY_CREATED,
      organizationId: org._id,
      facilityId: facility._id,
      target: { type: 'Facility', id: facility._id },
      metadata: { code: facility.code },
      changes: { after: snapshot(facility, ['name', 'code', 'type']) },
    });
    return toFacilityDto(facility);
  }

  async function update(access, id, patch) {
    const f = await load(id);
    await guards.visibleThenWritable(access, {
      read: 'facility.read',
      write: 'facility.update',
      target: facilityTarget(f),
      what: 'Facility',
    });
    const diff = applyPatch(f, patch, UPDATABLE);
    f.updatedBy = access.userId;
    await f.save();
    const changes = diff();
    if (changes) {
      await audit.record({
        event: AUDIT_EVENTS.FACILITY_UPDATED,
        organizationId: f.organizationId,
        facilityId: f._id,
        target: { type: 'Facility', id: f._id },
        changes,
      });
    }
    return toFacilityDto(f);
  }

  async function setStatus(access, id, to, reason) {
    const f = await load(id);
    await guards.visibleThenWritable(access, {
      read: 'facility.read',
      write: 'facility.deactivate',
      target: facilityTarget(f),
      what: 'Facility',
    });
    if (to === 'inactive') {
      const active = await Department.countDocuments({
        facilityId: f._id,
        deletedAt: null,
        status: 'active',
      });
      if (active > 0) {
        throw conflict(
          `Deactivate its ${active} active department${active === 1 ? '' : 's'} first`,
          {
            details: [
              {
                path: 'status',
                message: 'Facility still has active departments',
                code: 'has_active_children',
              },
            ],
          },
        );
      }
    } else {
      const org = await Organization.findById(f.organizationId, { status: 1 }).lean();
      if (!org || org.status !== 'active') {
        throw conflict('Organization is inactive', {
          details: [
            { path: 'status', message: 'Organization is inactive', code: 'inactive_parent' },
          ],
        });
      }
    }
    const change = transitionStatus(f, to, { actorId: access.userId, reason });
    await f.save();
    await audit.record({
      event: AUDIT_EVENTS.FACILITY_STATUS_CHANGED,
      organizationId: f.organizationId,
      facilityId: f._id,
      target: { type: 'Facility', id: f._id },
      reason,
      metadata: change,
    });
    return toFacilityDto(f);
  }

  return { list, get, create, update, setStatus, visibleFilter };
}
