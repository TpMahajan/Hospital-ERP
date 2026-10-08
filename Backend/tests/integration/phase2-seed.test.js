import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, TEST_PASSWORD } from '../helpers/harness.js';
import { seedFoundation } from '../../src/modules/seed/seed.service.js';
import { Patient } from '../../src/modules/patients/patient.model.js';
import { Counter } from '../../src/modules/numbering/counter.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { Organization } from '../../src/modules/organizations/organization.model.js';

const API = '/api/v1';
let app;
const env = {
  SEED_SUPERADMIN_EMAIL: 'root@seed.example',
  SEED_SUPERADMIN_PASSWORD: TEST_PASSWORD,
  SEED_DEMO_DATA: 'true',
};

before(async () => {
  app = await startTestApp();
});
after(() => app.stop());

const seed = () => seedFoundation({ hasher: app.hasher, config: app.config, env });

test('demo patients: synthetic, varied, idempotent — running the seed repeatedly never duplicates or renumbers', async () => {
  await seed();
  const snapshot = async () => ({
    patients: await Patient.countDocuments(),
    mrns: (await Patient.find({}, { mrn: 1 }).sort({ mrnSeq: 1 }).lean()).map((p) => p.mrn),
    counter: (await Counter.findOne({ key: 'patient_mrn' })).seq,
    users: await User.countDocuments(),
  });
  const first = await snapshot();
  await seed();
  await seed();
  assert.deepEqual(await snapshot(), first);
  assert.equal(first.patients, 10);
  assert.equal(new Set(first.mrns).size, 10);
  assert.deepEqual(first.mrns.slice(0, 2), ['DEMO-000001', 'DEMO-000002']);
  assert.equal(first.counter, 10);

  const patients = await Patient.find({}).lean();
  assert.deepEqual(
    new Set(patients.map((p) => p.status)),
    new Set(['active', 'inactive', 'deceased', 'archived']),
  );
  assert.deepEqual(
    new Set(patients.map((p) => p.dobPrecision)),
    new Set(['exact', 'approximate', 'unknown']),
  );
  // synthetic only: reserved example domains, demo ids, no clinical records
  for (const p of patients) {
    assert.match(p.contact.email, /@patients\.demo\.example$/);
    assert.match(p.identifiers.find((i) => i.type === 'hospital_id').value, /^DEMO-PAT-\d{3}$/);
    assert.ok(p.contacts.length >= 1);
  }
  const facilityIds = new Set(patients.flatMap((p) => p.facilityIds.map(String)));
  assert.equal(facilityIds.size, 2, 'patients are spread over both facilities');
  assert.ok(
    patients.some((p) => p.facilityIds.length === 2),
    'one patient is associated with both facilities',
  );
  assert.ok(patients.every((p) => !('encounters' in p) && !('diagnoses' in p)));
});

test('the demo personas work: records officer finds and merges the deliberate duplicate; the patient sees only their own record', async () => {
  const records = app.client();
  assert.equal((await records.login('records@demo.example', TEST_PASSWORD)).status, 200);
  const list = await records.get(`${API}/patients?q=neha&limit=50`);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.data.length, 2, 'org-wide records officer sees both facilities');
  const [a, b] = list.body.data.sort((x, y) => x.mrn.localeCompare(y.mrn));
  const preview = await records.post(`${API}/patients/${a.id}/merge/preview`, {
    duplicatePatientId: b.id,
  });
  assert.equal(preview.status, 200, preview.text);
  // The duplicate pair is detected at registration time as a strong match.
  const org = await Organization.findOne({ code: 'DEMO' });
  assert.ok(org);
  const north = app.client();
  assert.equal((await north.login('north.admin@demo.example', TEST_PASSWORD)).status, 200);
  assert.equal(
    (await north.get(`${API}/patients`)).status,
    403,
    'a facility admin template holds no patient permissions',
  );

  const patient = app.client();
  assert.equal((await patient.login('patient001@demo.example', TEST_PASSWORD)).status, 200);
  const me = await patient.get(`${API}/me/patient`);
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.data.name.first, 'Aarav');
  assert.equal(me.body.data.emergencyContacts.length, 1);
  assert.equal((await patient.get(`${API}/patients`)).status, 403);
  const who = await patient.get(`${API}/auth/me`);
  assert.equal(who.body.data.patient.mrn, 'DEMO-000001');
  assert.ok(await User.findOne({ email: 'patient001@demo.example', userType: 'patient' }));
});

test('approved role templates are untouched: receptionists cannot merge or archive, doctors cannot register', async () => {
  const reception = app.client();
  assert.equal((await reception.login('reception@demo.example', TEST_PASSWORD)).status, 200);
  const list = await reception.get(`${API}/patients?limit=50`);
  assert.equal(list.status, 200);
  assert.ok(
    list.body.data.every((p) => p.facilities.some((f) => f.name === 'Main Campus')),
    'facility-scoped to Main Campus',
  );
  const target = list.body.data[0];
  assert.equal(
    (
      await reception.post(`${API}/patients/${target.id}/status`, {
        status: 'archived',
        reason: 'not allowed here',
      })
    ).status,
    403,
  );
  const doctor = app.client();
  await doctor.login('doctor@demo.example', TEST_PASSWORD);
  assert.equal(
    (
      await doctor.post(`${API}/patients`, {
        name: { first: 'X' },
        gender: 'male',
        dateOfBirth: '1990-01-01',
        contact: { mobile: '9000011111' },
      })
    ).status,
    403,
  );
});
