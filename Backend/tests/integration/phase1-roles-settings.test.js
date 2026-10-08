import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { buildWorld, API, idOf, auditRows, systemRoleId } from '../helpers/world.js';
import { Role } from '../../src/modules/rbac/rbac.models.js';
import { SystemSetting } from '../../src/modules/settings/setting.model.js';

let app;
let w;
let c;

before(async () => {
  app = await startTestApp();
  w = await buildWorld(app);
  c = w.clients;
});
after(() => app.stop());

const orgA = () => idOf(w.A.org);
const mainA = () => idOf(w.A.facility);
const detailCodes = (res) => (res.body?.error?.details ?? []).map((d) => d.code);

describe('roles', () => {
  test('lists system and custom roles with filters; system roles are marked and visible to role readers', async () => {
    const all = await c.adminA.get(`${API}/roles?limit=100`);
    assert.equal(all.status, 200);
    assert.ok(all.body.data.some((r) => r.key === 'super_admin' && r.isSystem));
    const system = await c.adminA.get(`${API}/roles?isSystem=true&limit=100`);
    assert.ok(system.body.data.every((r) => r.isSystem));
    const custom = await c.adminA.get(`${API}/roles?isSystem=false`);
    assert.equal(custom.body.data.length, 0);
    assert.equal((await c.adminA.get(`${API}/roles?isSystem=maybe`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/roles?limit=0`)).status, 422);
    assert.equal((await c.reception.get(`${API}/roles`)).status, 403);
  });

  test('creates a custom role from catalog permissions; the key is derived and unique per organization', async () => {
    const res = await c.adminA.post(`${API}/roles`, {
      name: 'Ward Coordinator',
      description: 'Coordinates ward work',
      permissions: ['patient.read', 'appointment.read', 'appointment.create'],
      defaultScope: 'facility',
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.key, 'ward_coordinator');
    assert.equal(res.body.data.isSystem, false);
    assert.equal(res.body.data.organizationId, orgA());
    assert.equal((await auditRows('ROLE_CREATED', res.body.data.id)).length, 1);

    const dup = await c.adminA.post(`${API}/roles`, {
      name: 'ward   coordinator',
      permissions: [],
    });
    assert.equal(dup.status, 409);
    // The same name in another organization is a different role.
    const other = await c.adminB.post(`${API}/roles`, {
      name: 'Ward Coordinator',
      permissions: ['patient.read'],
    });
    assert.equal(other.status, 201);
    assert.notEqual(other.body.data.id, res.body.data.id);
  });

  test('permissions must exist in the catalog; clinical-looking inventions are rejected', async () => {
    for (const permissions of [['patient.teleport'], ['*'], ['patient.*']]) {
      const res = await c.adminA.post(`${API}/roles`, {
        name: `Bad ${permissions[0]}`,
        permissions,
      });
      assert.equal(res.status, 422, permissions[0]);
    }
    assert.equal((await c.adminA.post(`${API}/roles`, { name: 'x', permissions: [] })).status, 422);
    assert.equal(
      (await c.adminA.post(`${API}/roles`, { name: 'Fine Name', permissions: [], isSystem: true }))
        .status,
      422,
    );
  });

  test('reserved system roles cannot be edited, deactivated, deleted or shadowed', async () => {
    const adminRole = await systemRoleId('hospital_admin');
    for (const [method, path, body] of [
      ['patch', `${API}/roles/${adminRole}`, { permissions: ['patient.read'] }],
      ['patch', `${API}/roles/${adminRole}`, { name: 'Renamed' }],
      ['post', `${API}/roles/${adminRole}/deactivate`, {}],
      ['delete', `${API}/roles/${adminRole}`, undefined],
    ]) {
      for (const who of ['adminA', 'platform']) {
        const res = await c[who][method](path, body);
        assert.equal(res.status, 403, `${who} ${method} ${path}`);
        assert.deepEqual(detailCodes(res), ['reserved']);
      }
    }
    const stored = await Role.findById(adminRole).lean();
    assert.equal(stored.name, 'Hospital Admin');
    assert.equal(stored.status, 'active');
    assert.ok(stored.permissions.includes('user.create'));
    const shadow = await c.adminA.post(`${API}/roles`, {
      name: 'Hospital Admin',
      permissions: ['patient.read'],
    });
    assert.equal(shadow.status, 409);
    assert.deepEqual(detailCodes(shadow), ['reserved']);
  });

  test('editing permissions audits both the role change and the permission diff with affected users', async () => {
    const created = await c.adminA.post(`${API}/roles`, {
      name: 'Pharmacy Aide',
      permissions: ['patient.read'],
    });
    const id = created.body.data.id;
    const patch = await c.adminA.patch(`${API}/roles/${id}`, {
      name: 'Pharmacy Assistant',
      permissions: ['patient.read', 'pharmacy.prescription.read'],
    });
    assert.equal(patch.status, 200, patch.text);
    assert.equal(
      patch.body.data.key,
      'pharmacy_aide',
      'key is stable when the display name changes',
    );
    assert.equal(patch.body.data.name, 'Pharmacy Assistant');
    const perm = await auditRows('PERMISSION_CHANGED', id);
    assert.equal(perm.length, 1);
    assert.deepEqual(perm[0].metadata.added, ['pharmacy.prescription.read']);
    assert.deepEqual(perm[0].metadata.removed, []);
    assert.equal((await auditRows('ROLE_CHANGED', id)).length, 1);
    // Removing permissions
    const shrink = await c.adminA.patch(`${API}/roles/${id}`, { permissions: ['patient.read'] });
    assert.equal(shrink.status, 200);
    assert.deepEqual((await auditRows('PERMISSION_CHANGED', id))[0].metadata.removed, [
      'pharmacy.prescription.read',
    ]);
  });

  test('role escalation: a facility administrator cannot create roles; an organization admin cannot exceed their own powers', async () => {
    assert.equal(
      (await c.facA1.post(`${API}/roles`, { name: 'Sneaky', permissions: ['patient.read'] }))
        .status,
      403,
    );
    // hospital_admin holds user.* but NOT, for example, organization.create / organization.deactivate / system-level perms.
    const res = await c.adminA.post(`${API}/roles`, {
      name: 'Org Creator',
      permissions: ['organization.create', 'organization.deactivate'],
    });
    assert.equal(res.status, 403);
    assert.ok(
      (await auditRows('ACCESS_DENIED')).some(
        (r) =>
          r.metadata?.reason === 'privilege_escalation' &&
          r.metadata.missingPermissions.includes('organization.create'),
      ),
    );
    assert.equal(await Role.countDocuments({ key: 'org_creator' }), 0);
  });

  test('editing cannot be used to sneak powers in: a role already holding powers the editor lacks is not editable by them', async () => {
    // Platform operator makes a role for org A that includes organization.create (an admin power adminA lacks).
    const made = await c.platform.post(`${API}/roles`, {
      organizationId: orgA(),
      name: 'Org Bootstrapper',
      permissions: ['organization.create', 'patient.read'],
    });
    assert.equal(made.status, 201, made.text);
    const id = made.body.data.id;
    const edit = await c.adminA.patch(`${API}/roles/${id}`, { description: 'harmless' });
    assert.equal(edit.status, 403);
    assert.equal((await c.adminA.delete(`${API}/roles/${id}`)).status, 403);
    assert.equal((await c.adminA.post(`${API}/roles/${id}/deactivate`, {})).status, 403);
  });

  test('custom role isolation: other organizations’ roles are invisible and untouchable', async () => {
    const mine = await c.adminB.post(`${API}/roles`, {
      name: 'B Private',
      permissions: ['patient.read'],
    });
    const id = mine.body.data.id;
    assert.equal((await c.adminA.get(`${API}/roles/${id}`)).status, 404);
    assert.equal((await c.adminA.patch(`${API}/roles/${id}`, { description: 'x1' })).status, 404);
    assert.equal((await c.adminA.delete(`${API}/roles/${id}`)).status, 404);
    const list = await c.adminA.get(`${API}/roles?limit=100`);
    assert.equal(
      list.body.data.some((r) => r.id === id),
      false,
    );
    const forged = await c.adminA.post(`${API}/roles`, {
      organizationId: idOf(w.B.org),
      name: 'Planted',
      permissions: ['patient.read'],
    });
    assert.equal(forged.status, 403);
    assert.equal(await Role.countDocuments({ key: 'planted' }), 0);
  });

  test('deactivating a role removes its grants immediately; delete refuses roles in use', async () => {
    const role = await c.adminA.post(`${API}/roles`, {
      name: 'Temp Reader',
      permissions: ['user.read'],
    });
    const rid = role.body.data.id;
    // Assign to a user at org level and let them sign in.
    const made = await c.adminA.post(`${API}/users`, {
      email: 'temp.reader@a.example',
      name: { first: 'Temp' },
      roleAssignments: [{ roleId: rid, scope: { organizationId: orgA() } }],
    });
    assert.equal(made.status, 201, made.text);
    const client = app.client();
    await client.login('temp.reader@a.example', made.body.data.temporaryPassword);
    await client.post(`${API}/auth/change-password`, {
      currentPassword: made.body.data.temporaryPassword,
      newPassword: 'Temp-Reader-Pass-55',
    });
    assert.equal((await client.get(`${API}/users`)).status, 200);

    const blocked = await c.adminA.delete(`${API}/roles/${rid}`);
    assert.equal(blocked.status, 409);
    assert.deepEqual(detailCodes(blocked), ['in_use']);

    const off = await c.adminA.post(`${API}/roles/${rid}/deactivate`, { reason: 'review' });
    assert.equal(off.status, 200);
    assert.equal(
      (await client.get(`${API}/users`)).status,
      403,
      'grant disappears without a new login',
    );
    assert.equal((await c.adminA.post(`${API}/roles/${rid}/deactivate`, {})).status, 409);
    assert.equal((await auditRows('ROLE_STATUS_CHANGED', rid)).length, 1);

    const detail = await c.adminA.get(`${API}/roles/${rid}`);
    assert.equal(detail.body.data.assignmentCount, 1);

    // Free the role, then delete.
    const user = made.body.data.user.id;
    const assignmentId = (await c.adminA.get(`${API}/users/${user}`)).body.data.roleAssignments[0]
      .id;
    await c.adminA.delete(`${API}/users/${user}/role-assignments/${assignmentId}`);
    assert.equal((await c.adminA.delete(`${API}/roles/${rid}`)).status, 204);
    assert.equal((await c.adminA.get(`${API}/roles/${rid}`)).status, 404);
    assert.equal((await auditRows('ROLE_DELETED', rid)).length, 1);
  });

  test('clone: copies permissions into a new custom role, cannot clone beyond the cloner’s own powers', async () => {
    const doctorRole = await systemRoleId('doctor');
    const clone = await c.adminA.post(`${API}/roles/${doctorRole}/clone`, {
      name: 'Senior Doctor',
    });
    assert.equal(clone.status, 201, clone.text);
    assert.equal(clone.body.data.isSystem, false);
    assert.equal(clone.body.data.organizationId, orgA());
    const source = await c.adminA.get(`${API}/roles/${doctorRole}`);
    assert.deepEqual(clone.body.data.permissions, source.body.data.permissions);
    const rows = await auditRows('ROLE_CREATED', clone.body.data.id);
    assert.equal(rows[0].metadata.clonedFromKey, 'doctor');

    // Cloning a platform role (every permission) is refused for an organization administrator.
    const superRole = await systemRoleId('super_admin');
    const escalated = await c.adminA.post(`${API}/roles/${superRole}/clone`, {
      name: 'Almost Super',
    });
    assert.equal(escalated.status, 403);
    assert.equal(await Role.countDocuments({ key: 'almost_super' }), 0);
    // A platform role clone keeps a valid default scope.
    const adminRole = await systemRoleId('hospital_admin');
    assert.equal(
      (
        await c.platform.post(`${API}/roles/${adminRole}/clone`, {
          name: 'Org Admin Copy',
          organizationId: orgA(),
        })
      ).status,
      201,
    );
  });

  test('role mutation requires the matching permission', async () => {
    const doctorRole = await systemRoleId('doctor');
    const target = await c.adminA.post(`${API}/roles`, {
      name: 'Mutable',
      permissions: ['patient.read'],
    });
    for (const who of ['reception', 'doctorA', 'facA1']) {
      assert.equal(
        (await c[who].patch(`${API}/roles/${target.body.data.id}`, { description: 'x1' })).status,
        403,
        who,
      );
      assert.equal((await c[who].delete(`${API}/roles/${target.body.data.id}`)).status, 403, who);
    }
    assert.equal(
      (await c.reception.post(`${API}/roles/${doctorRole}/clone`, { name: 'Nope Clone' })).status,
      403,
    );
  });
});

describe('permission catalog', () => {
  test('lists the existing catalog (no duplicate source of truth) with filters and pagination', async () => {
    const res = await c.adminA.get(`${API}/permissions?limit=100&domain=user`);
    assert.equal(res.status, 200);
    assert.ok(res.body.data.length >= 5);
    assert.ok(res.body.data.every((p) => p.code.startsWith('user.')));
    const page = await c.adminA.get(`${API}/permissions?limit=10&page=2&sort=code`);
    assert.equal(page.body.data.length, 10);
    assert.ok(page.body.meta.pagination.total > 50);
    const search = await c.adminA.get(`${API}/permissions?q=role.`);
    assert.ok(search.body.data.length >= 4);
    assert.equal((await c.adminA.get(`${API}/permissions?limit=1000`)).status, 422);
    assert.equal((await c.reception.get(`${API}/permissions`)).status, 403);
  });

  test('"who holds this permission" only reveals roles visible to the caller', async () => {
    await c.adminB.post(`${API}/roles`, { name: 'B Only Reader', permissions: ['user.read'] });
    await c.adminA.post(`${API}/roles`, { name: 'A Only Reader', permissions: ['user.read'] });
    const res = await c.adminA.get(`${API}/permissions/user.read`);
    assert.equal(res.status, 200);
    const keys = res.body.data.roles.map((r) => r.key);
    assert.ok(keys.includes('a_only_reader'));
    assert.equal(keys.includes('b_only_reader'), false);
    assert.ok(keys.includes('hospital_admin'));
    assert.equal((await c.adminA.get(`${API}/permissions/made.up`)).status, 422);
  });
});

describe('settings', () => {
  const hours = (open = '08:00', close = '20:00') => ({
    mon: { open, close },
    tue: { open, close },
    wed: { open, close },
    thu: { open, close },
    fri: { open, close },
    sat: { open: '09:00', close: '13:00' },
    sun: { closed: true },
  });

  test('reads the registry with in-code defaults and the read-only security policy', async () => {
    const res = await c.adminA.get(`${API}/settings?organizationId=${orgA()}`);
    assert.equal(res.status, 200, res.text);
    const row = res.body.data.find((s) => s.key === 'hospital.working_hours');
    assert.equal(row.source, 'default');
    const policy = await c.adminA.get(`${API}/settings/security-policy`);
    assert.equal(policy.body.data.editable, false);
    assert.ok(policy.body.data.password.minLength >= 8);
    assert.equal(
      JSON.stringify(policy.body).includes(app.config.auth.accessSecret ?? 'no-secret-here'),
      false,
    );
  });

  test('organization value, facility override, reset — typed, validated and audited', async () => {
    const key = 'hospital.working_hours';
    const put = await c.adminA.put(`${API}/settings/${key}`, {
      organizationId: orgA(),
      value: hours(),
    });
    assert.equal(put.status, 200, put.text);
    const override = await c.adminA.put(`${API}/settings/${key}`, {
      organizationId: orgA(),
      facilityId: mainA(),
      value: hours('07:00', '22:00'),
    });
    assert.equal(override.status, 200);
    const atFacility = await c.adminA.get(
      `${API}/settings?organizationId=${orgA()}&facilityId=${mainA()}`,
    );
    const row = atFacility.body.data.find((s) => s.key === key);
    assert.equal(row.source, 'facility');
    assert.equal(row.value.mon.open, '07:00');
    const atOrg = await c.adminA.get(`${API}/settings?organizationId=${orgA()}`);
    assert.equal(atOrg.body.data.find((s) => s.key === key).value.mon.open, '08:00');

    const reset = await c.adminA.delete(
      `${API}/settings/${key}?organizationId=${orgA()}&facilityId=${mainA()}`,
    );
    assert.equal(reset.body.data.reset, true);
    const again = await c.adminA.delete(
      `${API}/settings/${key}?organizationId=${orgA()}&facilityId=${mainA()}`,
    );
    assert.equal(again.body.data.reset, false);
    assert.ok((await auditRows('SETTINGS_CHANGED')).length >= 3);
  });

  test('validation: unknown keys, bad values, closing before opening, unknown properties', async () => {
    const put = (key, body) => c.adminA.put(`${API}/settings/${key}`, body);
    assert.equal((await put('made.up', { organizationId: orgA(), value: 1 })).status, 422);
    assert.equal(
      (
        await put('hospital.working_hours', {
          organizationId: orgA(),
          value: { mon: { open: '25:00', close: '26:00' } },
        })
      ).status,
      422,
    );
    const backwards = hours('18:00', '09:00');
    assert.equal(
      (await put('hospital.working_hours', { organizationId: orgA(), value: backwards })).status,
      422,
    );
    assert.equal(
      (
        await put('hospital.working_hours', {
          organizationId: orgA(),
          value: { ...hours(), extra: 1 },
        })
      ).status,
      422,
    );
    assert.equal((await put('hospital.working_hours', { value: hours() })).status, 422);
    assert.equal(
      (
        await put('hospital.working_hours', {
          organizationId: orgA(),
          value: hours(),
          createdBy: 'me',
        })
      ).status,
      422,
    );
  });

  test('scope and isolation: other tenants and sibling facilities are off limits', async () => {
    const key = 'hospital.working_hours';
    const crossRead = await c.adminA.get(`${API}/settings?organizationId=${idOf(w.B.org)}`);
    assert.equal(crossRead.status, 404);
    const crossWrite = await c.adminA.put(`${API}/settings/${key}`, {
      organizationId: idOf(w.B.org),
      value: hours(),
    });
    assert.equal(crossWrite.status, 404);
    assert.equal(await SystemSetting.countDocuments({ organizationId: idOf(w.B.org) }), 0);
    // A facility that does not belong to the stated organization.
    const mismatch = await c.adminA.get(
      `${API}/settings?organizationId=${orgA()}&facilityId=${idOf(w.B.facility)}`,
    );
    assert.equal(mismatch.status, 404);
    // Facility administrator: may read, may not write, nothing outside their facility.
    const read = await c.facA1.get(
      `${API}/settings?organizationId=${orgA()}&facilityId=${mainA()}`,
    );
    assert.equal(read.status, 200);
    assert.equal(
      (
        await c.facA1.put(`${API}/settings/${key}`, {
          organizationId: orgA(),
          facilityId: mainA(),
          value: hours(),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await c.facA1.get(
          `${API}/settings?organizationId=${orgA()}&facilityId=${idOf(w.A.facility2)}`,
        )
      ).status,
      404,
    );
    assert.equal((await c.reception.get(`${API}/settings?organizationId=${orgA()}`)).status, 403);
  });
});

describe('admin overview', () => {
  test('counts are computed through the caller’s scope and only foundation facts are present', async () => {
    const res = await c.adminA.get(`${API}/admin/summary`);
    assert.equal(res.status, 200, res.text);
    const d = res.body.data;
    assert.equal(d.organizations.total, 1);
    assert.equal(d.facilities.total, 2);
    assert.ok(d.departments.total >= 2);
    assert.ok(d.users.total >= 7);
    assert.ok(d.roles.system >= 5);
    assert.ok(Array.isArray(d.recentActivity));
    assert.ok(d.securityEvents.counts);
    assert.ok(d.configuration.checklist.length >= 4);
    // No fabricated operational metrics.
    for (const key of ['opd', 'ipd', 'revenue', 'occupancy', 'patients', 'lab', 'pharmacy']) {
      assert.equal(key in d, false, key);
    }
    const fac = await c.facA1.get(`${API}/admin/summary`);
    assert.equal(fac.body.data.facilities.total, 1);
    assert.equal('organizations' in fac.body.data, false, 'no organization.read → section omitted');
    const platform = await c.platform.get(`${API}/admin/summary`);
    assert.equal(platform.body.data.organizations.total >= 2, true);
    assert.equal((await c.reception.get(`${API}/admin/summary`)).status, 403);
    assert.equal((await c.doctorA.get(`${API}/admin/summary`)).status, 403);
  });
});
