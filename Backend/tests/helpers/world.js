import assert from 'node:assert/strict';
import { createUser, createOrg } from './harness.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';

/**
 * A reusable two-tenant world for the administration suites:
 *
 *   org A: facilities MAIN (dept GEN + CARD) and NORTH
 *   org B: facilities MAIN, NORTH, dept GEN
 *
 *   platform   super_admin (platform-wide)
 *   adminA     hospital_admin @ org A          adminB   hospital_admin @ org B
 *   facA1      facility_admin @ A/MAIN         facA2    facility_admin @ A/NORTH
 *   reception  receptionist @ A/MAIN           nobody   no roles
 *   doctorA    doctor @ A/MAIN/CARD (department scope)
 */
export async function buildWorld(app) {
  const A = await createOrg('ORGA');
  const B = await createOrg('ORGB');
  const { Department } = await import('../../src/modules/organizations/organization.model.js');
  A.cardiology = await Department.create({
    organizationId: A.org._id,
    facilityId: A.facility._id,
    name: 'Cardiology',
    code: 'CARD',
  });

  const users = {};
  const clients = {};
  async function add(key, email, opts) {
    users[key] = await createUser(app.hasher, { email, ...opts });
    if (opts.noLogin) return;
    const c = app.client();
    const res = await c.login(email);
    assert.equal(res.status, 200, `login ${email}: ${res.text}`);
    clients[key] = c;
  }
  const org = (o) => ({ organizationId: o.org._id });
  const fac = (o, f) => ({ organizationId: o.org._id, facilityIds: [f._id] });
  await add('platform', 'root@w.example', {
    roleKey: 'super_admin',
    scope: { organizationId: null },
  });
  await add('adminA', 'admin@a.example', {
    roleKey: 'hospital_admin',
    scope: org(A),
    organizationId: A.org._id,
  });
  await add('adminB', 'admin@b.example', {
    roleKey: 'hospital_admin',
    scope: org(B),
    organizationId: B.org._id,
  });
  await add('facA1', 'fac1@a.example', {
    roleKey: 'facility_admin',
    scope: fac(A, A.facility),
    organizationId: A.org._id,
  });
  await add('facA2', 'fac2@a.example', {
    roleKey: 'facility_admin',
    scope: fac(A, A.facility2),
    organizationId: A.org._id,
  });
  await add('reception', 'reception@a.example', {
    roleKey: 'receptionist',
    scope: fac(A, A.facility),
    organizationId: A.org._id,
  });
  await add('nobody', 'nobody@a.example', { organizationId: A.org._id });
  await add('doctorA', 'doctor@a.example', {
    roleKey: 'doctor',
    scope: {
      organizationId: A.org._id,
      facilityIds: [A.facility._id],
      departmentIds: [A.cardiology._id],
    },
    organizationId: A.org._id,
  });
  await add('userB', 'user@b.example', {
    roleKey: 'doctor',
    scope: fac(B, B.facility),
    organizationId: B.org._id,
    noLogin: true,
  });
  return { A, B, users, clients };
}

export const API = '/api/v1';
export const idOf = (doc) => String(doc._id ?? doc.id);

/** Audit rows for an event (optionally for a target), newest first. */
export async function auditRows(event, targetId) {
  const filter = { event };
  if (targetId) filter['target.id'] = targetId;
  return AuditLog.find(filter).sort({ _id: -1 }).lean();
}

/** The role document of a system role by key. */
export async function systemRoleId(key) {
  const { Role } = await import('../../src/modules/rbac/rbac.models.js');
  const r = await Role.findOne({ organizationId: null, key }).lean();
  return String(r._id);
}
