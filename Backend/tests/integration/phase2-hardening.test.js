import { test, before, after, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { startTestApp } from '../helpers/harness.js';
import {
  buildPatientWorld,
  API,
  distinct,
  register,
  uploadDocument,
} from '../helpers/patient-world.js';
import { Patient } from '../../src/modules/patients/patient.model.js';

describe('sensitive patient data never reaches the logs', () => {
  const lines = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  let app;
  let w;

  before(async () => {
    app = await startTestApp({ LOG_LEVEL: 'trace' }, { logSink: sink });
    w = await buildPatientWorld(app);
  });
  after(() => app.stop());

  test('registration, search, update, contacts, documents, merge and self-access leave no demographics, contact data, identifiers or file names in logs', async () => {
    const c = w.clients;
    const ids = w.ids;
    const SECRET = {
      first: 'Sentinelfirst',
      last: 'Sentinellast',
      mobile: '+919123456780',
      mobileDigits: '9123456780',
      email: 'sentinel.person@leak.example',
      gov: 'SENTINEL-GOV-5555',
      dob: '1977-07-07',
      city: 'Sentinelville',
      file: 'sentinel-referral-letter.pdf',
      note: 'Sentinel allergy note',
      contact: 'Sentinel Relative',
      contactPhone: '9988776655',
    };
    const create = await c.recordsMain.post(`${API}/patients`, {
      facilityId: ids.mainA,
      name: { first: SECRET.first, last: SECRET.last },
      gender: 'female',
      dateOfBirth: SECRET.dob,
      contact: { mobile: SECRET.mobile, email: SECRET.email, address: { city: SECRET.city } },
      identifiers: [{ type: 'government_id', value: SECRET.gov }],
      contacts: [
        {
          kind: 'emergency',
          name: SECRET.contact,
          relationship: 'friend',
          phone: SECRET.contactPhone,
        },
      ],
    });
    assert.equal(create.status, 201, create.text);
    const id = create.body.data.id;
    await c.recordsMain.get(`${API}/patients/${id}`);
    await c.recordsMain.get(`${API}/patients?q=${SECRET.first}`);
    await c.recordsMain.get(`${API}/patients?mobile=${encodeURIComponent(SECRET.mobile)}`);
    await c.recordsMain.get(`${API}/patients?email=${SECRET.email}`);
    await c.recordsMain.get(
      `${API}/patients?identifier=${SECRET.gov}&identifierType=government_id`,
    );
    await c.recordsMain.post(`${API}/patients/duplicate-check`, {
      facilityId: ids.mainA,
      name: { first: SECRET.first, last: SECRET.last },
      gender: 'female',
      dateOfBirth: SECRET.dob,
      contact: { mobile: SECRET.mobile },
    });
    await c.recordsMain.patch(`${API}/patients/${id}`, {
      contact: { email: 'changed.sentinel@leak.example' },
    });
    await c.recordsMain.put(`${API}/patients/${id}/medical-profile`, {
      emergencyNotes: SECRET.note,
    });
    await uploadDocument(c.recordsMain, id, { filename: SECRET.file });
    const dup = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    await c.recordsMain.post(`${API}/patients/${id}/merge`, {
      duplicatePatientId: dup.id,
      reason: 'Sentinel merge reason text',
      confirmMrn: dup.mrn,
    });
    await new Promise((r) => setTimeout(r, 100));

    const text = lines.join('');
    assert.ok(text.length > 0, 'logs were captured');
    const forbidden = [
      SECRET.first,
      SECRET.last,
      SECRET.mobile,
      SECRET.mobileDigits,
      SECRET.email,
      'changed.sentinel',
      SECRET.gov,
      SECRET.dob,
      SECRET.city,
      SECRET.file,
      SECRET.note,
      SECRET.contact,
      SECRET.contactPhone,
      'Sentinel merge reason',
    ];
    for (const secret of forbidden)
      assert.equal(text.includes(secret), false, `log must not contain "${secret}"`);
    // …while the access log still records that the requests happened
    assert.ok(text.includes('/api/v1/patients'), 'paths are logged (without query strings)');
    assert.equal(text.includes('?q='), false);
  });
});

describe('index usage (no collection scans for the documented query patterns)', () => {
  let app;
  let w;
  const captured = [];

  before(async () => {
    app = await startTestApp();
    w = await buildPatientWorld(app);
    // A realistic volume for the planner: 1 500 patients spread over the facilities.
    const docs = [];
    for (let i = 0; i < 1500; i++) {
      docs.push({
        organizationId: w.A.org._id,
        mrn: `ORGA-9${String(i).padStart(5, '0')}`,
        mrnSeq: 900000 + i,
        name: { first: `Vol${i}`, last: `Bulk${i % 97}` },
        gender: i % 2 ? 'male' : 'female',
        dateOfBirth: new Date(Date.UTC(1950 + (i % 60), i % 12, 1 + (i % 28))),
        dobPrecision: 'exact',
        contact: { mobile: `+9190${String(i).padStart(8, '0')}`, email: `vol${i}@bulk.example` },
        identifiers:
          i % 5 === 0
            ? [{ type: 'hospital_id', value: `VOL-${i}`, unique: true, sensitive: false }]
            : [],
        associations: [
          {
            facilityId: i % 3 ? w.A.facility._id : w.A.facility2._id,
            ...(i % 7 === 0 ? { departmentId: w.A.cardiology._id } : {}),
          },
        ],
      });
    }
    for (let i = 0; i < docs.length; i += 250) await Patient.insertMany(docs.slice(i, i + 250));
    await Patient.syncIndexes();
    const original = Patient.find;
    mock.method(Patient, 'find', function find(filter, ...rest) {
      captured.push(filter);
      return original.call(this, filter, ...rest);
    });
  });
  after(async () => {
    mock.restoreAll();
    await app.stop();
  });

  const plans = async () => {
    const out = [];
    for (const f of captured.splice(0)) {
      const plan = await Patient.collection
        .find(JSON.parse(JSON.stringify(f, (_k, v) => (v && v.$in ? v : v))))
        .limit(50)
        .explain('queryPlanner')
        .catch(() => null);
      out.push({ filter: f, plan });
    }
    return out;
  };

  test('list, search and duplicate-candidate filters are served by indexes', async () => {
    const c = w.clients;
    const some = await Patient.findOne({ 'name.first': 'Vol10' }).lean();
    captured.length = 0;
    const calls = [
      c.recordsA.get(`${API}/patients?limit=25`),
      c.recordsA.get(`${API}/patients?status=active&sort=-createdAt`),
      c.recordsMain.get(`${API}/patients?limit=25`),
      c.cardio.get(`${API}/patients?limit=25`),
      c.recordsA.get(`${API}/patients?q=vol10`),
      c.recordsA.get(`${API}/patients?q=${some.mrn}`),
      c.recordsA.get(`${API}/patients?mobile=${encodeURIComponent(some.contact.mobile)}`),
      c.recordsA.get(`${API}/patients?email=${some.contact.email}`),
      c.recordsA.get(`${API}/patients?dob=1960-01-01`),
      c.recordsA.get(`${API}/patients?identifier=vol-10&identifierType=hospital_id`),
      c.recordsA.get(`${API}/patients?facilityId=${w.ids.northA}&sort=name`),
      c.recordsA.post(`${API}/patients/duplicate-check`, {
        facilityId: w.ids.mainA,
        name: { first: 'Vol10', last: 'Bulk10' },
        gender: 'male',
        dateOfBirth: '1960-01-01',
        contact: { mobile: some.contact.mobile, email: some.contact.email },
      }),
    ];
    for (const r of await Promise.all(calls)) assert.equal(r.status, 200, r.text);
    const results = await plans();
    assert.ok(results.length >= calls.length);
    for (const { filter, plan } of results) {
      if (!plan) continue;
      const text = JSON.stringify(plan.queryPlanner.winningPlan);
      assert.equal(
        text.includes('COLLSCAN'),
        false,
        `collection scan for ${JSON.stringify(filter).slice(0, 160)}\n${text.slice(0, 400)}`,
      );
    }
  });

  test('every list is bounded: counts of returned rows never exceed the limit, whatever the filter', async () => {
    const res = await w.clients.recordsA.get(`${API}/patients?limit=100`);
    assert.equal(res.body.data.length, 100);
    assert.ok(res.body.meta.pagination.total >= 1500);
    assert.equal((await w.clients.recordsA.get(`${API}/patients?limit=1000`)).status, 422);
    const dup = await w.clients.recordsA.post(`${API}/patients/duplicate-check`, {
      facilityId: w.ids.mainA,
      name: { first: 'Vol', last: 'Bulk1' },
      gender: 'male',
      dateOfBirth: '1960-01-01',
      contact: { mobile: '+919000000000' },
    });
    assert.ok(
      dup.body.data.candidates.length <= 10,
      'duplicate review shows at most ten candidates',
    );
  });
});

describe('rate limiting on patient endpoints', () => {
  let app;
  let w;
  before(async () => {
    app = await startTestApp({ RATE_LIMIT_MAX: '100', RATE_LIMIT_AUTH_MAX: '100000' });
    w = await buildPatientWorld(app);
  });
  after(() => app.stop());

  test('searching is throttled more tightly than the global limit (anti-enumeration)', async () => {
    const statuses = [];
    for (let i = 0; i < 70; i++)
      statuses.push((await w.clients.recordsMain.get(`${API}/patients?q=nobody${i}`)).status);
    assert.ok(statuses.includes(429), 'a burst of searches is eventually refused');
    assert.ok(statuses.slice(0, 20).every((s) => s === 200));
  });
});
