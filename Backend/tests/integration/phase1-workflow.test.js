import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, TEST_PASSWORD } from '../helpers/harness.js';
import { buildWorld, API, idOf, auditRows } from '../helpers/world.js';
import { seedFoundation } from '../../src/modules/seed/seed.service.js';
import {
  Organization,
  Facility,
  Department,
} from '../../src/modules/organizations/organization.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';

let app;
let w;

before(async () => {
  app = await startTestApp();
  w = await buildWorld(app);
});
after(() => app.stop());

describe('Phase 1 workflow: administrator configures a hospital, a restricted user works inside it', () => {
  test('admin → facility → department → user → role → facility scope → department scope → user signs in → allowed / denied → audit', async () => {
    const admin = w.clients.adminA;
    const orgId = idOf(w.A.org);

    // 1. Organization is visible to its administrator.
    const org = await admin.get(`${API}/organizations/${orgId}`);
    assert.equal(org.status, 200);

    // 2. Facility and department.
    const facility = (
      await admin.post(`${API}/facilities`, {
        name: 'Dindori Road Clinic',
        code: 'DIN',
        type: 'clinic',
      })
    ).body.data;
    const pediatrics = (
      await admin.post(`${API}/departments`, {
        facilityId: facility.id,
        name: 'Pediatrics',
        code: 'PED',
      })
    ).body.data;
    const surgery = (
      await admin.post(`${API}/departments`, {
        facilityId: facility.id,
        name: 'Surgery',
        code: 'SUR',
      })
    ).body.data;
    assert.equal(pediatrics.organizationId, orgId);

    // 3. A custom role composed from catalog permissions.
    const role = (
      await admin.post(`${API}/roles`, {
        name: 'Clinic Coordinator',
        permissions: ['department.read', 'facility.read', 'patient.read'],
        defaultScope: 'department',
      })
    ).body.data;

    // 4. User with no role yet → assign the role at FACILITY scope.
    const created = await admin.post(`${API}/users`, {
      email: 'coordinator@a.example',
      name: { first: 'Chitra', last: 'Kulkarni' },
      staffProfile: { employeeId: 'E-900', designation: 'Coordinator', facilityId: facility.id },
    });
    assert.equal(created.status, 201, created.text);
    const { user, temporaryPassword } = created.body.data;
    const assign = await admin.post(`${API}/users/${user.id}/role-assignments`, {
      roleId: role.id,
      scope: { organizationId: orgId, facilityIds: [facility.id] },
    });
    assert.equal(assign.status, 201, assign.text);

    // 5. Narrow the same assignment to ONE DEPARTMENT.
    const narrowed = await admin.patch(
      `${API}/users/${user.id}/role-assignments/${assign.body.data.assignmentId}`,
      {
        scope: {
          organizationId: orgId,
          facilityIds: [facility.id],
          departmentIds: [pediatrics.id],
        },
      },
    );
    assert.equal(narrowed.status, 200, narrowed.text);

    // 6. The user signs in (and chooses a real password).
    const me = app.client();
    assert.equal((await me.login('coordinator@a.example', temporaryPassword)).status, 200);
    assert.equal(
      (
        await me.post(`${API}/auth/change-password`, {
          currentPassword: temporaryPassword,
          newPassword: TEST_PASSWORD + 'x',
        })
      ).status,
      204,
    );

    // 7. Allowed resources → success.
    const depts = await me.get(`${API}/departments`);
    assert.equal(depts.status, 200);
    assert.deepEqual(
      depts.body.data.map((d) => d.id),
      [pediatrics.id],
      'only the department in scope is returned',
    );
    assert.equal((await me.get(`${API}/departments/${pediatrics.id}`)).status, 200);
    // A department-restricted grant never covers a facility-level record (the facility is not "theirs").
    assert.equal((await me.get(`${API}/facilities/${facility.id}`)).status, 404);

    // 8. Unauthorized resources.
    assert.equal(
      (await me.get(`${API}/departments/${surgery.id}`)).status,
      404,
      'sibling department',
    );
    assert.equal(
      (await me.get(`${API}/departments/${idOf(w.B.dept)}`)).status,
      404,
      'another organization',
    );
    assert.equal(
      (await me.get(`${API}/facilities/${idOf(w.B.facility)}`)).status,
      404,
      'another organization',
    );
    assert.equal(
      (await me.get(`${API}/facilities/${idOf(w.A.facility)}`)).status,
      404,
      'sibling facility',
    );
    for (const attempt of [
      me.post(`${API}/facilities`, { name: 'Mine', code: 'MINE' }),
      me.patch(`${API}/departments/${pediatrics.id}`, { name: 'Renamed' }),
      me.post(`${API}/users`, { email: 'x@a.example', name: { first: 'X' } }),
      me.post(`${API}/users/${user.id}/role-assignments`, {
        roleId: role.id,
        scope: { organizationId: orgId },
      }),
      me.get(`${API}/users`),
      me.get(`${API}/audit/logs`),
      me.get(`${API}/sessions`),
    ]) {
      const res = await attempt;
      assert.equal(res.status, 403, res.text);
      assert.equal(res.body.error.code, 'FORBIDDEN');
    }

    // 9. Audit trail: every administrative step and the denials exist, attributed to the right actors.
    const adminId = idOf(w.users.adminA);
    for (const [event, target] of [
      ['FACILITY_CREATED', facility.id],
      ['DEPARTMENT_CREATED', pediatrics.id],
      ['ROLE_CREATED', role.id],
      ['USER_CREATED', user.id],
      ['USER_ROLE_ASSIGNED', user.id],
      ['USER_SCOPE_CHANGED', user.id],
    ]) {
      const rows = await auditRows(event, target);
      assert.ok(rows.length >= 1, event);
      assert.equal(String(rows[0].actor.userId), adminId, `${event} actor`);
    }
    const denials = await AuditLog.find({ event: 'ACCESS_DENIED', 'actor.userId': user.id }).lean();
    assert.ok(denials.length >= 4, `denials recorded for the restricted user (${denials.length})`);
    const dump = JSON.stringify(await AuditLog.find({}).lean());
    assert.equal(dump.includes(temporaryPassword), false);
  });

  test('the same user can no longer act after the administrator removes the role', async () => {
    const admin = w.clients.adminA;
    const user = (await User.findOne({ email: 'coordinator@a.example' })).toObject();
    const me = app.client();
    await me.login('coordinator@a.example', TEST_PASSWORD + 'x');
    assert.equal((await me.get(`${API}/departments`)).status, 200);
    await admin.delete(`${API}/users/${user._id}/role-assignments/${user.roleAssignments[0]._id}`);
    assert.equal(
      (await me.get(`${API}/departments`)).status,
      403,
      'revocation is immediate, no re-login needed',
    );
  });
});

describe('demo seed', () => {
  test('is idempotent and produces scoped personas that really are scoped', async () => {
    const env = {
      SEED_SUPERADMIN_EMAIL: 'root@seed.example',
      SEED_SUPERADMIN_PASSWORD: TEST_PASSWORD,
      SEED_DEMO_DATA: 'true',
    };
    const run = () => seedFoundation({ hasher: app.hasher, config: app.config, env });
    await run();
    const counts = async () => ({
      orgs: await Organization.countDocuments({ code: 'DEMO' }),
      facilities: await Facility.countDocuments(),
      departments: await Department.countDocuments(),
      users: await User.countDocuments(),
    });
    const first = await counts();
    await run();
    await run();
    assert.deepEqual(await counts(), first);
    const demo = await Organization.findOne({ code: 'DEMO' });
    assert.equal(await Facility.countDocuments({ organizationId: demo._id }), 2);
    assert.ok((await Department.countDocuments({ organizationId: demo._id })) >= 10);
    // Synthetic data only: no patient-like users, every demo identity is on the reserved example domain.
    const people = await User.find({ organizationId: demo._id }).lean();
    // 8 Phase 1 staff personas + the Phase 2 records officer and the demo patient login + the Phase 3 second doctor
    assert.equal(
      people.length,
      15,
      'the Phase 4 demo adds a verifier, a radiology technician and two radiologists',
    );
    assert.ok(people.every((u) => u.email.endsWith('@demo.example')));
    assert.equal(people.filter((u) => u.userType === 'staff').length, 14);
    assert.equal(people.filter((u) => u.userType === 'patient').length, 1);
    assert.ok(
      people.every((u) => u.scopeIndex.organizationIds.map(String).includes(String(demo._id))),
    );

    const nurse = app.client();
    assert.equal((await nurse.login('nurse@demo.example', TEST_PASSWORD)).status, 200);
    assert.equal((await nurse.get(`${API}/users`)).status, 403);
    const north = app.client();
    assert.equal((await north.login('north.admin@demo.example', TEST_PASSWORD)).status, 200);
    const facilities = await north.get(`${API}/facilities`);
    assert.deepEqual(
      facilities.body.data.map((f) => f.code),
      ['NORTH'],
    );
    const hospitalAdmin = app.client();
    await hospitalAdmin.login('admin@demo.example', TEST_PASSWORD);
    const all = await hospitalAdmin.get(`${API}/facilities`);
    assert.equal(all.body.data.filter((f) => f.organizationId === String(demo._id)).length, 2);
    assert.equal(
      all.body.data.some((f) => f.organizationId !== String(demo._id)),
      false,
    );
  });
});
