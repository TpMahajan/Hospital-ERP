import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildAccessContext } from '../../src/modules/rbac/access.js';
import {
  scopeElements,
  footprintElements,
  computeScopeIndex,
  scopeProblems,
  dedupe,
} from '../../src/modules/rbac/footprint.js';
import {
  covers,
  uncovered,
  coversAll,
  coversAny,
  missingDelegation,
  restrictedPermissions,
} from '../../src/modules/rbac/delegation.js';
import { scopeFilter } from '../../src/modules/rbac/scope-filter.js';
import { tokenize, searchFilter } from '../../src/core/db/searchable.js';
import {
  applyPatch,
  diffSnapshots,
  snapshot,
  transitionStatus,
  allOf,
} from '../../src/modules/master-data/index.js';
import { SETTINGS_REGISTRY } from '../../src/modules/settings/settings.registry.js';
import {
  isValidTimezone,
  isValidCurrency,
  isValidLocale,
} from '../../src/modules/organizations/locale.js';
import { slugify } from '../../src/modules/roles/role.service.js';
import { generateTemporaryPassword } from '../../src/modules/users/user.service.js';
import { isDelegationRestricted } from '@hospital-erp/shared';

const O1 = 'a'.repeat(24);
const O2 = 'b'.repeat(24);
const F1 = 'c'.repeat(24);
const F2 = 'd'.repeat(24);
const D1 = 'e'.repeat(24);
const D2 = 'f'.repeat(24);

const role = (id, permissions) => ({ _id: id, key: `r_${id}`, permissions, status: 'active' });
const ctx = (assignments, roles) =>
  buildAccessContext('u'.repeat(24), assignments, new Map(roles.map((r) => [String(r._id), r])));

describe('footprint', () => {
  test('scope elements: platform / organization / facility / department', () => {
    assert.deepEqual(scopeElements({ organizationId: null }), [{ organizationId: null }]);
    assert.deepEqual(scopeElements({ organizationId: O1 }), [{ organizationId: O1 }]);
    assert.deepEqual(scopeElements({ organizationId: O1, facilityIds: [F1, F2] }), [
      { organizationId: O1, facilityId: F1 },
      { organizationId: O1, facilityId: F2 },
    ]);
    assert.deepEqual(
      scopeElements({ organizationId: O1, facilityIds: [F1], departmentIds: [D1, D2] }),
      [
        { organizationId: O1, facilityId: F1, departmentId: D1 },
        { organizationId: O1, facilityId: F1, departmentId: D2 },
      ],
    );
  });

  test('a user with nothing scoped belongs to their organization as a whole', () => {
    assert.deepEqual(footprintElements({ organizationId: O1 }), [{ organizationId: O1 }]);
  });

  test('staff placement adds to the footprint; duplicates collapse', () => {
    const els = footprintElements({
      organizationId: O1,
      roleAssignments: [{ scope: { organizationId: O1, facilityIds: [F1] } }],
      staffProfile: { facilityId: F1 },
    });
    assert.equal(els.length, 1);
    const more = footprintElements({
      organizationId: O1,
      roleAssignments: [{ scope: { organizationId: O1, facilityIds: [F1] } }],
      staffProfile: { facilityId: F2, departmentId: D2 },
    });
    assert.equal(more.length, 2);
    assert.equal(dedupe([...more, ...more]).length, 2);
  });

  test('scope index is derived from the footprint', () => {
    const idx = computeScopeIndex({
      organizationId: O1,
      roleAssignments: [
        { scope: { organizationId: O1, facilityIds: [F1], departmentIds: [D1] } },
        { scope: { organizationId: null } },
      ],
    });
    assert.equal(idx.platform, true);
    assert.deepEqual(idx.organizationIds, [O1]);
    assert.deepEqual(idx.facilityIds, [F1]);
    assert.deepEqual(idx.departmentIds, [D1]);
  });

  test('canonical scope rules', () => {
    assert.deepEqual(
      scopeProblems({ organizationId: O1, facilityIds: [F1], departmentIds: [D1] }),
      [],
    );
    assert.equal(scopeProblems({ organizationId: O1, departmentIds: [D1] }).length, 1);
    assert.equal(
      scopeProblems({ organizationId: O1, facilityIds: [F1, F2], departmentIds: [D1] }).length,
      1,
    );
    assert.equal(scopeProblems({ organizationId: null, facilityIds: [F1] }).length, 1);
    assert.equal(scopeProblems({ organizationId: O1, facilityIds: [F1, F1] }).length, 1);
    assert.equal(
      scopeProblems({ organizationId: O1, facilityIds: [F1], departmentIds: [D1, D1] }).length,
      1,
    );
  });
});

describe('delegation (escalation rule)', () => {
  const admin = ctx(
    [{ roleId: 'adm', scope: { organizationId: O1, facilityIds: [], departmentIds: [] } }],
    [role('adm', ['user.read', 'user.create', 'role.assign', 'role.read', 'audit.read'])],
  );
  const facAdmin = ctx(
    [{ roleId: 'fa', scope: { organizationId: O1, facilityIds: [F1], departmentIds: [] } }],
    [role('fa', ['user.read', 'role.assign'])],
  );
  const platform = ctx(
    [{ roleId: 'p', scope: { organizationId: null, facilityIds: [], departmentIds: [] } }],
    [role('p', ['user.read', 'role.assign'])],
  );

  test('restricted = administrative domains and every *.export', () => {
    assert.equal(isDelegationRestricted('user.update'), true);
    assert.equal(isDelegationRestricted('audit.read'), true);
    assert.equal(isDelegationRestricted('patient.export'), true);
    assert.equal(isDelegationRestricted('patient.read'), false);
    assert.equal(isDelegationRestricted('lab.result.verify'), false);
    assert.deepEqual(restrictedPermissions(['patient.read', 'user.read', 'report.export']), [
      'user.read',
      'report.export',
    ]);
  });

  test('covers: organization-level actor covers its org and descendants, not others', () => {
    assert.equal(covers(admin, 'user.read', { organizationId: O1 }), true);
    assert.equal(covers(admin, 'user.read', { organizationId: O1, facilityId: F2 }), true);
    assert.equal(covers(admin, 'user.read', { organizationId: O2 }), false);
  });

  test('platform element needs a platform-wide grant', () => {
    assert.equal(covers(admin, 'user.read', { organizationId: null }), false);
    assert.equal(covers(platform, 'user.read', { organizationId: null }), true);
  });

  test('uncovered / coversAll / coversAny over a multi-part footprint', () => {
    const els = [
      { organizationId: O1, facilityId: F1 },
      { organizationId: O1, facilityId: F2 },
    ];
    assert.deepEqual(uncovered(facAdmin, 'user.read', els), [els[1]]);
    assert.equal(coversAll(facAdmin, 'user.read', els), false);
    assert.equal(coversAny(facAdmin, 'user.read', els), true);
    assert.equal(coversAll(admin, 'user.read', els), true);
  });

  test('missingDelegation lists restricted permissions the actor lacks; clinical ones are ignored', () => {
    const els = [{ organizationId: O1 }];
    assert.deepEqual(
      missingDelegation(
        admin,
        ['patient.read', 'user.read', 'user.deactivate', 'audit.export'],
        els,
      ),
      ['audit.export', 'user.deactivate'],
    );
    assert.deepEqual(missingDelegation(admin, ['patient.read', 'lab.result.verify'], els), []);
  });

  test('delegation is per target scope: a facility admin cannot delegate at org level', () => {
    assert.deepEqual(
      missingDelegation(facAdmin, ['user.read'], [{ organizationId: O1, facilityId: F1 }]),
      [],
    );
    assert.deepEqual(missingDelegation(facAdmin, ['user.read'], [{ organizationId: O1 }]), [
      'user.read',
    ]);
  });
});

describe('scopeFilter with levels that do not exist', () => {
  const orgsReader = ctx(
    [{ roleId: 'r', scope: { organizationId: O1, facilityIds: [F1], departmentIds: [] } }],
    [role('r', ['organization.read'])],
  );

  test('null field names skip that level', () => {
    const f = scopeFilter(orgsReader, 'organization.read', {
      organizationField: '_id',
      facilityField: null,
      departmentField: null,
    });
    assert.deepEqual(f, { $or: [{ _id: O1 }] });
  });

  test('no grant fails closed', () => {
    const f = scopeFilter(orgsReader, 'user.read');
    assert.ok(f._id);
  });
});

describe('search tokens', () => {
  test('tokenize lowercases, splits, keeps whole codes/emails, and is bounded', () => {
    assert.deepEqual(
      tokenize('Asha Rao', 'EMP-0002').sort(),
      ['asha', 'emp', '0002', 'emp-0002', 'rao'].sort(),
    );
    assert.ok(tokenize('a@b.co').includes('a@b.co'));
    assert.ok(tokenize(...Array.from({ length: 100 }, (_, i) => `word${i}`)).length <= 24);
    assert.ok(tokenize('x'.repeat(200))[0].length <= 40);
    assert.deepEqual(tokenize(undefined, null, ''), []);
  });

  test('searchFilter ANDs anchored prefix matches and is empty without a query', () => {
    assert.deepEqual(searchFilter(undefined), {});
    assert.deepEqual(searchFilter('   '), {});
    const f = searchFilter('car pat');
    assert.equal(f.$and.length, 2);
  });

  test('regex metacharacters are escaped, never interpreted', () => {
    const f = searchFilter('.*');
    const pattern = f.$and[0].searchTokens.$regex;
    assert.equal(pattern, '^\\.\\*', 'dot and star are escaped and the match is anchored');
    const g = searchFilter('a.b(c');
    assert.ok(g.$and.every((c) => c.searchTokens.$regex.startsWith('^')));
    assert.ok(!JSON.stringify(g).includes('(c)'));
  });
});

describe('master-data helpers', () => {
  const doc = (o) => ({
    ...o,
    toObject() {
      return { ...this };
    },
    set(k, v) {
      this[k] = v;
    },
  });

  test('applyPatch touches only allow-listed keys and returns the diff', () => {
    const d = doc({ name: 'A', code: 'X', status: 'active', city: 'Pune' });
    const diff = applyPatch(d, { name: 'B', code: 'HACK', status: 'inactive' }, ['name', 'city']);
    assert.equal(d.name, 'B');
    assert.equal(d.code, 'X', 'non-allowed field untouched');
    assert.equal(d.status, 'active');
    assert.deepEqual(diff(), { before: { name: 'A' }, after: { name: 'B' } });
  });

  test('an unchanged patch yields no diff', () => {
    const d = doc({ name: 'A' });
    assert.equal(applyPatch(d, { name: 'A' }, ['name'])(), null);
  });

  test('diffSnapshots / snapshot', () => {
    assert.equal(diffSnapshots({ a: 1 }, { a: 1 }), null);
    assert.deepEqual(diffSnapshots({ a: { x: 1 } }, { a: { x: 2 } }), {
      before: { a: { x: 1 } },
      after: { a: { x: 2 } },
    });
    assert.deepEqual(snapshot({ a: 1, b: 2 }, ['a', 'z']), { a: 1 });
  });

  test('status transitions: active ⇄ inactive; a no-op is a conflict', () => {
    const d = { status: 'active' };
    const change = transitionStatus(d, 'inactive', { actorId: 'u1', reason: 'closed' });
    assert.deepEqual(change, { from: 'active', to: 'inactive' });
    assert.equal(d.statusReason, 'closed');
    assert.equal(d.statusChangedBy, 'u1');
    assert.ok(d.statusChangedAt instanceof Date);
    assert.throws(
      () => transitionStatus(d, 'inactive'),
      (e) => e.status === 409,
    );
    transitionStatus(d, 'active');
    assert.equal(d.status, 'active');
  });

  test('allOf drops empties', () => {
    assert.deepEqual(allOf({}, undefined), {});
    assert.deepEqual(allOf({ a: 1 }, {}), { a: 1 });
    assert.deepEqual(allOf({ a: 1 }, { b: 2 }), { $and: [{ a: 1 }, { b: 2 }] });
  });
});

describe('settings registry validation', () => {
  const schema = SETTINGS_REGISTRY['hospital.working_hours'].schema;
  const week = (over = {}) => ({
    mon: { open: '09:00', close: '17:00' },
    tue: { open: '09:00', close: '17:00' },
    wed: { open: '09:00', close: '17:00' },
    thu: { open: '09:00', close: '17:00' },
    fri: { open: '09:00', close: '17:00' },
    sat: { open: '09:00', close: '13:00' },
    sun: { closed: true },
    ...over,
  });
  test('accepts a valid week and the default', () => {
    assert.ok(schema.safeParse(week()).success);
    assert.ok(schema.safeParse(SETTINGS_REGISTRY['hospital.working_hours'].default).success);
  });
  test('rejects bad times, inverted ranges, missing days and unknown keys', () => {
    assert.equal(schema.safeParse(week({ mon: { open: '9am', close: '17:00' } })).success, false);
    assert.equal(schema.safeParse(week({ mon: { open: '18:00', close: '09:00' } })).success, false);
    assert.equal(schema.safeParse(week({ mon: { open: '09:00' } })).success, false);
    const missing = week();
    delete missing.fri;
    assert.equal(schema.safeParse(missing).success, false);
    assert.equal(schema.safeParse({ ...week(), extra: {} }).success, false);
    assert.equal(schema.safeParse(week({ mon: { open: '24:00', close: '25:00' } })).success, false);
  });
});

describe('locale validators', () => {
  test('timezone', () => {
    assert.equal(isValidTimezone('Asia/Kolkata'), true);
    assert.equal(isValidTimezone('UTC'), true);
    assert.equal(isValidTimezone('America/Argentina/Buenos_Aires'), true);
    assert.equal(isValidTimezone('Mars/Olympus'), false);
    assert.equal(isValidTimezone('../etc/passwd'), false);
    assert.equal(isValidTimezone(42), false);
  });
  test('currency', () => {
    assert.equal(isValidCurrency('INR'), true);
    assert.equal(isValidCurrency('inr'), false);
    assert.equal(isValidCurrency('XXXX'), false);
  });
  test('locale', () => {
    assert.equal(isValidLocale('en-IN'), true);
    assert.equal(isValidLocale('hi'), true);
    assert.equal(isValidLocale('not a locale'), false);
    assert.equal(isValidLocale(''), false);
  });
});

describe('small helpers', () => {
  test('slugify produces stable keys', () => {
    assert.equal(slugify('Senior Nurse (ICU)'), 'senior_nurse_icu');
    assert.equal(slugify('  Café  Manager '), 'cafe_manager');
    assert.equal(slugify('!!!'), '');
  });
  test('temporary passwords are long, random, and unique', () => {
    const a = generateTemporaryPassword();
    const b = generateTemporaryPassword();
    assert.ok(a.length >= 20);
    assert.notEqual(a, b);
  });
});
