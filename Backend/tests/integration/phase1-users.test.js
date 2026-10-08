import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, createUser, TEST_PASSWORD } from '../helpers/harness.js';
import { buildWorld, API, idOf, auditRows, systemRoleId } from '../helpers/world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { User } from '../../src/modules/users/user.model.js';

let app;
let w;
let c;
let role; // system role ids by key
let seq = 0;

before(async () => {
  app = await startTestApp();
  w = await buildWorld(app);
  c = w.clients;
  role = {};
  for (const k of [
    'doctor',
    'nurse',
    'hospital_admin',
    'facility_admin',
    'super_admin',
    'receptionist',
  ]) {
    role[k] = await systemRoleId(k);
  }
});
after(() => app.stop());

const orgA = () => idOf(w.A.org);
const mainA = () => idOf(w.A.facility);
const northA = () => idOf(w.A.facility2);
const cardA = () => idOf(w.A.cardiology);
const genA = () => idOf(w.A.dept);

const email = (p = 'u') => `${p}${++seq}@a.example`;
const facilityScope = (f, org = orgA()) => ({ organizationId: org, facilityIds: [f] });
const deptScope = (f, d, org = orgA()) => ({
  organizationId: org,
  facilityIds: [f],
  departmentIds: [d],
});
const detailCodes = (res) => (res.body?.error?.details ?? []).map((d) => d.code);

/** Create a user as `by` (default: org A admin); returns the response. */
function createAs(by, body) {
  return by.post(`${API}/users`, {
    email: email(),
    name: { first: 'New', last: 'Person' },
    ...body,
  });
}

async function makeUser(by = c.adminA, body = {}) {
  const res = await createAs(by, {
    roleAssignments: [{ roleId: role.doctor, scope: facilityScope(mainA()) }],
    ...body,
  });
  assert.equal(res.status, 201, res.text);
  return res.body.data;
}

describe('creating users', () => {
  test('creates a staff user with a one-time temporary password and audit trail (no secrets in audit)', async () => {
    const res = await createAs(c.adminA, {
      email: 'new.doctor@a.example',
      phone: '+91 98765 43210',
      staffProfile: {
        employeeId: 'E-100',
        designation: 'Consultant',
        facilityId: mainA(),
        departmentId: cardA(),
        joinedOn: '2024-04-01',
        licenses: [{ kind: 'Medical Council', number: 'MC-1', authority: 'MMC' }],
      },
      roleAssignments: [{ roleId: role.doctor, scope: deptScope(mainA(), cardA()) }],
    });
    assert.equal(res.status, 201, res.text);
    const { user, temporaryPassword } = res.body.data;
    assert.ok(temporaryPassword.length >= 16);
    assert.equal(user.organizationId, orgA());
    assert.equal(user.mustChangePassword, true);
    assert.equal(user.staffProfile.employeeId, 'E-100');
    assert.equal(JSON.stringify(res.body).includes('passwordHash'), false);
    assert.equal((await auditRows('USER_CREATED', user.id)).length, 1);
    assert.equal((await auditRows('USER_ROLE_ASSIGNED', user.id)).length, 1);

    // The temporary password never reaches the audit log, and the stored hash is not it.
    const everything = JSON.stringify(await AuditLog.find({}).lean());
    assert.equal(everything.includes(temporaryPassword), false);
    assert.equal(everything.toLowerCase().includes('passwordhash'), false);

    // First login is restricted until the password is changed.
    const nu = app.client();
    const login = await nu.login('new.doctor@a.example', temporaryPassword);
    assert.equal(login.status, 200);
    assert.equal(login.body.data.mustChangePassword, true);
    const blocked = await nu.get(`${API}/facilities`);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    const change = await nu.post(`${API}/auth/change-password`, {
      currentPassword: temporaryPassword,
      newPassword: 'Another-Strong-Pass-77',
    });
    assert.equal(change.status, 204, change.text);
  });

  test('validation: unknown fields, patient type, bad email, missing name, staff profile on external user', async () => {
    const base = { email: email(), name: { first: 'A' }, roleAssignments: [] };
    assert.equal((await c.adminA.post(`${API}/users`, { ...base, status: 'active' })).status, 422);
    assert.equal(
      (await c.adminA.post(`${API}/users`, { ...base, userType: 'patient' })).status,
      422,
    );
    assert.equal((await c.adminA.post(`${API}/users`, { ...base, email: 'nope' })).status, 422);
    assert.equal(
      (await c.adminA.post(`${API}/users`, { email: email(), roleAssignments: [] })).status,
      422,
    );
    const ext = await c.adminA.post(`${API}/users`, {
      ...base,
      userType: 'external',
      staffProfile: { designation: 'Vendor' },
      roleAssignments: [{ roleId: role.nurse, scope: facilityScope(mainA()) }],
    });
    assert.equal(ext.status, 422);
    const withHash = await c.adminA.post(`${API}/users`, { ...base, passwordHash: 'x' });
    assert.equal(withHash.status, 422);
  });

  test('email and employee id are unique', async () => {
    const first = await createAs(c.adminA, {
      email: 'dup@a.example',
      staffProfile: { employeeId: 'E-DUP', facilityId: mainA() },
    });
    assert.equal(first.status, 201, first.text);
    const sameEmail = await createAs(c.adminA, {
      email: 'DUP@a.example',
      staffProfile: { facilityId: mainA() },
    });
    assert.equal(sameEmail.status, 409);
    assert.deepEqual(detailCodes(sameEmail), ['duplicate']);
    const sameEmp = await createAs(c.adminA, {
      staffProfile: { employeeId: 'E-DUP', facilityId: mainA() },
    });
    assert.equal(sameEmp.status, 409);
    assert.equal(sameEmp.body.error.details[0].path, 'staffProfile.employeeId');
  });

  test('a user can be created with no roles, but the placement must be inside the creator’s authority', async () => {
    const bare = await createAs(c.adminA, { organizationId: orgA() });
    assert.equal(bare.status, 201, bare.text);
    // A facility administrator must say where the person works.
    const unplaced = await createAs(c.facA1, {});
    assert.equal(unplaced.status, 422);
    assert.deepEqual(detailCodes(unplaced), ['scope_required']);
    const placed = await createAs(c.facA1, { staffProfile: { facilityId: mainA() } });
    assert.equal(placed.status, 201, placed.text);
    const elsewhere = await createAs(c.facA1, { staffProfile: { facilityId: northA() } });
    assert.equal(elsewhere.status, 403);
  });

  test('organization isolation: cannot create users in, or assign scopes of, another organization', async () => {
    const explicit = await createAs(c.adminA, { organizationId: idOf(w.B.org) });
    assert.equal(explicit.status, 404);
    const viaScope = await createAs(c.adminA, {
      roleAssignments: [
        { roleId: role.doctor, scope: facilityScope(idOf(w.B.facility), idOf(w.B.org)) },
      ],
    });
    assert.ok([403, 404].includes(viaScope.status), `${viaScope.status}`);
    // Mixed: own home organization but a role scope in organization B.
    const mixed = await createAs(c.adminA, {
      organizationId: orgA(),
      roleAssignments: [
        { roleId: role.doctor, scope: facilityScope(idOf(w.B.facility), idOf(w.B.org)) },
      ],
    });
    assert.ok([403, 422].includes(mixed.status), `${mixed.status}`);
    // A facility from organization B named under organization A's scope is "invalid", not accepted.
    const smuggled = await createAs(c.adminA, {
      roleAssignments: [{ roleId: role.doctor, scope: facilityScope(idOf(w.B.facility)) }],
    });
    assert.equal(smuggled.status, 422);
    assert.equal(
      await User.countDocuments({ organizationId: idOf(w.B.org), createdBy: w.users.adminA._id }),
      0,
    );
  });

  test('a user without user.create is refused at the gate (403)', async () => {
    for (const k of ['reception', 'doctorA', 'nobody']) {
      assert.equal(
        (await createAs(c[k], { staffProfile: { facilityId: mainA() } })).status,
        403,
        k,
      );
    }
  });

  test('staff profile placement must exist, be active and belong to the organization/facility', async () => {
    const wrongOrg = await createAs(c.adminA, { staffProfile: { facilityId: idOf(w.B.facility) } });
    assert.equal(wrongOrg.status, 422);
    const deptWithoutFacility = await createAs(c.adminA, {
      staffProfile: { departmentId: cardA() },
    });
    assert.equal(deptWithoutFacility.status, 422);
    const deptOfOtherFacility = await createAs(c.adminA, {
      staffProfile: { facilityId: northA(), departmentId: cardA() },
    });
    assert.equal(deptOfOtherFacility.status, 422);
  });
});

describe('role assignment, scope and privilege escalation', () => {
  test('canonical scopes only: department scope needs exactly one facility owning the departments', async () => {
    const target = await makeUser();
    const url = `${API}/users/${target.user.id}/role-assignments`;
    const noFacility = await c.adminA.post(url, {
      roleId: role.nurse,
      scope: { organizationId: orgA(), departmentIds: [cardA()] },
    });
    assert.equal(noFacility.status, 422);
    const twoFacilities = await c.adminA.post(url, {
      roleId: role.nurse,
      scope: { organizationId: orgA(), facilityIds: [mainA(), northA()], departmentIds: [cardA()] },
    });
    assert.equal(twoFacilities.status, 422);
    const wrongOwner = await c.adminA.post(url, {
      roleId: role.nurse,
      scope: deptScope(northA(), cardA()),
    });
    assert.equal(wrongOwner.status, 422);
    const platformWithFacility = await c.platform.post(url, {
      roleId: role.nurse,
      scope: { organizationId: null, facilityIds: [mainA()] },
    });
    assert.equal(platformWithFacility.status, 422);
    const omittedOrg = await c.adminA.post(url, {
      roleId: role.nurse,
      scope: { facilityIds: [mainA()] },
    });
    assert.equal(omittedOrg.status, 422, 'omitting organizationId must never mean platform-wide');
    const good = await c.adminA.post(url, {
      roleId: role.nurse,
      scope: deptScope(mainA(), cardA()),
    });
    assert.equal(good.status, 201, good.text);
  });

  test('assign → duplicate conflict → change scope → remove, each audited', async () => {
    const target = await makeUser();
    const url = `${API}/users/${target.user.id}/role-assignments`;
    const add = await c.adminA.post(url, { roleId: role.nurse, scope: facilityScope(mainA()) });
    assert.equal(add.status, 201);
    const aid = add.body.data.assignmentId;
    const dup = await c.adminA.post(url, { roleId: role.nurse, scope: facilityScope(mainA()) });
    assert.equal(dup.status, 409);

    const move = await c.adminA.patch(`${url}/${aid}`, { scope: deptScope(mainA(), genA()) });
    assert.equal(move.status, 200, move.text);
    const rows = await auditRows('USER_SCOPE_CHANGED', target.user.id);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].changes.after.scope.departmentIds, [genA()]);

    const del = await c.adminA.delete(`${url}/${aid}`);
    assert.equal(del.status, 200);
    assert.equal((await auditRows('USER_ROLE_REMOVED', target.user.id)).length, 1);
    assert.equal((await c.adminA.delete(`${url}/${aid}`)).status, 404);
    const detail = await c.adminA.get(`${API}/users/${target.user.id}`);
    assert.equal(detail.body.data.roleAssignments.length, 1); // the doctor role from creation remains
  });

  test('a facility administrator cannot grant organization-wide scope or another facility', async () => {
    const target = await makeUser(c.facA1);
    const url = `${API}/users/${target.user.id}/role-assignments`;
    const orgWide = await c.facA1.post(url, {
      roleId: role.nurse,
      scope: { organizationId: orgA() },
    });
    assert.equal(orgWide.status, 403);
    const north = await c.facA1.post(url, { roleId: role.nurse, scope: facilityScope(northA()) });
    assert.equal(north.status, 403);
    const platform = await c.facA1.post(url, {
      roleId: role.nurse,
      scope: { organizationId: null },
    });
    assert.equal(platform.status, 403);
    const own = await c.facA1.post(url, { roleId: role.nurse, scope: deptScope(mainA(), cardA()) });
    assert.equal(own.status, 201, own.text);
    const denied = await auditRows('ACCESS_DENIED');
    assert.ok(denied.some((r) => r.metadata?.reason === 'scope_outside_caller'));
  });

  test('privilege escalation: administrative roles cannot be handed out by someone who lacks their powers', async () => {
    const target = await makeUser(c.facA1);
    const url = `${API}/users/${target.user.id}/role-assignments`;
    for (const key of ['hospital_admin', 'super_admin']) {
      const res = await c.facA1.post(url, { roleId: role[key], scope: facilityScope(mainA()) });
      assert.ok([403, 422].includes(res.status), `${key} → ${res.status}`);
    }
    const escalation = await c.facA1.post(url, {
      roleId: role.hospital_admin,
      scope: facilityScope(mainA()),
    });
    assert.equal(escalation.status, 403);
    assert.ok(
      (await auditRows('ACCESS_DENIED')).some(
        (r) =>
          r.metadata?.reason === 'privilege_escalation' && r.metadata.roleKey === 'hospital_admin',
      ),
    );
    // The same powers they DO hold may be delegated.
    const ok = await c.facA1.post(url, {
      roleId: role.facility_admin,
      scope: facilityScope(mainA()),
    });
    assert.equal(ok.status, 201, ok.text);
    // …but a super admin role cannot be handed out by an organization administrator either.
    const hospitalAdminGrantingPlatform = await c.adminA.post(url, {
      roleId: role.super_admin,
      scope: { organizationId: null },
    });
    assert.equal(hospitalAdminGrantingPlatform.status, 403);
    assert.equal(
      (await User.findById(target.user.id).lean()).roleAssignments.some(
        (a) => String(a.roleId) === role.super_admin,
      ),
      false,
    );
  });

  test('nobody can change their own roles, scope, status or lock — even administrators', async () => {
    const meA = idOf(w.users.adminA);
    const add = await c.adminA.post(`${API}/users/${meA}/role-assignments`, {
      roleId: role.doctor,
      scope: { organizationId: orgA() },
    });
    assert.equal(add.status, 403);
    assert.equal((await c.adminA.post(`${API}/users/${meA}/deactivate`, {})).status, 403);
    assert.equal((await c.adminA.post(`${API}/users/${meA}/lock`, {})).status, 403);
    assert.equal(
      (await c.adminA.patch(`${API}/users/${meA}`, { name: { first: 'Me' } })).status,
      403,
    );
    const own = await c.adminA.get(`${API}/users/${meA}`);
    assert.equal(own.body.data.capabilities.isSelf, true);
    assert.equal(own.body.data.capabilities.canAssignRoles, false);
    assert.ok(
      (await auditRows('ACCESS_DENIED')).some((r) => r.metadata?.reason === 'self_modification'),
    );
    // A user without admin powers cannot reach the endpoint at all.
    const rec = idOf(w.users.reception);
    assert.equal(
      (
        await c.reception.post(`${API}/users/${rec}/role-assignments`, {
          roleId: role.hospital_admin,
          scope: { organizationId: orgA() },
        })
      ).status,
      403,
    );
    assert.equal((await User.findById(rec).lean()).roleAssignments.length, 1);
  });

  test('a user whose footprint exceeds the administrator’s authority cannot be managed', async () => {
    const multi = await makeUser(c.adminA, {
      roleAssignments: [
        { roleId: role.doctor, scope: facilityScope(mainA()) },
        { roleId: role.nurse, scope: facilityScope(northA()) },
      ],
    });
    // Visible to facA1 (works in MAIN) but not manageable: they also work in NORTH.
    const seen = await c.facA1.get(`${API}/users/${multi.user.id}`);
    assert.equal(seen.status, 200);
    assert.equal(seen.body.data.capabilities.canUpdate, false);
    assert.equal(
      (await c.facA1.patch(`${API}/users/${multi.user.id}`, { phone: '12345' })).status,
      403,
    );
    assert.equal((await c.facA1.post(`${API}/users/${multi.user.id}/deactivate`, {})).status, 403);
    assert.equal((await c.facA1.post(`${API}/users/${multi.user.id}/reset-password`)).status, 403);
    assert.equal(
      (
        await c.facA1.post(`${API}/users/${multi.user.id}/role-assignments`, {
          roleId: role.nurse,
          scope: facilityScope(mainA()),
        })
      ).status,
      403,
    );
    assert.equal(
      (await c.adminA.patch(`${API}/users/${multi.user.id}`, { phone: '12345' })).status,
      200,
    );
  });

  test('inactive roles and roles of another organization cannot be assigned', async () => {
    const target = await makeUser();
    const custom = await c.adminA.post(`${API}/roles`, {
      name: 'Ward Clerk',
      permissions: ['patient.read'],
    });
    assert.equal(custom.status, 201, custom.text);
    const url = `${API}/users/${target.user.id}/role-assignments`;
    await c.adminA.post(`${API}/roles/${custom.body.data.id}/deactivate`, {});
    const inactive = await c.adminA.post(url, {
      roleId: custom.body.data.id,
      scope: facilityScope(mainA()),
    });
    assert.equal(inactive.status, 422);
    const otherOrgRole = await c.adminB.post(`${API}/roles`, {
      name: 'Org B Role',
      permissions: ['patient.read'],
    });
    const foreign = await c.adminA.post(url, {
      roleId: otherOrgRole.body.data.id,
      scope: facilityScope(mainA()),
    });
    assert.equal(foreign.status, 422, 'another tenant’s role looks like an unknown role');
  });

  test('department-restricted custom role is enforced on department data (department isolation)', async () => {
    const role2 = await c.adminA.post(`${API}/roles`, {
      name: 'Dept Reader',
      permissions: ['department.read'],
      defaultScope: 'department',
    });
    assert.equal(role2.status, 201, role2.text);
    const made = await makeUser(c.adminA, {
      roleAssignments: [{ roleId: role2.body.data.id, scope: deptScope(mainA(), cardA()) }],
    });
    const user = app.client();
    const login = await user.login(made.user.email, made.temporaryPassword);
    assert.equal(login.status, 200);
    await user.post(`${API}/auth/change-password`, {
      currentPassword: made.temporaryPassword,
      newPassword: 'Dept-Reader-Pass-12',
    });
    const list = await user.get(`${API}/departments`);
    assert.equal(list.status, 200, list.text);
    assert.deepEqual(
      list.body.data.map((d) => d.id),
      [cardA()],
    );
    assert.equal((await user.get(`${API}/departments/${cardA()}`)).status, 200);
    assert.equal(
      (await user.get(`${API}/departments/${genA()}`)).status,
      404,
      'same facility, other department',
    );
    assert.equal(
      (await user.get(`${API}/departments/${idOf(w.B.dept)}`)).status,
      404,
      'other organization',
    );
    assert.equal((await user.get(`${API}/facilities`)).status, 403, 'no facility.read');
    assert.equal(
      (await user.patch(`${API}/departments/${cardA()}`, { name: 'Hacked' })).status,
      403,
    );
  });
});

describe('visibility, isolation, lists', () => {
  test('organization isolation across the user endpoints', async () => {
    const bUser = idOf(w.users.userB);
    assert.equal((await c.adminA.get(`${API}/users/${bUser}`)).status, 404);
    assert.equal((await c.adminA.patch(`${API}/users/${bUser}`, { phone: '99999' })).status, 404);
    assert.equal((await c.adminA.post(`${API}/users/${bUser}/deactivate`, {})).status, 404);
    assert.equal((await c.adminA.post(`${API}/users/${bUser}/reset-password`)).status, 404);
    assert.equal((await c.adminA.get(`${API}/users/${bUser}/sessions`)).status, 404);
    assert.equal((await c.adminA.post(`${API}/users/${bUser}/sessions/revoke`)).status, 404);
    const list = await c.adminA.get(`${API}/users?limit=100`);
    assert.ok(list.body.data.length > 3);
    assert.ok(list.body.data.every((u) => u.organizationId === orgA()));
    const explicit = await c.adminA.get(`${API}/users?organizationId=${idOf(w.B.org)}`);
    assert.equal(
      explicit.body.data.length,
      0,
      'filtering by another tenant never widens visibility',
    );
    const platformUser = idOf(w.users.platform);
    assert.equal(
      (await c.adminA.get(`${API}/users/${platformUser}`)).status,
      404,
      'platform operators are invisible to tenants',
    );
    assert.equal((await c.platform.get(`${API}/users/${bUser}`)).status, 200);
  });

  test('facility isolation: a facility administrator sees only people who work in their facility', async () => {
    const north = await makeUser(c.adminA, {
      roleAssignments: [{ roleId: role.nurse, scope: facilityScope(northA()) }],
    });
    const list = await c.facA1.get(`${API}/users?limit=100`);
    assert.equal(list.status, 200);
    const ids = list.body.data.map((u) => u.id);
    assert.equal(ids.includes(north.user.id), false);
    assert.equal(ids.includes(idOf(w.users.facA2)), false);
    assert.equal(ids.includes(idOf(w.users.facA1)), true);
    assert.equal((await c.facA1.get(`${API}/users/${north.user.id}`)).status, 404);
    // Filtering by a facility the caller cannot see yields nothing instead of leaking.
    const byNorth = await c.facA1.get(`${API}/users?facilityId=${northA()}&limit=100`);
    assert.equal(
      byNorth.body.data.some((u) => u.id === north.user.id),
      false,
    );
    // Org admin sees both.
    assert.equal((await c.adminA.get(`${API}/users/${north.user.id}`)).status, 200);
  });

  test('search, filters, sorting and server-side pagination', async () => {
    const tag = `Zeta${Date.now() % 100000}`;
    for (let i = 0; i < 5; i++) {
      await makeUser(c.adminA, {
        email: `zeta${i}.${tag}@a.example`.toLowerCase(),
        name: { first: tag, last: `Number${i}` },
        roleAssignments: [{ roleId: role.nurse, scope: deptScope(mainA(), cardA()) }],
      });
    }
    const p1 = await c.adminA.get(`${API}/users?q=${tag}&limit=2&page=1&sort=email`);
    assert.equal(p1.status, 200);
    assert.equal(p1.body.data.length, 2);
    assert.equal(p1.body.meta.pagination.total, 5);
    assert.equal(p1.body.meta.pagination.totalPages, 3);
    const p3 = await c.adminA.get(`${API}/users?q=${tag}&limit=2&page=3&sort=email`);
    assert.equal(p3.body.data.length, 1);
    const byRole = await c.adminA.get(`${API}/users?q=${tag}&roleId=${role.nurse}`);
    assert.equal(byRole.body.data.length, 5);
    assert.equal(byRole.body.data[0].roles[0].key, 'nurse');
    const byDept = await c.adminA.get(`${API}/users?q=${tag}&departmentId=${genA()}`);
    assert.equal(byDept.body.data.length, 0);
    const byEmail = await c.adminA.get(`${API}/users?q=zeta3.${tag.toLowerCase()}`);
    assert.equal(byEmail.body.data.length, 1);
    assert.equal((await c.adminA.get(`${API}/users?limit=500`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/users?sort=passwordHash`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/users?status=deleted`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/users?roleId=nope`)).status, 422);
    // Lists never expose credentials.
    assert.equal(/passwordHash|refreshTokenHash|mustChange/.test(JSON.stringify(p1.body)), false);
  });

  test('user.read is required; reception and doctors cannot list users', async () => {
    for (const k of ['reception', 'doctorA', 'nobody']) {
      assert.equal((await c[k].get(`${API}/users`)).status, 403, k);
    }
  });

  test('detail exposes hydrated assignments and capabilities for the UI', async () => {
    const res = await c.adminA.get(`${API}/users/${idOf(w.users.doctorA)}`);
    assert.equal(res.status, 200);
    const a = res.body.data.roleAssignments[0];
    assert.equal(a.role.key, 'doctor');
    assert.equal(a.scope.facilities[0].id, mainA());
    assert.equal(a.scope.departments[0].id, cardA());
    assert.equal(a.scope.platformWide, false);
    assert.equal(res.body.data.capabilities.canUpdate, true);
  });
});

describe('profile updates', () => {
  test('updates name, phone and staff profile with a before/after audit; mass assignment is rejected', async () => {
    const made = await makeUser(c.adminA, {
      staffProfile: { employeeId: 'E-UPD', facilityId: mainA() },
    });
    const url = `${API}/users/${made.user.id}`;
    const res = await c.adminA.patch(url, {
      name: { first: 'Renamed' },
      phone: '+91 11111 22222',
      staffProfile: { designation: 'Senior Consultant', departmentId: cardA() },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.name.first, 'Renamed');
    assert.equal(
      res.body.data.staffProfile.employeeId,
      'E-UPD',
      'untouched staff fields are preserved',
    );
    assert.equal(res.body.data.staffProfile.designation, 'Senior Consultant');
    assert.equal((await auditRows('USER_UPDATED', made.user.id)).length, 1);
    for (const body of [
      { status: 'active' },
      { email: 'x@a.example' },
      { roleAssignments: [] },
      { organizationId: idOf(w.B.org) },
      { userType: 'staff' },
      {},
    ]) {
      assert.equal((await c.adminA.patch(url, body)).status, 422, JSON.stringify(body));
    }
    // Moving the placement to a facility outside the editor's authority is refused.
    const north = await c.facA1.patch(url, {
      staffProfile: { facilityId: northA(), departmentId: null },
    });
    assert.equal(north.status, 403);
  });

  test('external users cannot get a staff profile', async () => {
    const ext = await createAs(c.adminA, {
      userType: 'external',
      roleAssignments: [{ roleId: role.receptionist, scope: facilityScope(mainA()) }],
    });
    assert.equal(ext.status, 201, ext.text);
    const res = await c.adminA.patch(`${API}/users/${ext.body.data.user.id}`, {
      staffProfile: { designation: 'X1' },
    });
    assert.equal(res.status, 422);
  });
});

describe('account lifecycle', () => {
  async function loggedInUser() {
    const made = await makeUser();
    const client = app.client();
    await client.login(made.user.email, made.temporaryPassword);
    await client.post(`${API}/auth/change-password`, {
      currentPassword: made.temporaryPassword,
      newPassword: TEST_PASSWORD,
    });
    return { made, client, id: made.user.id };
  }

  test('deactivate signs the user out everywhere and blocks login; activate restores', async () => {
    const { made, client, id } = await loggedInUser();
    assert.equal((await client.get(`${API}/auth/me`)).status, 200);
    const off = await c.adminA.post(`${API}/users/${id}/deactivate`, {
      reason: 'left the hospital',
    });
    assert.equal(off.status, 200, off.text);
    assert.equal(off.body.data.status, 'inactive');
    assert.equal((await client.get(`${API}/auth/me`)).status, 401);
    const login = await app.client().login(made.user.email, TEST_PASSWORD);
    assert.equal(login.status, 403);
    assert.equal(login.body.error.code, 'ACCOUNT_INACTIVE');
    assert.equal((await c.adminA.post(`${API}/users/${id}/deactivate`, {})).status, 409);
    const on = await c.adminA.post(`${API}/users/${id}/activate`, {});
    assert.equal(on.body.data.status, 'active');
    assert.equal((await app.client().login(made.user.email, TEST_PASSWORD)).status, 200);
    const rows = await auditRows('USER_DEACTIVATED', id);
    assert.equal(rows[0].reason, 'left the hospital');
    assert.equal((await auditRows('USER_ACTIVATED', id)).length, 1);
  });

  test('administrative lock blocks login and survives the automatic lockout window; unlock restores', async () => {
    const { made, client, id } = await loggedInUser();
    const locked = await c.adminA.post(`${API}/users/${id}/lock`, { reason: 'investigation' });
    assert.equal(locked.status, 200);
    assert.equal(locked.body.data.locked, true);
    assert.equal(locked.body.data.lockedByAdministrator, true);
    assert.equal((await client.get(`${API}/auth/me`)).status, 401);
    const login = await app.client().login(made.user.email, TEST_PASSWORD);
    assert.equal(login.status, 403);
    assert.equal(login.body.error.code, 'ACCOUNT_LOCKED');
    assert.equal((await c.adminA.post(`${API}/users/${id}/lock`, {})).status, 409);
    const detail = await c.adminA.get(`${API}/users/${id}`);
    assert.equal(detail.body.data.lockedByAdministrator, true);
    assert.equal((await c.adminA.post(`${API}/users/${id}/unlock`, {})).status, 200);
    assert.equal((await app.client().login(made.user.email, TEST_PASSWORD)).status, 200);
    assert.equal((await c.adminA.post(`${API}/users/${id}/unlock`, {})).status, 409);
    assert.equal((await auditRows('USER_LOCKED', id)).length, 1);
    assert.equal((await auditRows('USER_UNLOCKED', id)).length, 1);
  });

  test('reset password returns a one-time temporary password, revokes sessions, forces a change', async () => {
    const { made, client, id } = await loggedInUser();
    const res = await c.adminA.post(`${API}/users/${id}/reset-password`);
    assert.equal(res.status, 200);
    const temp = res.body.data.temporaryPassword;
    assert.ok(temp.length >= 16);
    assert.equal((await client.get(`${API}/auth/me`)).status, 401);
    assert.equal((await app.client().login(made.user.email, TEST_PASSWORD)).status, 401);
    const login = await app.client().login(made.user.email, temp);
    assert.equal(login.body.data.mustChangePassword, true);
    const rows = await auditRows('USER_PASSWORD_RESET', id);
    assert.equal(rows.length, 1);
    assert.equal(JSON.stringify(rows[0]).includes(temp), false);
  });

  test('status actions need user.deactivate, which receptionists and doctors lack', async () => {
    const { id } = await loggedInUser();
    for (const k of ['reception', 'doctorA']) {
      assert.equal((await c[k].post(`${API}/users/${id}/deactivate`, {})).status, 403, k);
      assert.equal((await c[k].post(`${API}/users/${id}/lock`, {})).status, 403, k);
      assert.equal((await c[k].post(`${API}/users/${id}/reset-password`)).status, 403, k);
    }
  });

  test('the last active platform administrator can never be removed, locked or demoted', async () => {
    // An actor with platform-wide user powers who is NOT a super admin (so the self rule cannot mask the guard).
    await createUser(app.hasher, {
      email: 'ops@w.example',
      roleKey: 'hospital_admin',
      scope: { organizationId: null },
      organizationId: null,
    });
    const opsClient = app.client();
    assert.equal((await opsClient.login('ops@w.example')).status, 200);
    const root = idOf(w.users.platform);

    const deactivate = await opsClient.post(`${API}/users/${root}/deactivate`, {});
    assert.equal(deactivate.status, 409, deactivate.text);
    assert.deepEqual(detailCodes(deactivate), ['last_platform_admin']);
    assert.equal((await opsClient.post(`${API}/users/${root}/lock`, {})).status, 409);
    const detail = await opsClient.get(`${API}/users/${root}`);
    const assignment = detail.body.data.roleAssignments.find((a) => a.role.key === 'super_admin');
    const remove = await opsClient.delete(`${API}/users/${root}/role-assignments/${assignment.id}`);
    assert.equal(remove.status, 409);

    // With a second platform admin the first may be deactivated.
    await createUser(app.hasher, {
      email: 'root2@w.example',
      roleKey: 'super_admin',
      scope: { organizationId: null },
      organizationId: null,
    });
    const now = await opsClient.post(`${API}/users/${root}/deactivate`, {});
    assert.equal(now.status, 200, now.text);
    await opsClient.post(`${API}/users/${root}/activate`, {});
  });
});

describe('sessions administration', () => {
  test('list, filter, revoke one, revoke all — scoped to visible users and audited', async () => {
    const made = await makeUser();
    const a = app.client();
    const b = app.client();
    await a.login(made.user.email, made.temporaryPassword);
    await b.login(made.user.email, made.temporaryPassword);

    const mine = await c.adminA.get(`${API}/users/${made.user.id}/sessions`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.length, 2);
    assert.equal(JSON.stringify(mine.body).includes('refreshTokenHash'), false);

    const list = await c.adminA.get(`${API}/sessions?userId=${made.user.id}`);
    assert.equal(list.body.data.length, 2);
    assert.equal(list.body.data[0].user.email, made.user.email);
    assert.equal(list.body.data[0].status, 'active');

    const one = await c.adminA.delete(`${API}/sessions/${list.body.data[0].id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.data.revoked, 1);
    assert.equal(
      (await c.adminA.get(`${API}/sessions?userId=${made.user.id}`)).body.data.length,
      1,
    );
    const revoked = await c.adminA.get(`${API}/sessions?userId=${made.user.id}&status=revoked`);
    assert.equal(revoked.body.data.length, 1);

    const all = await c.adminA.post(`${API}/users/${made.user.id}/sessions/revoke`);
    assert.equal(all.body.data.revoked, 1);
    assert.equal((await a.get(`${API}/auth/me`)).status, 401);
    assert.equal((await b.get(`${API}/auth/me`)).status, 401);
    assert.equal((await auditRows('SESSION_REVOKED', made.user.id)).length >= 1, true);
  });

  test('sessions of other organizations or facilities are invisible and cannot be revoked', async () => {
    const bClient = app.client();
    await createUser(app.hasher, {
      email: 'live@b.example',
      roleKey: 'doctor',
      scope: { organizationId: idOf(w.B.org), facilityIds: [idOf(w.B.facility)] },
      organizationId: idOf(w.B.org),
    });
    await bClient.login('live@b.example');
    const adminBView = await c.adminB.get(`${API}/sessions?limit=100`);
    const target = adminBView.body.data.find((s) => s.user.email === 'live@b.example');
    assert.ok(target);
    assert.equal(
      (await c.adminA.get(`${API}/sessions?limit=100`)).body.data.some((s) => s.id === target.id),
      false,
    );
    assert.equal((await c.adminA.delete(`${API}/sessions/${target.id}`)).status, 404);
    assert.equal((await bClient.get(`${API}/auth/me`)).status, 200, 'still signed in');
    // Facility administrators only see sessions of people in their facility.
    const facView = await c.facA1.get(`${API}/sessions?limit=100`);
    assert.equal(facView.status, 200);
    assert.ok(facView.body.data.every((s) => s.user));
    // Receptionists have no session permissions.
    assert.equal((await c.reception.get(`${API}/sessions`)).status, 403);
  });

  test('every response stays bounded and validated', async () => {
    assert.equal((await c.adminA.get(`${API}/sessions?limit=1000`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/sessions?userId=abc`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/sessions?status=all`)).status, 422);
  });
});

test('user detail names the staff placement (facility and department) instead of only ids', async () => {
  const made = await makeUser(c.adminA, {
    staffProfile: { employeeId: 'E-NAMES', facilityId: mainA(), departmentId: cardA() },
  });
  const res = await c.adminA.get(`${API}/users/${made.user.id}`);
  assert.equal(res.body.data.staffProfile.facility.id, mainA());
  assert.equal(res.body.data.staffProfile.department.name, 'Cardiology');
});
