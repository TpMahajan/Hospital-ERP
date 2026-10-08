import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { searchFilter } from '../../core/db/searchable.js';
import {
  allOf,
  applyPatch,
  paginate,
  saveUnique,
  snapshot,
  transitionStatus,
} from '../master-data/index.js';
import { Organization, Facility } from './organization.model.js';

const UPDATABLE = [
  'name',
  'legalName',
  'timezone',
  'locale',
  'currency',
  'branding',
  'contact',
  'address',
];
const AUDITED = [...UPDATABLE];

export const toOrganizationDto = (o) => ({
  id: String(o._id),
  name: o.name,
  code: o.code,
  legalName: o.legalName ?? null,
  timezone: o.timezone,
  locale: o.locale,
  currency: o.currency,
  branding: o.branding ?? {},
  contact: o.contact ?? {},
  address: o.address ?? {},
  status: o.status,
  statusChangedAt: o.statusChangedAt ?? null,
  statusReason: o.statusReason ?? null,
  createdAt: o.createdAt,
  updatedAt: o.updatedAt,
});

/**
 * Organization = tenant root. Creating/activating/deactivating one is a PLATFORM operation (a hospital's own
 * administrators can configure their organization but cannot create siblings or switch themselves off).
 */
export function createOrganizationService({ audit, guards, authService }) {
  const platformOnly = async (access, permission) => {
    if (!access.scopesFor(permission).all)
      await guards.deny(permission, { organizationId: null }, { reason: 'platform_only' });
  };

  async function load(id) {
    const org = await Organization.findOne({ _id: id, deletedAt: null });
    if (!org) throw notFound('Organization not found');
    return org;
  }

  const visibleFilter = (access) =>
    allOf(
      { deletedAt: null },
      scopeFilter(access, 'organization.read', {
        organizationField: '_id',
        facilityField: null,
        departmentField: null,
      }),
    );

  async function list(access, { page, limit, sort, q, status }) {
    const filter = allOf(visibleFilter(access), searchFilter(q), status ? { status } : {});
    const { items, total } = await paginate(Organization, { filter, sort, page, limit });
    return { items: items.map(toOrganizationDto), total };
  }

  async function get(access, id) {
    const org = await load(id);
    if (!access.can('organization.read', { organizationId: org._id }))
      throw notFound('Organization not found');
    const [facilities, activeFacilities] = await Promise.all([
      Facility.countDocuments({ organizationId: org._id, deletedAt: null }),
      Facility.countDocuments({ organizationId: org._id, deletedAt: null, status: 'active' }),
    ]);
    return { ...toOrganizationDto(org), counts: { facilities, activeFacilities } };
  }

  async function create(access, body) {
    await platformOnly(access, 'organization.create');
    const org = new Organization({ ...body, createdBy: access.userId, updatedBy: access.userId });
    await saveUnique(org, {
      field: 'code',
      message: 'An organization with this code already exists',
    });
    await audit.record({
      event: AUDIT_EVENTS.ORGANIZATION_CREATED,
      organizationId: org._id,
      target: { type: 'Organization', id: org._id },
      metadata: { code: org.code },
      changes: { after: snapshot(org, AUDITED) },
    });
    return toOrganizationDto(org);
  }

  async function update(access, id, patch) {
    const org = await load(id);
    await guards.visibleThenWritable(access, {
      read: 'organization.read',
      write: 'organization.update',
      target: { organizationId: org._id },
      what: 'Organization',
    });
    const diff = applyPatch(org, patch, UPDATABLE);
    org.updatedBy = access.userId;
    await org.save();
    const changes = diff();
    if (changes) {
      await audit.record({
        event: AUDIT_EVENTS.ORGANIZATION_UPDATED,
        organizationId: org._id,
        target: { type: 'Organization', id: org._id },
        changes,
      });
    }
    return toOrganizationDto(org);
  }

  async function setStatus(access, id, to, reason) {
    await platformOnly(access, 'organization.deactivate');
    const org = await load(id);
    if (to === 'inactive') {
      const active = await Facility.countDocuments({
        organizationId: org._id,
        deletedAt: null,
        status: 'active',
      });
      if (active > 0) {
        throw conflict(
          `Deactivate its ${active} active facilit${active === 1 ? 'y' : 'ies'} first`,
          {
            details: [
              {
                path: 'status',
                message: 'Organization still has active facilities',
                code: 'has_active_children',
              },
            ],
          },
        );
      }
    }
    const change = transitionStatus(org, to, { actorId: access.userId, reason });
    await org.save();
    let revoked = 0;
    if (to === 'inactive') {
      // Members of a deactivated organization are signed out everywhere, immediately.
      ({ revoked } = await authService.revokeSessions({
        filter: { organizationId: org._id },
        reason: 'organization_deactivated',
      }));
    }
    await audit.record({
      event: AUDIT_EVENTS.ORGANIZATION_STATUS_CHANGED,
      organizationId: org._id,
      target: { type: 'Organization', id: org._id },
      reason,
      metadata: { ...change, sessionsRevoked: revoked },
    });
    return toOrganizationDto(org);
  }

  return { list, get, create, update, setStatus, visibleFilter };
}
