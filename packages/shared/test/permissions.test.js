import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PERMISSIONS,
  PERMISSION_CODES,
  PERMISSION_CODE_PATTERN,
  expandPermissionPatterns,
  isKnownPermission,
  isDelegationRestricted,
  ADMIN_DOMAINS,
  ROLE_TEMPLATES,
  AUDIT_EVENTS,
  AUDIT_CATEGORIES,
  ERROR_CODES,
  rooms,
} from '../src/index.js';

test('every permission code follows the naming convention and is unique', () => {
  const seen = new Set();
  for (const code of PERMISSION_CODES) {
    assert.match(code, PERMISSION_CODE_PATTERN, code);
    assert.ok(!seen.has(code), `duplicate permission ${code}`);
    seen.add(code);
  }
});

// Phase 4 (ADR-0032) re-planned the reserved lab.order.* / lab.result.create / lab.report.publish placeholders into the
// diagnostic.* / lab.* / radiology.* set below; the other Phase 0 examples are unchanged.
test('catalog contains the examples named in the Phase 0 brief (as re-planned in Phase 4)', () => {
  for (const code of [
    'patient.read',
    'patient.export',
    'appointment.cancel',
    'diagnostic.order.read',
    'lab.result.write',
    'lab.result.verify',
    'radiology.report.verify',
  ]) {
    assert.ok(isKnownPermission(code), code);
  }
});

test('active permissions are the administration set, the Phase 2 patient core and the Phase 3 OPD/clinical foundation', () => {
  const active = PERMISSIONS.filter((p) => p.status === 'active');
  const phase2 = new Set([
    'patient.read',
    'patient.create',
    'patient.update',
    'patient.archive',
    'patient.merge',
    'file.read',
    'file.upload',
    'file.delete',
    'self.profile.read',
    'self.record.read',
  ]);
  const phase3 = new Set(
    PERMISSIONS.filter((p) => p.phase === 3 && p.status === 'active').map((p) => p.code),
  );
  const phase4 = new Set(
    PERMISSIONS.filter((p) => p.phase === 4 && p.status === 'active').map((p) => p.code),
  );
  // Everything else active is in an administrative domain: later clinical/operational permissions stay reserved.
  for (const p of active)
    assert.ok(
      phase2.has(p.code) ||
        phase3.has(p.code) ||
        phase4.has(p.code) ||
        isDelegationRestricted(p.code),
      p.code,
    );
  // Every Phase 4 permission is enforced by an endpoint this phase ships — none may stay "planned".
  assert.equal(
    PERMISSIONS.filter((p) => p.phase === 4 && p.status !== 'active').length,
    0,
    'Phase 4 permissions must all be active',
  );
  assert.ok(phase4.size >= 22);
  // Every Phase 3 permission is enforced by an endpoint this phase ships — none may stay "planned".
  assert.equal(
    PERMISSIONS.filter((p) => p.phase === 3 && p.status !== 'active').length,
    0,
    'Phase 3 permissions must all be active',
  );
  assert.equal(active.length, 38 + phase3.size + phase4.size);
  assert.ok(phase3.size >= 28);
  for (const code of phase2)
    assert.ok(
      active.some((a) => a.code === code),
      code,
    );
  assert.ok(
    !PERMISSION_CODES.filter((c) => c.endsWith('.export')).some((c) =>
      active.some((a) => a.code === c),
    ),
  );
});

test('high-risk patient permissions are delegation-restricted; ordinary patient permissions are not', () => {
  assert.equal(isDelegationRestricted('patient.merge'), true);
  assert.equal(isDelegationRestricted('patient.archive'), true);
  for (const c of [
    'patient.read',
    'patient.create',
    'patient.update',
    'file.upload',
    'self.profile.read',
  ])
    assert.equal(isDelegationRestricted(c), false, c);
});

test('delegation restriction covers administrative domains and every export permission', () => {
  for (const code of [
    'role.assign',
    'user.create',
    'settings.update',
    'audit.read',
    'patient.export',
    'report.export',
  ]) {
    assert.equal(isDelegationRestricted(code), true, code);
  }
  for (const code of [
    'patient.read',
    'clinical.write',
    'lab.result.verify',
    'billing.refund.approve',
    'self.profile.read',
  ]) {
    assert.equal(isDelegationRestricted(code), false, code);
  }
  assert.ok(ADMIN_DOMAINS.every((d) => PERMISSION_CODES.some((c) => c.startsWith(`${d}.`))));
});

test('expandPermissionPatterns supports exact, prefix wildcard and global wildcard', () => {
  assert.deepEqual(expandPermissionPatterns(['audit.read']), ['audit.read']);
  assert.ok(expandPermissionPatterns(['lab.*']).includes('lab.result.verify'));
  assert.ok(
    expandPermissionPatterns(['diagnostic.order.*']).every((c) =>
      c.startsWith('diagnostic.order.'),
    ),
  );
  assert.equal(expandPermissionPatterns(['*']).length, PERMISSION_CODES.length);
});

test('prefix wildcard only matches the whole domain segment', () => {
  // "ot.*" must not leak into other domains that merely start with the same letters.
  const codes = expandPermissionPatterns(['ot.*']);
  assert.ok(codes.length > 0 && codes.every((c) => c.startsWith('ot.')));
});

test('expandPermissionPatterns rejects patterns that match nothing', () => {
  assert.throws(() => expandPermissionPatterns(['nope.read']), /matches no catalog permission/);
  assert.throws(() => expandPermissionPatterns(['patient.*.read']), /matches no catalog/);
});

test('every role template expands cleanly and keys are unique', () => {
  const keys = new Set();
  for (const role of ROLE_TEMPLATES) {
    assert.ok(!keys.has(role.key), `duplicate role key ${role.key}`);
    keys.add(role.key);
    assert.ok(expandPermissionPatterns(role.patterns).length > 0, role.key);
  }
});

test('only super_admin holds every permission', () => {
  for (const role of ROLE_TEMPLATES) {
    const all = expandPermissionPatterns(role.patterns).length === PERMISSION_CODES.length;
    assert.equal(all, role.key === 'super_admin', role.key);
  }
});

test('reception template cannot edit clinical data (Pages and Modules §9)', () => {
  const receptionist = ROLE_TEMPLATES.find((r) => r.key === 'receptionist');
  const perms = expandPermissionPatterns(receptionist.patterns);
  for (const code of [
    'clinical.read',
    'clinical.write',
    'vitals.write',
    'diagnosis.read',
    'diagnosis.write',
    'prescription.read',
    'prescription.write',
    'encounter.create',
    'encounter.update',
    'encounter.complete',
    'clinical.order.create',
  ]) {
    assert.ok(!perms.includes(code), `receptionist must not hold ${code}`);
  }
  assert.ok(!perms.some((p) => p.startsWith('lab.result.')));
  // …but it runs the front desk
  for (const code of ['appointment.create', 'opd.checkin', 'opd.register', 'queue.manage']) {
    assert.ok(perms.includes(code), code);
  }
});

test('audit categories only reference defined events, and every event is categorised', () => {
  const categorised = Object.values(AUDIT_CATEGORIES).flat();
  for (const e of categorised) assert.ok(AUDIT_EVENTS[e], e);
  for (const e of Object.values(AUDIT_EVENTS))
    assert.ok(categorised.includes(e), `${e} has no category`);
});

test('error codes carry valid HTTP statuses', () => {
  for (const [code, { status }] of Object.entries(ERROR_CODES)) {
    assert.ok(status >= 400 && status < 600, code);
  }
});

test('room helpers produce stable names', () => {
  assert.equal(rooms.user('u1'), 'user:u1');
  assert.equal(rooms.dept('d1'), 'dept:d1');
  assert.equal(rooms.channel(rooms.facility('f1'), 'bed'), 'facility:f1#bed');
  assert.equal(rooms.channel(rooms.platform(), 'bed'), 'platform#bed');
});
