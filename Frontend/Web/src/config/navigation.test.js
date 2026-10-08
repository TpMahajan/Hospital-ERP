import { describe, expect, it } from 'vitest';
import { PERMISSION_CODES } from '@hospital-erp/shared';
import { NAV_SECTIONS, visibleNav, findPlannedModule } from './navigation.js';
import { makePermissionChecker } from '../lib/permissions.js';

const nav = (permissions, showPlanned = false) =>
  visibleNav(NAV_SECTIONS, { canAny: makePermissionChecker(permissions).canAny, showPlanned });
const keys = (sections) => sections.flatMap((s) => s.items.map((i) => i.key));

describe('role-aware navigation', () => {
  it('everyone sees the dashboard; a user with no permissions sees nothing else', () => {
    expect(keys(nav([]))).toEqual(['dashboard']);
  });

  it('administration items appear only with their permission', () => {
    expect(keys(nav(['role.read']))).toEqual(['dashboard', 'admin-overview', 'roles']);
    expect(keys(nav(['audit.read', 'permission.read']))).toEqual([
      'dashboard',
      'admin-overview',
      'permissions',
      'audit',
    ]);
    // permission.read alone does not open the overview (the API requires one of its section permissions)
    expect(keys(nav(['permission.read']))).toEqual(['dashboard', 'permissions']);
  });

  it('planned modules are hidden in production even when the user holds the permission', () => {
    expect(keys(nav(['lab.order.read', 'ipd.bed.read'], false))).toEqual(['dashboard']);
  });

  it('planned modules appear (permission-filtered) when enabled', () => {
    const items = keys(nav(['lab.order.read', 'ipd.bed.read'], true));
    expect(items).toEqual(['dashboard', 'lab', 'ipd']);
    expect(keys(nav(['lab.order.read'], true))).not.toContain('billing');
  });

  it('empty sections are dropped', () => {
    expect(nav([]).map((s) => s.key)).toEqual(['overview']);
  });

  it('planned items link to the placeholder route', () => {
    const lab = nav(['lab.order.read'], true)
      .flatMap((s) => s.items)
      .find((i) => i.key === 'lab');
    expect(lab.path).toBe('/modules/lab');
  });

  it('every permission referenced by navigation exists in the shared catalog (no dead gates)', () => {
    const all = NAV_SECTIONS.flatMap((s) => s.items.flatMap((i) => i.permissions ?? []));
    for (const p of all) expect(PERMISSION_CODES).toContain(p);
  });

  it('patients is a real, permission-gated module (not a placeholder)', () => {
    const item = nav(['patient.read'])
      .flatMap((s) => s.items)
      .find((i) => i.key === 'patients');
    expect(item.path).toBe('/patients');
    expect(item.planned).toBeUndefined();
    expect(keys(nav([]))).not.toContain('patients');
  });

  it('planned modules can be looked up; unknown keys return null', () => {
    expect(findPlannedModule('lab').planned.phase).toBe(5);
    expect(findPlannedModule('patients')).toBeNull(); // shipped in Phase 2
    expect(findPlannedModule('appointments')).toBeNull(); // shipped in Phase 3
    expect(findPlannedModule('nope')).toBeNull();
    expect(findPlannedModule('roles')).toBeNull();
  });
});

describe('Phase 3 navigation is permission-driven per role', () => {
  const RECEPTION = [
    'patient.read',
    'appointment.read',
    'appointment.create',
    'opd.checkin',
    'opd.register',
    'queue.read',
    'queue.manage',
    'encounter.read',
    'schedule.read',
  ];
  const DOCTOR = [
    'patient.read',
    'appointment.read',
    'queue.read',
    'queue.manage',
    'encounter.read',
    'encounter.complete',
    'schedule.read',
  ];
  const NURSE = [
    'patient.read',
    'appointment.read',
    'queue.read',
    'encounter.read',
    'vitals.write',
  ];
  const items = (perms) => keys(nav(perms)).filter((k) => !['dashboard'].includes(k));

  it('reception: front desk, queue, appointments, visits and schedules (read) — no doctor workspace', () => {
    expect(items(RECEPTION)).toEqual([
      'patients',
      'opd',
      'queue',
      'appointments',
      'encounters',
      'schedules',
    ]);
  });
  it('doctor: workspace first, no front desk', () => {
    const got = items(DOCTOR);
    expect(got).toContain('workspace');
    expect(got).not.toContain('opd');
  });
  it('nurse: queue, appointments and visits only', () => {
    expect(items(NURSE)).toEqual(['patients', 'queue', 'appointments', 'encounters']);
  });
  it('a patient (self permissions only) sees no staff module', () => {
    expect(
      items([
        'self.profile.read',
        'self.appointment.read',
        'self.record.read',
        'notification.read',
      ]),
    ).toEqual([]);
  });
});

describe('permission checker', () => {
  const c = makePermissionChecker(['a.read', 'b.read']);
  it('can / canAny / canAll', () => {
    expect(c.can('a.read')).toBe(true);
    expect(c.can('c.read')).toBe(false);
    expect(c.canAny(['x', 'b.read'])).toBe(true);
    expect(c.canAny(['x'])).toBe(false);
    expect(c.canAny([])).toBe(true); // an item with no requirement is visible
    expect(c.canAll(['a.read', 'b.read'])).toBe(true);
    expect(c.canAll(['a.read', 'z'])).toBe(false);
  });
});
