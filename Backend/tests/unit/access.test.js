import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildAccessContext, scopeCovers } from '../../src/modules/rbac/access.js';
import { channelRoomsFor } from '../../src/core/realtime/gateway.js';

const O1 = 'a'.repeat(24);
const O2 = 'b'.repeat(24);
const F1 = 'c'.repeat(24);
const F2 = 'd'.repeat(24);
const D1 = 'e'.repeat(24);
const D2 = 'f'.repeat(24);

const role = (id, permissions, status = 'active') => ({
  _id: id,
  key: `role_${id}`,
  permissions,
  status,
});
const ctx = (assignments, roles) =>
  buildAccessContext('u'.repeat(24), assignments, new Map(roles.map((r) => [String(r._id), r])));

describe('scopeCovers', () => {
  const platform = { organizationId: null, facilityIds: [], departmentIds: [] };
  const org = { organizationId: O1, facilityIds: [], departmentIds: [] };
  const fac = { organizationId: O1, facilityIds: [F1], departmentIds: [] };
  const dept = { organizationId: O1, facilityIds: [F1], departmentIds: [D1] };

  test('platform scope covers everything, even a target with no org', () => {
    assert.equal(scopeCovers(platform, { organizationId: O2 }), true);
    assert.equal(scopeCovers(platform, {}), true);
  });

  test('organization scope covers its org and everything beneath it', () => {
    assert.equal(scopeCovers(org, { organizationId: O1 }), true);
    assert.equal(scopeCovers(org, { organizationId: O1, facilityId: F2, departmentId: D2 }), true);
  });

  test('organization scope never covers another org or a target without an org', () => {
    assert.equal(scopeCovers(org, { organizationId: O2 }), false);
    assert.equal(scopeCovers(org, {}), false);
    assert.equal(scopeCovers(org, { facilityId: F1 }), false);
  });

  test('facility scope covers only listed facilities and denies org-level targets', () => {
    assert.equal(scopeCovers(fac, { organizationId: O1, facilityId: F1 }), true);
    assert.equal(scopeCovers(fac, { organizationId: O1, facilityId: F1, departmentId: D2 }), true);
    assert.equal(scopeCovers(fac, { organizationId: O1, facilityId: F2 }), false);
    assert.equal(
      scopeCovers(fac, { organizationId: O1 }),
      false,
      'org-level resource is outside a facility grant',
    );
  });

  test('department scope covers only listed departments', () => {
    assert.equal(scopeCovers(dept, { organizationId: O1, facilityId: F1, departmentId: D1 }), true);
    assert.equal(
      scopeCovers(dept, { organizationId: O1, facilityId: F1, departmentId: D2 }),
      false,
    );
    assert.equal(scopeCovers(dept, { organizationId: O1, facilityId: F1 }), false);
  });

  test('ids are compared as strings (ObjectId-like values are fine)', () => {
    const oid = { toString: () => O1 };
    assert.equal(scopeCovers(org, { organizationId: oid }), true);
  });
});

describe('AccessContext', () => {
  const doctor = role('1'.repeat(24), ['patient.read', 'lab.order.create']);
  const billing = role('2'.repeat(24), ['billing.invoice.read']);

  test('permissions are the union across assignments; hasPermission ignores scope', () => {
    const a = ctx(
      [
        { roleId: doctor._id, scope: { organizationId: O1, facilityIds: [F1] } },
        { roleId: billing._id, scope: { organizationId: O2 } },
      ],
      [doctor, billing],
    );
    assert.deepEqual(a.permissions, ['billing.invoice.read', 'lab.order.create', 'patient.read']);
    assert.equal(a.hasPermission('patient.read'), true);
    assert.equal(a.hasPermission('patient.export'), false);
  });

  test('the same user can hold different permissions in different scopes (multiple roles)', () => {
    const a = ctx(
      [
        { roleId: doctor._id, scope: { organizationId: O1, facilityIds: [F1] } },
        { roleId: billing._id, scope: { organizationId: O2 } },
      ],
      [doctor, billing],
    );
    assert.equal(a.can('patient.read', { organizationId: O1, facilityId: F1 }), true);
    assert.equal(a.can('patient.read', { organizationId: O1, facilityId: F2 }), false);
    assert.equal(
      a.can('patient.read', { organizationId: O2 }),
      false,
      'doctor grant does not leak to org 2',
    );
    assert.equal(a.can('billing.invoice.read', { organizationId: O2, facilityId: F1 }), true);
    assert.equal(a.can('billing.invoice.read', { organizationId: O1 }), false);
  });

  test('can() demands a target — it never silently degrades to "held anywhere"', () => {
    const a = ctx([{ roleId: doctor._id, scope: { organizationId: O1 } }], [doctor]);
    assert.throws(() => a.can('patient.read'), TypeError);
    assert.throws(() => a.can('patient.read', null), TypeError);
  });

  test('inactive, missing and unassigned roles grant nothing (fail closed)', () => {
    const inactive = role('3'.repeat(24), ['patient.read'], 'inactive');
    const a = ctx(
      [
        { roleId: inactive._id, scope: { organizationId: null } },
        { roleId: 'f'.repeat(24), scope: { organizationId: null } }, // dangling reference
      ],
      [inactive],
    );
    assert.deepEqual(a.permissions, []);
    assert.equal(a.hasPermission('patient.read'), false);
    assert.equal(a.can('patient.read', { organizationId: O1 }), false);
    assert.deepEqual(a.scopesFor('patient.read'), { all: false, scopes: [] });
  });

  test('a user with no assignments has no access', () => {
    const a = ctx([], []);
    assert.deepEqual(a.permissions, []);
    assert.equal(a.isPlatformWide, false);
  });

  test('scopesFor returns {all:true} for a platform-wide grant and the scope list otherwise', () => {
    const root = ctx([{ roleId: doctor._id, scope: { organizationId: null } }], [doctor]);
    assert.deepEqual(root.scopesFor('patient.read'), { all: true, scopes: [] });
    assert.equal(root.isPlatformWide, true);

    const scoped = ctx(
      [
        { roleId: doctor._id, scope: { organizationId: O1, facilityIds: [F1] } },
        { roleId: doctor._id, scope: { organizationId: O2 } },
      ],
      [doctor],
    );
    const s = scoped.scopesFor('patient.read');
    assert.equal(s.all, false);
    assert.equal(s.scopes.length, 2);
    assert.deepEqual(scoped.scopesFor('billing.invoice.read'), { all: false, scopes: [] });
  });

  test('summary() exposes roles/scopes for the UI without internal sets', () => {
    const a = ctx([{ roleId: doctor._id, scope: { organizationId: O1 } }], [doctor]);
    const s = a.summary();
    assert.deepEqual(s.permissions, ['lab.order.create', 'patient.read']);
    assert.equal(s.grants[0].scope.organizationId, O1);
    assert.doesNotThrow(() => JSON.stringify(s));
  });
});

describe('realtime channel rooms (authorization of subscriptions)', () => {
  const nurse = role('4'.repeat(24), ['ipd.bed.read']);
  const patient = role('5'.repeat(24), ['self.profile.read']);
  const channels = new Map([['bed', 'ipd.bed.read']]);

  test('holding some role in an org does NOT subscribe a user to a channel they lack permission for', () => {
    const a = ctx([{ roleId: patient._id, scope: { organizationId: O1 } }], [patient]);
    assert.deepEqual(channelRoomsFor(a, channels), []);
  });

  test('rooms follow the scope at which the channel permission is held', () => {
    const orgWide = ctx([{ roleId: nurse._id, scope: { organizationId: O1 } }], [nurse]);
    assert.deepEqual(channelRoomsFor(orgWide, channels), [`org:${O1}#bed`]);

    const fac = ctx(
      [{ roleId: nurse._id, scope: { organizationId: O1, facilityIds: [F1, F2] } }],
      [nurse],
    );
    assert.deepEqual(channelRoomsFor(fac, channels).sort(), [
      `facility:${F1}#bed`,
      `facility:${F2}#bed`,
    ]);

    const dept = ctx(
      [
        {
          roleId: nurse._id,
          scope: { organizationId: O1, facilityIds: [F1], departmentIds: [D1] },
        },
      ],
      [nurse],
    );
    assert.deepEqual(channelRoomsFor(dept, channels), [`dept:${D1}#bed`]);

    const platform = ctx([{ roleId: nurse._id, scope: { organizationId: null } }], [nurse]);
    assert.deepEqual(channelRoomsFor(platform, channels), ['platform#bed']);
  });
});
