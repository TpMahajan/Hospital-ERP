import { AUDIT_EVENTS, isKnownPermission } from '@hospital-erp/shared';
import { conflict, forbidden, notFound, validationError } from '../../core/errors/app-error.js';
import { searchFilter } from '../../core/db/searchable.js';
import { Role } from '../rbac/rbac.models.js';
import { User } from '../users/user.model.js';
import { Organization } from '../organizations/organization.model.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { missingDelegation } from '../rbac/delegation.js';
import { allOf, paginate, transitionStatus } from '../master-data/index.js';

export const toRoleDto = (r) => ({
  id: String(r._id),
  organizationId: r.organizationId ? String(r.organizationId) : null,
  key: r.key,
  name: r.name,
  description: r.description ?? null,
  permissions: [...r.permissions].sort(),
  isSystem: Boolean(r.isSystem),
  defaultScope: r.defaultScope ?? null,
  status: r.status,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

export const slugify = (name) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 63);

const reserved = () =>
  forbidden(
    'System roles are managed by the platform and cannot be changed here — clone one to customise it',
    {
      details: [{ path: 'role', message: 'Reserved system role', code: 'reserved' }],
    },
  );

/**
 * Roles. Three kinds (ADR-0017):
 *   system   organizationId null, isSystem — code-owned templates, re-synced every deploy. NEVER writable via the API.
 *   custom   organizationId set — composed by hospital administrators from catalog permissions.
 * Hospital-level "hospital roles" are simply custom roles of the organization.
 *
 * Escalation rule: an administrator may not create/edit a role so that it holds an administrative or export
 * permission the administrator does not hold in that organization, and may not edit a role that already holds
 * such permissions they lack (otherwise editing would be a way around the rule).
 */
export function createRoleService({ audit, guards }) {
  const systemKeys = async () =>
    new Set((await Role.find({ organizationId: null }, { key: 1 }).lean()).map((r) => r.key));

  function checkPermissions(codes) {
    const bad = codes.filter((c) => !isKnownPermission(c));
    if (bad.length) {
      throw validationError(
        bad.map((c) => ({
          path: 'permissions',
          message: `Unknown permission "${c}"`,
          code: 'unknown_permission',
        })),
      );
    }
  }

  async function denyEscalation(access, missing, target) {
    await guards.deny('role.assign', target, {
      reason: 'privilege_escalation',
      missingPermissions: missing,
    });
  }

  function visibleFilter(access) {
    const scoped = scopeFilter(access, 'role.read', { facilityField: null, departmentField: null });
    if (Object.keys(scoped).length === 0) return {};
    return { $or: [{ organizationId: null }, ...(scoped.$or ?? [])] };
  }

  async function load(id) {
    const role = await Role.findById(id);
    if (!role) throw notFound('Role not found');
    return role;
  }

  /** Visible to the caller (system roles are visible to every role.read holder) else 404. */
  function assertVisible(access, role) {
    if (role.organizationId) {
      if (!access.can('role.read', { organizationId: role.organizationId }))
        throw notFound('Role not found');
    } else if (!access.hasPermission('role.read')) {
      throw notFound('Role not found');
    }
  }

  function resolveOrganizationId(access, permission, requested) {
    if (requested) return requested;
    const { all, scopes } = access.scopesFor(permission);
    const orgs = all
      ? []
      : [...new Set(scopes.filter((s) => !s.facilityIds.length).map((s) => s.organizationId))];
    if (orgs.length === 1) return orgs[0];
    throw validationError([
      { path: 'organizationId', message: 'organizationId is required', code: 'required' },
    ]);
  }

  async function list(access, { page, limit, sort, q, isSystem, status, organizationId }) {
    const filter = allOf(
      visibleFilter(access),
      searchFilter(q),
      isSystem === undefined ? {} : { isSystem: isSystem === 'true' },
      status ? { status } : {},
      organizationId ? { organizationId } : {},
    );
    const { items, total } = await paginate(Role, { filter, sort, page, limit });
    return { items: items.map(toRoleDto), total };
  }

  async function get(access, id) {
    const role = await load(id);
    assertVisible(access, role);
    const assignmentCount = await User.countDocuments({
      'roleAssignments.roleId': role._id,
      deletedAt: null,
    });
    const org = role.organizationId
      ? await Organization.findById(role.organizationId, { name: 1, code: 1 }).lean()
      : null;
    return {
      ...toRoleDto(role),
      assignmentCount,
      organization: org ? { id: String(org._id), name: org.name, code: org.code } : null,
    };
  }

  async function holders(access, code) {
    if (!isKnownPermission(code)) throw notFound('Permission not found');
    const roles = await Role.find(allOf(visibleFilter(access), { permissions: code }), {
      key: 1,
      name: 1,
      isSystem: 1,
      organizationId: 1,
      status: 1,
    })
      .sort({ name: 1 })
      .limit(100)
      .lean();
    return roles.map((r) => ({
      id: String(r._id),
      key: r.key,
      name: r.name,
      isSystem: r.isSystem,
      status: r.status,
      organizationId: r.organizationId ? String(r.organizationId) : null,
    }));
  }

  async function createCustom(
    access,
    { organizationId: requested, name, description, permissions, defaultScope },
    { auditEvent = AUDIT_EVENTS.ROLE_CREATED, extra } = {},
  ) {
    const organizationId = resolveOrganizationId(access, 'role.create', requested);
    await guards.requireAt(access, 'role.create', { organizationId });
    const org = await Organization.findOne(
      { _id: organizationId, deletedAt: null },
      { status: 1 },
    ).lean();
    if (!org) throw notFound('Organization not found');
    checkPermissions(permissions);
    const missing = missingDelegation(access, permissions, [{ organizationId }]);
    if (missing.length) await denyEscalation(access, missing, { organizationId });

    const key = slugify(name);
    if (!key)
      throw validationError([
        { path: 'name', message: 'Name must contain letters or digits', code: 'invalid' },
      ]);
    if ((await systemKeys()).has(key)) {
      throw conflict('That name is reserved for a system role', {
        details: [{ path: 'name', message: 'Reserved system role name', code: 'reserved' }],
      });
    }
    const role = new Role({
      organizationId,
      key,
      name,
      description,
      permissions: [...new Set(permissions)],
      isSystem: false,
      defaultScope,
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    try {
      await role.save();
    } catch (err) {
      if (err?.code === 11000) {
        throw conflict('A role with this name already exists in the organization', {
          details: [{ path: 'name', message: 'Duplicate role name', code: 'duplicate' }],
        });
      }
      throw err;
    }
    await audit.record({
      event: auditEvent,
      organizationId,
      target: { type: 'Role', id: role._id },
      metadata: { key, permissionCount: role.permissions.length, ...extra },
      changes: { after: { name, description, permissions: role.permissions } },
    });
    return toRoleDto(role);
  }

  /** Common load+authorize for changing an existing custom role. */
  async function loadWritable(access, id, permission) {
    const role = await load(id);
    assertVisible(access, role);
    if (role.isSystem || !role.organizationId) throw reserved();
    const target = { organizationId: role.organizationId };
    await guards.requireAt(access, permission, target);
    const missing = missingDelegation(access, role.permissions, [target]);
    if (missing.length) await denyEscalation(access, missing, target);
    return role;
  }

  async function update(access, id, patch) {
    const role = await loadWritable(access, id, 'role.update');
    const target = { organizationId: role.organizationId };
    const before = {
      name: role.name,
      description: role.description,
      defaultScope: role.defaultScope,
    };
    const permissionsBefore = [...role.permissions];

    if (patch.permissions) {
      checkPermissions(patch.permissions);
      const next = [...new Set(patch.permissions)];
      const missing = missingDelegation(access, next, [target]);
      if (missing.length) await denyEscalation(access, missing, target);
      role.permissions = next;
    }
    for (const k of ['name', 'description', 'defaultScope'])
      if (patch[k] !== undefined) role.set(k, patch[k]);
    role.updatedBy = access.userId;
    if (patch.name !== undefined && patch.name !== before.name) {
      const key = slugify(patch.name);
      if ((await systemKeys()).has(key)) {
        throw conflict('That name is reserved for a system role', {
          details: [{ path: 'name', message: 'Reserved system role name', code: 'reserved' }],
        });
      }
      // `key` stays stable (assignments and docs refer to it); only the display name changes.
    }
    await role.save();

    const added = role.permissions.filter((p) => !permissionsBefore.includes(p)).sort();
    const removed = permissionsBefore.filter((p) => !role.permissions.includes(p)).sort();
    const after = {
      name: role.name,
      description: role.description,
      defaultScope: role.defaultScope,
    };
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await audit.record({
        event: AUDIT_EVENTS.ROLE_CHANGED,
        organizationId: role.organizationId,
        target: { type: 'Role', id: role._id },
        changes: { before, after },
      });
    }
    if (added.length || removed.length) {
      const affected = await User.countDocuments({
        'roleAssignments.roleId': role._id,
        deletedAt: null,
      });
      await audit.record({
        event: AUDIT_EVENTS.PERMISSION_CHANGED,
        organizationId: role.organizationId,
        target: { type: 'Role', id: role._id },
        metadata: { roleKey: role.key, added, removed, affectedUsers: affected },
        changes: {
          before: { permissions: permissionsBefore.sort() },
          after: { permissions: [...role.permissions].sort() },
        },
      });
    }
    return toRoleDto(role);
  }

  async function setStatus(access, id, to, reason) {
    const role = await loadWritable(access, id, 'role.update');
    const change = transitionStatus(role, to, { actorId: access.userId, reason });
    await role.save();
    await audit.record({
      event: AUDIT_EVENTS.ROLE_STATUS_CHANGED,
      organizationId: role.organizationId,
      target: { type: 'Role', id: role._id },
      reason,
      metadata: { ...change, roleKey: role.key },
    });
    return toRoleDto(role);
  }

  async function remove(access, id) {
    const role = await loadWritable(access, id, 'role.delete');
    const inUse = await User.countDocuments({
      'roleAssignments.roleId': role._id,
      deletedAt: null,
    });
    if (inUse > 0) {
      throw conflict(
        `Role is assigned to ${inUse} user${inUse === 1 ? '' : 's'} — remove those assignments (or deactivate the role) first`,
        {
          details: [{ path: 'role', message: 'Role is in use', code: 'in_use' }],
        },
      );
    }
    await role.deleteOne();
    await audit.record({
      event: AUDIT_EVENTS.ROLE_DELETED,
      organizationId: role.organizationId,
      target: { type: 'Role', id: role._id },
      metadata: { roleKey: role.key },
      changes: { before: { name: role.name, permissions: role.permissions } },
    });
  }

  async function clone(access, id, { name, organizationId, description }) {
    const source = await load(id);
    assertVisible(access, source);
    return createCustom(
      access,
      {
        organizationId:
          organizationId ?? (source.organizationId ? String(source.organizationId) : undefined),
        name,
        description: description ?? source.description,
        permissions: [...source.permissions],
        defaultScope: source.defaultScope === 'platform' ? 'organization' : source.defaultScope,
      },
      { extra: { clonedFrom: String(source._id), clonedFromKey: source.key } },
    );
  }

  return { list, get, holders, createCustom, update, setStatus, remove, clone, visibleFilter };
}
