import { randomBytes } from 'node:crypto';
import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { elemMatch, inList, ne } from '../../core/db/query.js';
import { searchFilter } from '../../core/db/searchable.js';
import { allOf, diffSnapshots, paginate, snapshot } from '../master-data/index.js';
import { User, Credential } from './user.model.js';
import { Role } from '../rbac/rbac.models.js';
import { Organization, Facility, Department } from '../organizations/organization.model.js';
import { footprintElements, scopeElements, scopeProblems } from '../rbac/footprint.js';
import {
  coversAll,
  coversAny,
  holdsInOrganization,
  uncovered,
  missingDelegation,
} from '../rbac/delegation.js';

const ids = (xs) => (xs ?? []).map(String);

export const toUserDto = (u, credential) => ({
  id: String(u._id),
  email: u.email,
  name: { first: u.name?.first ?? null, last: u.name?.last ?? null },
  phone: u.phone ?? null,
  userType: u.userType,
  status: u.status,
  organizationId: u.organizationId ? String(u.organizationId) : null,
  staffProfile: u.staffProfile
    ? {
        employeeId: u.staffProfile.employeeId ?? null,
        designation: u.staffProfile.designation ?? null,
        facilityId: u.staffProfile.facilityId ? String(u.staffProfile.facilityId) : null,
        departmentId: u.staffProfile.departmentId ? String(u.staffProfile.departmentId) : null,
        joinedOn: u.staffProfile.joinedOn ?? null,
        licenses: (u.staffProfile.licenses ?? []).map((l) => ({
          kind: l.kind,
          number: l.number,
          authority: l.authority ?? null,
        })),
      }
    : null,
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
  updatedAt: u.updatedAt,
  ...(credential
    ? {
        locked: Boolean(
          credential.adminLocked || (credential.lockedUntil && credential.lockedUntil > new Date()),
        ),
        lockedByAdministrator: Boolean(credential.adminLocked),
        mustChangePassword: Boolean(credential.mustChangePassword),
      }
    : {}),
});

/** Strong one-time password handed to the administrator once; the user must change it at first sign-in. */
export const generateTemporaryPassword = () => randomBytes(15).toString('base64url');

/**
 * User administration (ADR-0016/0017).
 *
 * Authority rules, in one place:
 *  • VISIBLE   a user is visible when ANY element of their footprint is inside the caller's `user.read` scope.
 *  • MANAGEABLE a user may be changed only when the caller covers the user's WHOLE footprint for that
 *              permission — a facility administrator cannot modify someone who also works elsewhere or is org-wide.
 *  • NEVER SELF  administrators cannot change their own status, lock, roles or scope through these endpoints.
 *  • DELEGATION  roles can only be assigned if the caller holds, in the target scope, every administrative/export
 *              permission the role contains (clinical permissions need not be held).
 *  • SURVIVAL   the last active platform administrator can never be deactivated, locked or demoted.
 */
export function createUserService({ audit, guards, authService, realtime, hasher, db }) {
  // ------------------------------------------------------------------ authorization helpers

  async function loadUser(id) {
    const user = await User.findOne({ _id: id, deletedAt: null });
    if (!user) throw notFound('User not found');
    return user;
  }

  function assertVisible(access, user) {
    if (!coversAny(access, 'user.read', footprintElements(user))) throw notFound('User not found');
  }

  /** Visible, not the caller, and the caller covers the whole footprint for `permission`. */
  async function assertManageable(access, user, permission, { allowSelf = false } = {}) {
    assertVisible(access, user);
    const elements = footprintElements(user);
    if (!allowSelf && String(user._id) === access.userId) {
      await guards.deny(permission, elements[0], { reason: 'self_modification' });
    }
    const missing = uncovered(access, permission, elements);
    if (missing.length)
      await guards.deny(permission, missing[0], {
        reason: 'user_outside_scope',
        uncoveredElements: missing.length,
      });
  }

  async function assertNotLastPlatformAdmin(user) {
    const superRole = await Role.findOne(
      { organizationId: null, key: 'super_admin' },
      { _id: 1 },
    ).lean();
    if (!superRole) return;
    const holds = (u) =>
      u.roleAssignments.some(
        (a) => String(a.roleId) === String(superRole._id) && a.scope.organizationId == null,
      );
    if (!holds(user)) return;
    const others = await User.countDocuments({
      _id: ne(user._id),
      deletedAt: null,
      status: 'active',
      roleAssignments: elemMatch({ roleId: superRole._id, 'scope.organizationId': null }),
    });
    if (others === 0) {
      throw conflict('This is the last active platform administrator', {
        details: [
          {
            path: 'user',
            message: 'The last platform administrator cannot be removed, locked or deactivated',
            code: 'last_platform_admin',
          },
        ],
      });
    }
  }

  // ------------------------------------------------------------------ validation helpers

  async function validateStaffProfile(organizationId, sp) {
    if (!sp || (!sp.facilityId && !sp.departmentId)) return;
    if (sp.departmentId && !sp.facilityId) {
      throw validationError([
        {
          path: 'staffProfile.facilityId',
          message: 'A department requires its facility',
          code: 'required',
        },
      ]);
    }
    const facility = await Facility.findOne(
      { _id: sp.facilityId, organizationId, deletedAt: null },
      { status: 1 },
    ).lean();
    if (!facility || facility.status !== 'active') {
      throw validationError([
        {
          path: 'staffProfile.facilityId',
          message: 'Unknown or inactive facility in this organization',
          code: 'invalid',
        },
      ]);
    }
    if (sp.departmentId) {
      const dept = await Department.findOne(
        { _id: sp.departmentId, facilityId: sp.facilityId, organizationId, deletedAt: null },
        { status: 1 },
      ).lean();
      if (!dept || dept.status !== 'active') {
        throw validationError([
          {
            path: 'staffProfile.departmentId',
            message: 'Unknown or inactive department in this facility',
            code: 'invalid',
          },
        ]);
      }
    }
  }

  /**
   * Validate and authorize ONE assignment {roleId, scope}. Returns the normalised assignment and its
   * footprint elements. Throws 422 for malformed/unknown, 403 (+audit) for out-of-scope or escalation.
   */
  async function validateAssignment(access, { roleId, scope = {} }) {
    const role = await Role.findById(roleId);
    const roleVisible =
      role &&
      (role.organizationId
        ? access.can('role.read', { organizationId: role.organizationId })
        : access.hasPermission('role.read'));
    if (!role || !roleVisible)
      throw validationError([{ path: 'roleId', message: 'Role not found', code: 'invalid' }]);
    if (role.status !== 'active')
      throw validationError([{ path: 'roleId', message: 'Role is inactive', code: 'inactive' }]);

    const norm = {
      organizationId: scope.organizationId ?? null,
      facilityIds: ids(scope.facilityIds),
      departmentIds: ids(scope.departmentIds),
    };
    const problems = scopeProblems(norm);
    if (problems.length)
      throw validationError(
        problems.map((m) => ({ path: 'scope', message: m, code: 'invalid_scope' })),
      );
    if (role.defaultScope === 'platform' && norm.organizationId !== null) {
      throw validationError([
        {
          path: 'scope.organizationId',
          message: 'This role is platform-wide',
          code: 'invalid_scope',
        },
      ]);
    }
    if (role.organizationId && String(role.organizationId) !== String(norm.organizationId)) {
      throw validationError([
        {
          path: 'roleId',
          message: 'This role belongs to a different organization than the scope',
          code: 'invalid_scope',
        },
      ]);
    }

    if (norm.organizationId !== null) {
      const org = await Organization.findOne(
        { _id: norm.organizationId, deletedAt: null },
        { status: 1 },
      ).lean();
      if (!org || org.status !== 'active') {
        throw validationError([
          {
            path: 'scope.organizationId',
            message: 'Unknown or inactive organization',
            code: 'invalid',
          },
        ]);
      }
      if (norm.facilityIds.length) {
        const found = await Facility.countDocuments({
          _id: inList(norm.facilityIds),
          organizationId: norm.organizationId,
          deletedAt: null,
          status: 'active',
        });
        if (found !== norm.facilityIds.length) {
          throw validationError([
            {
              path: 'scope.facilityIds',
              message: 'Every facility must exist, be active and belong to the organization',
              code: 'invalid',
            },
          ]);
        }
      }
      if (norm.departmentIds.length) {
        const found = await Department.countDocuments({
          _id: inList(norm.departmentIds),
          facilityId: norm.facilityIds[0],
          organizationId: norm.organizationId,
          deletedAt: null,
          status: 'active',
        });
        if (found !== norm.departmentIds.length) {
          throw validationError([
            {
              path: 'scope.departmentIds',
              message: 'Every department must exist, be active and belong to the facility',
              code: 'invalid',
            },
          ]);
        }
      }
    }

    const elements = scopeElements(norm);
    const outside = uncovered(access, 'role.assign', elements);
    if (outside.length)
      await guards.deny('role.assign', outside[0], {
        reason: 'scope_outside_caller',
        roleKey: role.key,
      });
    const missing = missingDelegation(access, role.permissions, elements);
    if (missing.length) {
      await guards.deny('role.assign', elements[0], {
        reason: 'privilege_escalation',
        roleKey: role.key,
        missingPermissions: missing,
      });
    }
    return { role, scope: norm, elements };
  }

  const sameScope = (a, b) =>
    String(a.organizationId ?? null) === String(b.organizationId ?? null) &&
    JSON.stringify([...ids(a.facilityIds)].sort()) ===
      JSON.stringify([...ids(b.facilityIds)].sort()) &&
    JSON.stringify([...ids(a.departmentIds)].sort()) ===
      JSON.stringify([...ids(b.departmentIds)].sort());

  const scopeMeta = (s) => ({
    organizationId: s.organizationId ? String(s.organizationId) : null,
    facilityIds: ids(s.facilityIds),
    departmentIds: ids(s.departmentIds),
  });

  // ------------------------------------------------------------------ list / detail

  function visibilityFilter(access, permission = 'user.read') {
    const { all, scopes } = access.scopesFor(permission);
    if (all) return {};
    if (!scopes.length) return { _id: inList([]) };
    return {
      $or: scopes.map((s) => {
        if (s.departmentIds.length) return { 'scopeIndex.departmentIds': inList(s.departmentIds) };
        if (s.facilityIds.length) return { 'scopeIndex.facilityIds': inList(s.facilityIds) };
        return { 'scopeIndex.organizationIds': s.organizationId };
      }),
    };
  }

  async function list(
    access,
    { page, limit, sort, q, status, userType, roleId, facilityId, departmentId, organizationId },
  ) {
    const filter = allOf(
      { deletedAt: null },
      visibilityFilter(access),
      searchFilter(q),
      status ? { status } : {},
      userType ? { userType } : {},
      roleId ? { 'roleAssignments.roleId': roleId } : {},
      facilityId ? { 'scopeIndex.facilityIds': facilityId } : {},
      departmentId ? { 'scopeIndex.departmentIds': departmentId } : {},
      organizationId ? { 'scopeIndex.organizationIds': organizationId } : {},
    );
    const mapped = sort.map(([f, d]) => [f === 'name' ? 'name.first' : f, d]);
    const { items, total } = await paginate(User, { filter, sort: mapped, page, limit });
    const roleIds = [
      ...new Set(items.flatMap((u) => u.roleAssignments.map((a) => String(a.roleId)))),
    ];
    const roles = roleIds.length
      ? await Role.find({ _id: inList(roleIds) }, { key: 1, name: 1 }).lean()
      : [];
    const roleById = new Map(
      roles.map((r) => [String(r._id), { id: String(r._id), key: r.key, name: r.name }]),
    );
    return {
      items: items.map((u) => ({
        ...toUserDto(u),
        roles: [
          ...new Map(
            u.roleAssignments
              .map((a) => [String(a.roleId), roleById.get(String(a.roleId))])
              .filter(([, v]) => v),
          ).values(),
        ],
      })),
      total,
    };
  }

  async function hydrateAssignments(user) {
    const roleIds = [...new Set(user.roleAssignments.map((a) => String(a.roleId)))];
    const facIds = [...new Set(user.roleAssignments.flatMap((a) => ids(a.scope.facilityIds)))];
    const depIds = [...new Set(user.roleAssignments.flatMap((a) => ids(a.scope.departmentIds)))];
    const orgIds = [
      ...new Set(
        user.roleAssignments
          .map((a) => a.scope.organizationId)
          .filter(Boolean)
          .map(String),
      ),
    ];
    const [roles, facilities, departments, orgs] = await Promise.all([
      Role.find({ _id: inList(roleIds) }, { key: 1, name: 1, isSystem: 1, status: 1 }).lean(),
      Facility.find({ _id: inList(facIds) }, { name: 1, code: 1 }).lean(),
      Department.find({ _id: inList(depIds) }, { name: 1, code: 1 }).lean(),
      Organization.find({ _id: inList(orgIds) }, { name: 1, code: 1 }).lean(),
    ]);
    const by = (xs, shape) => new Map(xs.map((x) => [String(x._id), shape(x)]));
    const roleBy = by(roles, (r) => ({
      id: String(r._id),
      key: r.key,
      name: r.name,
      isSystem: r.isSystem,
      status: r.status,
    }));
    const facBy = by(facilities, (f) => ({ id: String(f._id), name: f.name, code: f.code }));
    const depBy = by(departments, (d) => ({ id: String(d._id), name: d.name, code: d.code }));
    const orgBy = by(orgs, (o) => ({ id: String(o._id), name: o.name, code: o.code }));
    return user.roleAssignments.map((a) => ({
      id: String(a._id),
      role: roleBy.get(String(a.roleId)) ?? {
        id: String(a.roleId),
        key: 'unknown',
        name: 'Unknown role',
      },
      scope: {
        ...scopeMeta(a.scope),
        platformWide: a.scope.organizationId == null,
        organization: a.scope.organizationId
          ? (orgBy.get(String(a.scope.organizationId)) ?? null)
          : null,
        facilities: ids(a.scope.facilityIds).map(
          (i) => facBy.get(i) ?? { id: i, name: 'Unknown facility' },
        ),
        departments: ids(a.scope.departmentIds).map(
          (i) => depBy.get(i) ?? { id: i, name: 'Unknown department' },
        ),
      },
      assignedAt: a.assignedAt,
      assignedBy: a.assignedBy ? String(a.assignedBy) : null,
    }));
  }

  async function get(access, id) {
    const user = await loadUser(id);
    assertVisible(access, user);
    const credential = await Credential.findOne(
      { userId: user._id },
      { adminLocked: 1, lockedUntil: 1, mustChangePassword: 1 },
    ).lean();
    const elements = footprintElements(user);
    const dto = toUserDto(user, credential);
    // Names for the staff placement, so the UI never has to show raw ids. Only what the caller may see.
    if (dto.staffProfile?.facilityId) {
      const [facility, department] = await Promise.all([
        Facility.findById(dto.staffProfile.facilityId, { name: 1, code: 1 }).lean(),
        dto.staffProfile.departmentId
          ? Department.findById(dto.staffProfile.departmentId, { name: 1, code: 1 }).lean()
          : null,
      ]);
      const brief = (x) => (x ? { id: String(x._id), name: x.name, code: x.code } : null);
      dto.staffProfile.facility = brief(facility);
      dto.staffProfile.department = brief(department);
    }
    return {
      ...dto,
      roleAssignments: await hydrateAssignments(user),
      // What THIS caller may do with the user — drives the UI; the API still enforces every action.
      capabilities: {
        isSelf: String(user._id) === access.userId,
        canUpdate: String(user._id) !== access.userId && coversAll(access, 'user.update', elements),
        canDeactivate:
          String(user._id) !== access.userId && coversAll(access, 'user.deactivate', elements),
        canResetPassword:
          String(user._id) !== access.userId && coversAll(access, 'user.reset_password', elements),
        canAssignRoles:
          String(user._id) !== access.userId && coversAll(access, 'role.assign', elements),
        canRevokeSessions: coversAll(access, 'session.revoke', elements),
      },
    };
  }

  // ------------------------------------------------------------------ create

  function duplicateError(err) {
    if (err?.code !== 11000) return err;
    if (err.keyPattern?.email)
      return conflict('A user with this email already exists', {
        details: [{ path: 'email', message: 'Email already registered', code: 'duplicate' }],
      });
    return conflict('Employee ID is already used in this organization', {
      details: [
        {
          path: 'staffProfile.employeeId',
          message: 'Employee ID already in use',
          code: 'duplicate',
        },
      ],
    });
  }

  async function create(access, body) {
    const { email, name, phone, userType = 'staff', staffProfile, roleAssignments = [] } = body;
    if (staffProfile && userType !== 'staff') {
      throw validationError([
        { path: 'staffProfile', message: 'Only staff users have a staff profile', code: 'invalid' },
      ]);
    }

    // Home organization: explicit, else inferred from the assignments, else the caller's only organization.
    let organizationId = body.organizationId;
    if (organizationId === undefined) {
      const orgs = [
        ...new Set(roleAssignments.map((a) => a.scope?.organizationId).filter(Boolean)),
      ];
      if (orgs.length === 1) organizationId = orgs[0];
      else {
        const { all, scopes } = access.scopesFor('user.create');
        const mine = all ? [] : [...new Set(scopes.map((s) => s.organizationId))];
        if (mine.length === 1) organizationId = mine[0];
      }
    }
    if (organizationId === undefined) {
      throw validationError([
        {
          path: 'organizationId',
          message: 'organizationId is required (null for a platform-level user)',
          code: 'required',
        },
      ]);
    }
    if (organizationId !== null) {
      const org = await Organization.findOne(
        { _id: organizationId, deletedAt: null },
        { status: 1 },
      ).lean();
      // Same answer for "does not exist" and "not yours": do not reveal other tenants.
      if (!org || !holdsInOrganization(access, 'user.create', organizationId))
        throw notFound('Organization not found');
      if (org.status !== 'active')
        throw conflict('Organization is inactive', {
          details: [
            {
              path: 'organizationId',
              message: 'Organization is inactive',
              code: 'inactive_parent',
            },
          ],
        });
    }
    await validateStaffProfile(organizationId, staffProfile);

    const validated = [];
    for (const a of roleAssignments) validated.push(await validateAssignment(access, a));

    const draft = {
      organizationId,
      roleAssignments: validated.map((v) => ({ scope: v.scope })),
      staffProfile,
    };
    const elements = footprintElements(draft);
    const hasScopedInfo = validated.length > 0 || Boolean(staffProfile?.facilityId);
    const missing = uncovered(access, 'user.create', elements);
    if (missing.length) {
      if (!hasScopedInfo) {
        throw validationError([
          {
            path: 'staffProfile',
            message:
              'Choose a facility (staff profile) or a role scope inside the area you administer',
            code: 'scope_required',
          },
        ]);
      }
      await guards.deny('user.create', missing[0], { reason: 'user_outside_scope' });
    }
    if (organizationId === null && !access.scopesFor('user.create').all)
      await guards.deny('user.create', { organizationId: null });

    const temporaryPassword = generateTemporaryPassword();
    const user = new User({
      email,
      name,
      phone,
      userType,
      organizationId,
      status: 'active',
      staffProfile,
      roleAssignments: validated.map((v) => ({
        roleId: v.role._id,
        scope: v.scope,
        assignedBy: access.userId,
      })),
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    const passwordHash = await hasher.hash(temporaryPassword);
    try {
      await db.withTransaction(async (session) => {
        await user.save({ session });
        await Credential.create([{ userId: user._id, passwordHash, mustChangePassword: true }], {
          session,
        });
        await audit.record(
          {
            event: AUDIT_EVENTS.USER_CREATED,
            organizationId,
            target: { type: 'User', id: user._id },
            metadata: { userType, assignments: validated.length },
            changes: { after: { email, name, userType, staffProfile: staffProfile ?? null } },
          },
          { strict: true, session },
        );
        for (const v of validated) {
          await audit.record(
            {
              event: AUDIT_EVENTS.USER_ROLE_ASSIGNED,
              organizationId,
              target: { type: 'User', id: user._id },
              metadata: {
                roleId: String(v.role._id),
                roleKey: v.role.key,
                scope: scopeMeta(v.scope),
                at: 'creation',
              },
            },
            { strict: true, session },
          );
        }
      });
    } catch (err) {
      throw duplicateError(err);
    }
    return { user: toUserDto(user, { mustChangePassword: true }), temporaryPassword };
  }

  // ------------------------------------------------------------------ update

  async function update(access, id, patch) {
    const user = await loadUser(id);
    await assertManageable(access, user, 'user.update');
    if (patch.staffProfile && user.userType !== 'staff') {
      throw validationError([
        { path: 'staffProfile', message: 'Only staff users have a staff profile', code: 'invalid' },
      ]);
    }
    const KEYS = ['name', 'phone', 'staffProfile'];
    const before = snapshot(user, KEYS);
    for (const k of Object.keys(patch.name ?? {})) user.set(`name.${k}`, patch.name[k]);
    if (patch.phone !== undefined) user.phone = patch.phone ?? undefined;
    if (patch.staffProfile !== undefined) {
      if (patch.staffProfile === null) user.staffProfile = undefined;
      else {
        const merged = { ...(user.staffProfile?.toObject?.() ?? {}), ...patch.staffProfile };
        await validateStaffProfile(user.organizationId, merged);
        // The NEW placement must also be inside the caller's authority.
        const newElements = footprintElements({
          organizationId: user.organizationId,
          roleAssignments: [],
          staffProfile: merged,
        }).filter((e) => e.facilityId);
        const missing = uncovered(access, 'user.update', newElements);
        if (missing.length)
          await guards.deny('user.update', missing[0], { reason: 'new_placement_outside_scope' });
        user.staffProfile = merged;
      }
    }
    user.updatedBy = access.userId;
    try {
      await user.save();
    } catch (err) {
      throw duplicateError(err);
    }
    const changes = diffSnapshots(before, snapshot(user, KEYS));
    if (changes) {
      await audit.record({
        event: AUDIT_EVENTS.USER_UPDATED,
        organizationId: user.organizationId,
        target: { type: 'User', id: user._id },
        changes,
      });
    }
    const credential = await Credential.findOne(
      { userId: user._id },
      { adminLocked: 1, lockedUntil: 1, mustChangePassword: 1 },
    ).lean();
    return toUserDto(user, credential);
  }

  // ------------------------------------------------------------------ status, lock, password

  const revokeAll = (user, reason) =>
    authService.revokeSessions({ filter: { userId: user._id }, reason });

  async function deactivate(access, id, reason) {
    const user = await loadUser(id);
    await assertManageable(access, user, 'user.deactivate');
    if (user.status === 'inactive')
      throw conflict('Already inactive', {
        details: [{ path: 'status', message: 'Already inactive', code: 'no_change' }],
      });
    await assertNotLastPlatformAdmin(user);
    user.status = 'inactive';
    user.updatedBy = access.userId;
    await user.save();
    const { revoked } = await revokeAll(user, 'user_deactivated');
    await audit.record({
      event: AUDIT_EVENTS.USER_DEACTIVATED,
      organizationId: user.organizationId,
      target: { type: 'User', id: user._id },
      reason,
      metadata: { sessionsRevoked: revoked },
    });
    return toUserDto(user);
  }

  async function activate(access, id, reason) {
    const user = await loadUser(id);
    await assertManageable(access, user, 'user.deactivate');
    if (user.status === 'active')
      throw conflict('Already active', {
        details: [{ path: 'status', message: 'Already active', code: 'no_change' }],
      });
    if (user.organizationId) {
      const org = await Organization.findById(user.organizationId, { status: 1 }).lean();
      if (!org || org.status !== 'active')
        throw conflict('Organization is inactive', {
          details: [
            { path: 'status', message: 'Organization is inactive', code: 'inactive_parent' },
          ],
        });
    }
    user.status = 'active';
    user.updatedBy = access.userId;
    await user.save();
    await audit.record({
      event: AUDIT_EVENTS.USER_ACTIVATED,
      organizationId: user.organizationId,
      target: { type: 'User', id: user._id },
      reason,
    });
    return toUserDto(user);
  }

  async function setLock(access, id, locked, reason) {
    const user = await loadUser(id);
    await assertManageable(access, user, 'user.deactivate');
    const credential = await Credential.findOne({ userId: user._id });
    if (!credential) throw notFound('User not found');
    if (locked) {
      if (credential.adminLocked)
        throw conflict('Already locked', {
          details: [{ path: 'locked', message: 'Already locked', code: 'no_change' }],
        });
      await assertNotLastPlatformAdmin(user);
      credential.adminLocked = true;
      credential.adminLockedAt = new Date();
      credential.adminLockedBy = access.userId;
    } else {
      const wasLocked =
        credential.adminLocked || (credential.lockedUntil && credential.lockedUntil > new Date());
      if (!wasLocked)
        throw conflict('Not locked', {
          details: [{ path: 'locked', message: 'Account is not locked', code: 'no_change' }],
        });
      credential.adminLocked = false;
      credential.adminLockedAt = undefined;
      credential.adminLockedBy = undefined;
      credential.lockedUntil = undefined;
      credential.failedLoginCount = 0;
    }
    await credential.save();
    let revoked = 0;
    if (locked) ({ revoked } = await revokeAll(user, 'user_locked'));
    await audit.record({
      event: locked ? AUDIT_EVENTS.USER_LOCKED : AUDIT_EVENTS.USER_UNLOCKED,
      organizationId: user.organizationId,
      target: { type: 'User', id: user._id },
      reason,
      metadata: locked ? { sessionsRevoked: revoked } : undefined,
    });
    return toUserDto(user, credential);
  }

  async function resetPassword(access, id) {
    const user = await loadUser(id);
    await assertManageable(access, user, 'user.reset_password');
    const credential = await Credential.findOne({ userId: user._id });
    if (!credential) throw notFound('User not found');
    const temporaryPassword = generateTemporaryPassword();
    credential.passwordHash = await hasher.hash(temporaryPassword);
    credential.passwordChangedAt = new Date();
    credential.mustChangePassword = true;
    credential.failedLoginCount = 0;
    await credential.save();
    const { revoked } = await revokeAll(user, 'password_reset_by_admin');
    // The temporary password is returned ONCE to the administrator and is never stored in clear, logged or audited.
    await audit.record({
      event: AUDIT_EVENTS.USER_PASSWORD_RESET,
      organizationId: user.organizationId,
      target: { type: 'User', id: user._id },
      metadata: { sessionsRevoked: revoked },
    });
    return { temporaryPassword };
  }

  // ------------------------------------------------------------------ role assignments

  /** Common preconditions for changing a user's assignments. */
  async function loadForAssignmentChange(access, id) {
    const user = await loadUser(id);
    await assertManageable(access, user, 'role.assign');
    return user;
  }

  async function addAssignment(access, id, body) {
    const user = await loadForAssignmentChange(access, id);
    const v = await validateAssignment(access, body);
    if (
      user.roleAssignments.some(
        (a) => String(a.roleId) === String(v.role._id) && sameScope(a.scope, v.scope),
      )
    ) {
      throw conflict('The user already has this role in this scope', {
        details: [{ path: 'roleId', message: 'Duplicate assignment', code: 'duplicate' }],
      });
    }
    user.roleAssignments.push({ roleId: v.role._id, scope: v.scope, assignedBy: access.userId });
    user.updatedBy = access.userId;
    await user.save();
    realtime.disconnectUser(user._id); // reconnect picks up the new real-time channel memberships
    const assignment = user.roleAssignments.at(-1);
    await audit.record({
      event: AUDIT_EVENTS.USER_ROLE_ASSIGNED,
      organizationId: v.scope.organizationId ?? user.organizationId,
      facilityId: v.scope.facilityIds[0],
      target: { type: 'User', id: user._id },
      metadata: {
        assignmentId: String(assignment._id),
        roleId: String(v.role._id),
        roleKey: v.role.key,
        scope: scopeMeta(v.scope),
      },
    });
    return {
      assignmentId: String(assignment._id),
      roleAssignments: await hydrateAssignments(user),
    };
  }

  function findAssignment(user, assignmentId) {
    const a = user.roleAssignments.id(assignmentId);
    if (!a) throw notFound('Role assignment not found');
    return a;
  }

  async function changeAssignmentScope(access, id, assignmentId, scope) {
    const user = await loadForAssignmentChange(access, id);
    const a = findAssignment(user, assignmentId);
    const v = await validateAssignment(access, { roleId: a.roleId, scope });
    if (
      user.roleAssignments.some(
        (x) =>
          String(x._id) !== String(a._id) &&
          String(x.roleId) === String(a.roleId) &&
          sameScope(x.scope, v.scope),
      )
    ) {
      throw conflict('The user already has this role in this scope', {
        details: [{ path: 'scope', message: 'Duplicate assignment', code: 'duplicate' }],
      });
    }
    const before = scopeMeta(a.scope);
    a.scope = v.scope;
    user.updatedBy = access.userId;
    await user.save();
    realtime.disconnectUser(user._id);
    await audit.record({
      event: AUDIT_EVENTS.USER_SCOPE_CHANGED,
      organizationId: v.scope.organizationId ?? user.organizationId,
      target: { type: 'User', id: user._id },
      metadata: { assignmentId: String(a._id), roleKey: v.role.key },
      changes: { before: { scope: before }, after: { scope: scopeMeta(v.scope) } },
    });
    return { roleAssignments: await hydrateAssignments(user) };
  }

  async function removeAssignment(access, id, assignmentId) {
    const user = await loadForAssignmentChange(access, id);
    const a = findAssignment(user, assignmentId);
    const role = await Role.findById(a.roleId, { key: 1 }).lean();
    if (role?.key === 'super_admin' && a.scope.organizationId == null)
      await assertNotLastPlatformAdmin(user);
    const removedScope = scopeMeta(a.scope);
    a.deleteOne();
    user.updatedBy = access.userId;
    await user.save();
    realtime.disconnectUser(user._id);
    await audit.record({
      event: AUDIT_EVENTS.USER_ROLE_REMOVED,
      organizationId: removedScope.organizationId ?? user.organizationId,
      target: { type: 'User', id: user._id },
      metadata: { assignmentId, roleId: String(a.roleId), roleKey: role?.key, scope: removedScope },
    });
    return { roleAssignments: await hydrateAssignments(user) };
  }

  // ------------------------------------------------------------------ patient logins (Phase 2)

  /**
   * Create the login of a PATIENT (`userType: patient`) linked to their patient record. Called only by the patient
   * module, inside its transaction (`session`); it has no HTTP route of its own. The caller has already checked
   * `user.create` for the organization. The account gets the system `patient` role at organization scope — its
   * permissions are `self.*`, whose ownership rule (a patient sees only the record linked to their login) is enforced
   * by the patient self-service, never by role scope.
   */
  async function createPatientAccount(access, { patient, email, session }) {
    const role = await Role.findOne({ organizationId: null, key: 'patient', status: 'active' });
    if (!role) throw conflict('The Patient role is not available');
    const temporaryPassword = generateTemporaryPassword();
    const user = new User({
      email,
      name: { first: patient.name.first, last: patient.name.last },
      phone: patient.contact?.mobile,
      userType: 'patient',
      organizationId: patient.organizationId,
      status: 'active',
      patientId: patient._id,
      roleAssignments: [
        {
          roleId: role._id,
          scope: { organizationId: patient.organizationId },
          assignedBy: access.userId,
        },
      ],
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    const passwordHash = await hasher.hash(temporaryPassword);
    try {
      await user.save({ session });
      await Credential.create([{ userId: user._id, passwordHash, mustChangePassword: true }], {
        session,
      });
      await audit.record(
        {
          event: AUDIT_EVENTS.USER_CREATED,
          organizationId: patient.organizationId,
          target: { type: 'User', id: user._id },
          metadata: { userType: 'patient', linkedPatientId: String(patient._id) },
        },
        { strict: true, session },
      );
    } catch (err) {
      throw duplicateError(err);
    }
    return { user: toUserDto(user, { mustChangePassword: true }), temporaryPassword };
  }

  // ------------------------------------------------------------------ for the sessions module

  /** Authorize an administrative session action against a user; returns the user. */
  async function authorizeForSessions(access, id, permission) {
    const user = await loadUser(id);
    if (permission === 'session.read') assertVisible(access, user);
    else await assertManageable(access, user, permission, { allowSelf: true });
    return user;
  }

  return {
    list,
    get,
    create,
    update,
    deactivate,
    activate,
    lock: (a, id, reason) => setLock(a, id, true, reason),
    unlock: (a, id, reason) => setLock(a, id, false, reason),
    resetPassword,
    addAssignment,
    changeAssignmentScope,
    removeAssignment,
    createPatientAccount,
    authorizeForSessions,
    visibilityFilter,
    revokeAll,
  };
}
