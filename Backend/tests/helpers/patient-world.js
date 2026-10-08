import assert from 'node:assert/strict';
import { TEST_PASSWORD } from './harness.js';
import { buildWorld, API, idOf } from './world.js';
import { Role } from '../../src/modules/rbac/rbac.models.js';
import { User, Credential } from '../../src/modules/users/user.model.js';

export { API, idOf, TEST_PASSWORD };

/** Minimal valid registration body; override anything. Names/phones are synthetic. */
let seq = 0;
export function reg(overrides = {}) {
  seq += 1;
  const n = String(seq).padStart(4, '0');
  return {
    name: { first: `Test${n}`, last: `Patient${n}` },
    gender: 'female',
    dateOfBirth: '1985-03-21',
    contact: { mobile: `+9190000${n}0`.slice(0, 13), email: `p${n}@patients.example` },
    ...overrides,
  };
}

/** A body that is distinct from every other generated one (no accidental duplicate candidates). */
export function distinct(overrides = {}) {
  seq += 7;
  const n = String(seq).padStart(4, '0');
  const first = [
    'Zubin',
    'Quentin',
    'Xavier',
    'Wilhelmina',
    'Yusuf',
    'Ophelia',
    'Ignatius',
    'Hortense',
  ][seq % 8];
  const last = [
    'Blackwood',
    'Fitzgerald',
    'Nakamura',
    'Oyelaran',
    'Petrovsky',
    'Quispe',
    'Rasmussen',
    'Tadesse',
  ][(seq * 3) % 8];
  return {
    name: { first: `${first}${n}`, last: `${last}${n}` },
    gender: 'male',
    dateOfBirth: `19${50 + (seq % 40)}-0${1 + (seq % 9)}-1${seq % 9}`,
    contact: { mobile: `+9170${n}${n}`.slice(0, 13) },
    ...overrides,
  };
}

/**
 * Two-tenant world for the patient suites (extends the Phase 1 world):
 *
 *   recordsA     custom "Records Officer" @ org A        patient.* + file.*  (incl. archive, merge)
 *   recordsMain  same custom role          @ A/MAIN
 *   recordsNorth same custom role          @ A/NORTH
 *   recordsB     same custom role          @ org B
 *   front        receptionist (template)   @ A/MAIN      patient.read/create/update only
 *   cardio       doctor (template)         @ A/MAIN/CARD patient.read, department scope
 *   platform     super admin (from the Phase 1 world)
 *   patientUser  userType patient, linked to a patient by linkPatient()
 */
export async function buildPatientWorld(app) {
  const w = await buildWorld(app);
  const { A, B } = w;

  async function recordsRole(org, key = 'records_officer') {
    return Role.create({
      organizationId: org.org._id,
      key,
      name: 'Records Officer',
      permissions: [
        'patient.read',
        'patient.create',
        'patient.update',
        'patient.archive',
        'patient.merge',
        'file.read',
        'file.upload',
        'file.delete',
        'audit.read',
      ],
    });
  }
  const roleA = await recordsRole(A);
  const roleB = await recordsRole(B);

  async function add(key, email, { role, scope, organizationId, userType = 'staff', roleDoc }) {
    const r = roleDoc ?? (role ? await Role.findOne({ organizationId: null, key: role }) : null);
    const user = await User.create({
      email,
      name: { first: 'Staff', last: key },
      organizationId,
      userType,
      status: 'active',
      roleAssignments: r ? [{ roleId: r._id, scope }] : [],
    });
    await Credential.create({
      userId: user._id,
      passwordHash: await app.hasher.hash(TEST_PASSWORD),
      mustChangePassword: false,
    });
    w.users[key] = user;
    const c = app.client();
    const res = await c.login(email);
    assert.equal(res.status, 200, `login ${email}: ${res.text}`);
    w.clients[key] = c;
    return user;
  }
  const org = (o) => ({ organizationId: o.org._id });
  const fac = (o, f) => ({ organizationId: o.org._id, facilityIds: [f._id] });

  await add('recordsA', 'records@a.example', {
    roleDoc: roleA,
    scope: org(A),
    organizationId: A.org._id,
  });
  await add('recordsMain', 'records.main@a.example', {
    roleDoc: roleA,
    scope: fac(A, A.facility),
    organizationId: A.org._id,
  });
  await add('recordsNorth', 'records.north@a.example', {
    roleDoc: roleA,
    scope: fac(A, A.facility2),
    organizationId: A.org._id,
  });
  await add('recordsB', 'records@b.example', {
    roleDoc: roleB,
    scope: org(B),
    organizationId: B.org._id,
  });
  await add('front', 'front@a.example', {
    role: 'receptionist',
    scope: fac(A, A.facility),
    organizationId: A.org._id,
  });
  await add('cardio', 'cardio@a.example', {
    role: 'doctor',
    scope: {
      organizationId: A.org._id,
      facilityIds: [A.facility._id],
      departmentIds: [A.cardiology._id],
    },
    organizationId: A.org._id,
  });
  await add('patientUser', 'patient.login@a.example', {
    role: 'patient',
    scope: org(A),
    organizationId: A.org._id,
    userType: 'patient',
  });

  /** Link the patient login to a patient record (both directions), as the portal-account use case does. */
  async function linkPatient(patientId) {
    const { Patient } = await import('../../src/modules/patients/patient.model.js');
    await Patient.updateOne({ _id: patientId }, { $set: { userId: w.users.patientUser._id } });
    await User.updateOne({ _id: w.users.patientUser._id }, { $set: { patientId } });
    // the login's cached user is read per request, so no re-login is needed
  }

  let roleSeq = 0;
  /**
   * A user holding one-off custom roles. `assignments`: [{ permissions, scope }]; the single-assignment form
   * `custom(key, email, permissions, scope)` is the common case.
   */
  async function customMulti(key, email, assignments, o = A) {
    const user = await User.create({
      email,
      name: { first: 'Staff', last: key },
      organizationId: o.org._id,
      userType: 'staff',
      status: 'active',
      roleAssignments: [],
    });
    for (const { permissions, scope } of assignments) {
      roleSeq += 1;
      const role = await Role.create({
        organizationId: o.org._id,
        key: `custom_${roleSeq}`,
        name: `Custom ${roleSeq}`,
        permissions,
      });
      user.roleAssignments.push({ roleId: role._id, scope });
    }
    await user.save();
    await Credential.create({
      userId: user._id,
      passwordHash: await app.hasher.hash(TEST_PASSWORD),
      mustChangePassword: false,
    });
    w.users[key] = user;
    const c = app.client();
    assert.equal((await c.login(email)).status, 200);
    w.clients[key] = c;
    return user;
  }
  const custom = (key, email, permissions, scope, o = A) =>
    customMulti(key, email, [{ permissions, scope }], o);

  const ids = {
    orgA: idOf(A.org),
    orgB: idOf(B.org),
    mainA: idOf(A.facility),
    northA: idOf(A.facility2),
    mainB: idOf(B.facility),
    cardA: idOf(A.cardiology),
    genA: idOf(A.dept),
  };
  return { ...w, ids, linkPatient, custom, customMulti };
}

/** Register through the API as `client`; returns the patient DTO (asserts 201). */
export async function register(client, body) {
  const res = await client.post(`${API}/patients`, body);
  assert.equal(res.status, 201, res.text);
  return res.body.data;
}

export const pdfBytes = () =>
  Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')]);
export const pngBytes = () =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(32, 1),
  ]);

/** Upload raw bytes (the API takes the file as the request body). */
export function uploadDocument(
  client,
  patientId,
  {
    bytes = pdfBytes(),
    filename = 'referral.pdf',
    contentType = 'application/pdf',
    classification = 'referral',
    title,
  } = {},
) {
  const q = new URLSearchParams({ filename, classification, ...(title ? { title } : {}) });
  return client.request('POST', `${API}/patients/${patientId}/documents?${q}`, {
    raw: bytes,
    headers: { 'Content-Type': contentType },
  });
}
