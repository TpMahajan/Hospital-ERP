import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound } from '../../core/errors/app-error.js';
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
import { Facility, Department } from '../organizations/organization.model.js';

const UPDATABLE = ['name', 'description', 'type'];

export const toDepartmentDto = (d) => ({
  id: String(d._id),
  organizationId: String(d.organizationId),
  facilityId: String(d.facilityId),
  name: d.name,
  code: d.code,
  description: d.description ?? null,
  type: d.type,
  status: d.status,
  statusChangedAt: d.statusChangedAt ?? null,
  statusReason: d.statusReason ?? null,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

const target = (d) => ({
  organizationId: d.organizationId,
  facilityId: d.facilityId,
  departmentId: d._id,
});

/**
 * Department. Belongs to ONE facility; its organization is taken from that facility, never from the request.
 * Departments are data, not an enum: hospitals define their own (the examples in the docs are not special).
 */
export function createDepartmentService({ audit, guards }) {
  async function load(id) {
    const d = await Department.findOne({ _id: id, deletedAt: null });
    if (!d) throw notFound('Department not found');
    return d;
  }

  const visibleFilter = (access) =>
    allOf({ deletedAt: null }, scopeFilter(access, 'department.read', { departmentField: '_id' }));

  async function list(access, { page, limit, sort, q, status, type, facilityId }) {
    const filter = allOf(
      visibleFilter(access),
      searchFilter(q),
      status ? { status } : {},
      type ? { type } : {},
      facilityId ? { facilityId } : {},
    );
    const { items, total } = await paginate(Department, { filter, sort, page, limit });
    const facilities = await Facility.find(
      { _id: inList([...new Set(items.map((i) => String(i.facilityId)))]) },
      { name: 1, code: 1 },
    ).lean();
    const byId = new Map(
      facilities.map((f) => [String(f._id), { id: String(f._id), name: f.name, code: f.code }]),
    );
    return {
      items: items.map((d) => ({
        ...toDepartmentDto(d),
        facility: byId.get(String(d.facilityId)) ?? null,
      })),
      total,
    };
  }

  async function get(access, id) {
    const d = await load(id);
    if (!access.can('department.read', target(d))) throw notFound('Department not found');
    const f = await Facility.findById(d.facilityId, { name: 1, code: 1, status: 1 }).lean();
    return {
      ...toDepartmentDto(d),
      facility: f ? { id: String(f._id), name: f.name, code: f.code, status: f.status } : null,
    };
  }

  async function create(access, body) {
    // Resolve the parent facility, then authorize against ITS organization — the client's word is not used.
    const facility = await Facility.findOne({ _id: body.facilityId, deletedAt: null });
    const scope = facility && { organizationId: facility.organizationId, facilityId: facility._id };
    if (!facility || !access.can('facility.read', scope)) throw notFound('Facility not found');
    await guards.requireAt(access, 'department.create', scope);
    if (facility.status !== 'active') {
      throw conflict('Facility is inactive', {
        details: [{ path: 'facilityId', message: 'Facility is inactive', code: 'inactive_parent' }],
      });
    }
    const { facilityId: _ignored, ...fields } = body;
    const dept = new Department({
      ...fields,
      facilityId: facility._id,
      organizationId: facility.organizationId,
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    await saveUnique(dept, {
      field: 'code',
      message: 'A department with this code already exists in the facility',
    });
    await audit.record({
      event: AUDIT_EVENTS.DEPARTMENT_CREATED,
      organizationId: dept.organizationId,
      facilityId: dept.facilityId,
      target: { type: 'Department', id: dept._id },
      metadata: { code: dept.code },
      changes: { after: snapshot(dept, ['name', 'code', 'type']) },
    });
    return toDepartmentDto(dept);
  }

  async function update(access, id, patch) {
    const d = await load(id);
    await guards.visibleThenWritable(access, {
      read: 'department.read',
      write: 'department.update',
      target: target(d),
      what: 'Department',
    });
    const diff = applyPatch(d, patch, UPDATABLE);
    d.updatedBy = access.userId;
    await d.save();
    const changes = diff();
    if (changes) {
      await audit.record({
        event: AUDIT_EVENTS.DEPARTMENT_UPDATED,
        organizationId: d.organizationId,
        facilityId: d.facilityId,
        target: { type: 'Department', id: d._id },
        changes,
      });
    }
    return toDepartmentDto(d);
  }

  async function setStatus(access, id, to, reason) {
    const d = await load(id);
    await guards.visibleThenWritable(access, {
      read: 'department.read',
      write: 'department.deactivate',
      target: target(d),
      what: 'Department',
    });
    if (to === 'active') {
      const f = await Facility.findById(d.facilityId, { status: 1 }).lean();
      if (!f || f.status !== 'active') {
        throw conflict('Facility is inactive', {
          details: [{ path: 'status', message: 'Facility is inactive', code: 'inactive_parent' }],
        });
      }
    }
    const change = transitionStatus(d, to, { actorId: access.userId, reason });
    await d.save();
    await audit.record({
      event: AUDIT_EVENTS.DEPARTMENT_STATUS_CHANGED,
      organizationId: d.organizationId,
      facilityId: d.facilityId,
      target: { type: 'Department', id: d._id },
      reason,
      metadata: change,
    });
    return toDepartmentDto(d);
  }

  return { list, get, create, update, setStatus, visibleFilter };
}
