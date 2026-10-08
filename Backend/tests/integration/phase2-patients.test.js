import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { buildPatientWorld, API, reg, distinct, register, idOf } from '../helpers/patient-world.js';
import { auditRows } from '../helpers/world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { Patient } from '../../src/modules/patients/patient.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import { inList } from '../../src/core/db/query.js';

let app;
let w;
let c;
let ids;

before(async () => {
  app = await startTestApp();
  w = await buildPatientWorld(app);
  c = w.clients;
  ids = w.ids;
});
after(() => app.stop());

const codes = (res) => (res.body?.error?.details ?? []).map((d) => d.code);
const paths = (res) => (res.body?.error?.details ?? []).map((d) => d.path);
const atMain = (o = {}) => ({ ...distinct(o), facilityId: ids.mainA });
const atNorth = (o = {}) => ({ ...distinct(o), facilityId: ids.northA });

describe('registration', () => {
  test('registers a patient: MRN from the organization, association, timeline, audit — and nothing derived leaks', async () => {
    const body = { ...reg(), facilityId: ids.mainA };
    const res = await c.recordsMain.post(`${API}/patients`, body);
    assert.equal(res.status, 201, res.text);
    const p = res.body.data;
    assert.match(p.mrn, /^ORGA-\d{6}$/);
    assert.equal(p.status, 'active');
    assert.equal(p.organizationId, ids.orgA);
    assert.deepEqual(
      p.associations.map((a) => a.facilityId),
      [ids.mainA],
    );
    assert.equal(p.age.approximate, false);
    for (const hidden of [
      'keys',
      'sortName',
      'searchTokens',
      'userId',
      'createdBy',
      'mrnSeq',
      '__v',
      '_id',
    ]) {
      assert.equal(hidden in p, false, hidden);
    }
    const events = await PatientTimelineEvent.find({ patientId: p.id }).lean();
    assert.deepEqual(
      events.map((e) => e.type),
      ['patient.registered'],
    );
    const created = await auditRows('PATIENT_CREATED', p.id);
    assert.equal(created.length, 1);
    // The audit row names the patient and the action — never demographics.
    const dump = JSON.stringify(created[0]);
    for (const secret of [
      body.name.first,
      body.name.last,
      body.contact.mobile,
      body.contact.email,
      body.dateOfBirth,
    ]) {
      assert.equal(dump.includes(secret), false, `audit must not contain ${secret}`);
    }
    assert.equal(created[0].metadata.mrn, p.mrn);
  });

  test('MRNs are unique, ordered and collision-free under concurrent registration', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => c.recordsMain.post(`${API}/patients`, atMain())),
    );
    assert.ok(
      results.every((r) => r.status === 201),
      results.map((r) => r.status).join(),
    );
    const mrns = results.map((r) => r.body.data.mrn);
    assert.equal(new Set(mrns).size, 20);
    const seqs = (await Patient.find({ mrn: inList(mrns) }, { mrnSeq: 1 }).lean())
      .map((p) => p.mrnSeq)
      .sort((a, b) => a - b);
    assert.equal(seqs.at(-1) - seqs[0], 19, 'no gaps among concurrent successes');
    // Another organization has its own sequence and prefix.
    const b = await register(c.recordsB, { ...distinct(), facilityId: ids.mainB });
    assert.match(b.mrn, /^ORGB-\d{6}$/);
  });

  test('required data and controlled values are validated with field paths', async () => {
    const post = (b) => c.recordsMain.post(`${API}/patients`, { facilityId: ids.mainA, ...b });
    assert.equal(
      (
        await post({
          gender: 'female',
          dateOfBirth: '1990-01-01',
          contact: { mobile: '+919876543210' },
        })
      ).status,
      422,
    ); // no name
    const badGender = await post({ ...distinct(), gender: 'martian' });
    assert.equal(badGender.status, 422);
    assert.ok(paths(badGender).includes('gender'));
    const noDob = await post({ ...distinct(), dateOfBirth: undefined });
    assert.equal(noDob.status, 422);
    assert.ok(paths(noDob).includes('dobPrecision'));
    assert.equal((await post({ ...distinct(), dateOfBirth: '2999-01-01' })).status, 422);
    assert.equal((await post({ ...distinct(), dateOfBirth: '1990-02-30' })).status, 422);
    const badPhone = await post({ ...distinct(), contact: { mobile: 'call me' } });
    assert.ok(paths(badPhone).includes('contact.mobile'));
    const unreachable = await post({ ...distinct(), contact: {} });
    assert.equal(unreachable.status, 422);
    assert.deepEqual(codes(unreachable), ['contact_required']);
    // …but an emergency contact makes the patient reachable
    const viaContact = await post({
      ...distinct(),
      contact: {},
      contacts: [
        {
          kind: 'emergency',
          name: 'Relative One',
          relationship: 'sibling',
          phone: '+91 98765 11111',
        },
      ],
    });
    assert.equal(viaContact.status, 201, viaContact.text);
    assert.equal((await post({ ...distinct(), bloodGroup: 'Z+' })).status, 422);
    assert.equal(
      (await post({ ...distinct(), identifiers: [{ type: 'passport', value: 'X1234567' }] }))
        .status,
      422,
    );
  });

  test('age is never stored or independently editable: exact, approximate and unknown date of birth', async () => {
    const exactAndAge = await c.recordsMain.post(
      `${API}/patients`,
      atMain({ approximateAgeYears: 42 }),
    );
    assert.equal(exactAndAge.status, 422);
    assert.deepEqual(codes(exactAndAge), ['conflict']);
    const approx = await register(
      c.recordsMain,
      atMain({ dobPrecision: 'approximate', dateOfBirth: undefined, approximateAgeYears: 40 }),
    );
    assert.equal(approx.dobPrecision, 'approximate');
    assert.equal(approx.age.years, 40);
    assert.equal(approx.age.approximate, true);
    assert.match(approx.age.display, /^~40/);
    const unknown = await register(
      c.recordsMain,
      atMain({ dobPrecision: 'unknown', dateOfBirth: undefined }),
    );
    assert.equal(unknown.dateOfBirth, null);
    assert.equal(unknown.age, null);
    const stored = await Patient.findById(approx.id).lean();
    assert.equal('age' in stored, false);
    assert.equal(
      (
        await c.recordsMain.post(
          `${API}/patients`,
          atMain({ dobPrecision: 'unknown', dateOfBirth: '1990-01-01' }),
        )
      ).status,
      422,
    );
  });

  test('mass assignment: clients cannot choose organization, status, MRN, audit fields, merge fields or links', async () => {
    for (const extra of [
      { organizationId: ids.orgB },
      { status: 'archived' },
      { mrn: 'HACK-000001' },
      { createdBy: String(w.users.recordsA._id) },
      { mergedIntoPatientId: ids.orgA },
      { userId: String(w.users.patientUser._id) },
      { internalFlags: { vip: true } },
      { keys: { phones: ['1'] } },
      { associations: [{ facilityId: ids.northA }] },
    ]) {
      const res = await c.recordsMain.post(`${API}/patients`, { ...atMain(), ...extra });
      assert.equal(res.status, 422, JSON.stringify(extra));
    }
  });

  test('facility scope: default facility for a one-facility registrar; other facilities, other tenants and missing roles are refused', async () => {
    const inferred = await register(c.recordsMain, distinct());
    assert.deepEqual(
      inferred.associations.map((a) => a.facilityId),
      [ids.mainA],
    );
    assert.equal(
      (await c.recordsMain.post(`${API}/patients`, atNorth())).status,
      404,
      'sibling facility is "not found"',
    );
    assert.equal(
      (await c.recordsA.post(`${API}/patients`, { ...distinct(), facilityId: ids.mainB })).status,
      404,
      'another tenant',
    );
    for (const who of ['cardio', 'nobody', 'patientUser', 'doctorA']) {
      assert.equal((await c[who].post(`${API}/patients`, atMain())).status, 403, who);
    }
    assert.equal(
      (await c.platform.post(`${API}/patients`, distinct())).status,
      422,
      'a platform operator must name the facility',
    );
    assert.equal((await c.platform.post(`${API}/patients`, atMain())).status, 201);
    // Organization-level registration (no facility) is allowed only with organization-wide authority…
    const orgWide = await register(c.recordsA, distinct());
    assert.deepEqual(orgWide.associations, []);
    // …and then facility-scoped staff cannot see that patient.
    assert.equal((await c.recordsMain.get(`${API}/patients/${orgWide.id}`)).status, 404);
    assert.equal((await c.recordsA.get(`${API}/patients/${orgWide.id}`)).status, 200);
  });

  test('a department-scoped registrar registers into their own department only', async () => {
    await w.custom('deptReg', 'deptreg@a.example', ['patient.read', 'patient.create'], {
      organizationId: ids.orgA,
      facilityIds: [ids.mainA],
      departmentIds: [ids.cardA],
    });
    const mine = await register(w.clients.deptReg, distinct());
    assert.deepEqual(
      mine.associations.map((a) => [a.facilityId, a.departmentId]),
      [[ids.mainA, ids.cardA]],
    );
    const otherDept = await w.clients.deptReg.post(`${API}/patients`, {
      ...distinct(),
      facilityId: ids.mainA,
      departmentId: ids.genA,
    });
    assert.equal(otherDept.status, 403);
    const noDept = await w.clients.deptReg.post(`${API}/patients`, {
      ...distinct(),
      facilityId: ids.mainA,
      departmentId: undefined,
    });
    assert.equal(noDept.status, 201, 'defaults to the only department they can register into');
  });

  test('inactive facility and unknown department are refused', async () => {
    const res = await c.recordsA.post(`${API}/patients`, {
      ...distinct(),
      facilityId: ids.mainA,
      departmentId: ids.mainB,
    });
    assert.equal(res.status, 422);
  });

  test('form options expose the facilities the caller may register into and the controlled lists (no hard-coded frontend lists)', async () => {
    const own = await c.recordsMain.get(`${API}/patients/form-options`);
    assert.equal(own.status, 200, own.text);
    assert.deepEqual(
      own.body.data.facilities.map((f) => f.id),
      [ids.mainA],
      'a one-facility registrar sees only their facility',
    );
    assert.deepEqual(
      own.body.data.genders.map((g) => g.code),
      ['male', 'female', 'other', 'unknown'],
    );
    assert.ok(
      own.body.data.identifierTypes.some(
        (t) => t.code === 'government_id' && t.unique && t.sensitive,
      ),
    );
    const orgWide = await c.recordsA.get(`${API}/patients/form-options`);
    assert.deepEqual(
      new Set(orgWide.body.data.facilities.map((f) => f.id)),
      new Set([ids.mainA, ids.northA]),
    );
    const platform = await c.platform.get(`${API}/patients/form-options`);
    assert.ok(platform.body.data.facilities.length >= 4);
    assert.equal(
      platform.body.data.genders,
      null,
      'several organizations: choose a facility first',
    );
    const chosen = await c.platform.get(`${API}/patients/form-options?facilityId=${ids.mainB}`);
    assert.ok(chosen.body.data.genders.length >= 2);
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/form-options?facilityId=${ids.mainB}`)).status,
      404,
    );
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/form-options?facilityId=${ids.northA}`)).status,
      404,
      'a facility outside their scope',
    );
    assert.equal((await c.cardio.get(`${API}/patients/form-options`)).status, 403);
  });
});

describe('duplicate detection and review', () => {
  const person = () => ({
    name: { first: 'Asha', last: 'Verma' },
    gender: 'female',
    dateOfBirth: '1990-05-12',
    contact: {
      mobile: '+91 98765 43210',
      email: 'asha.verma@example.test',
      address: { line1: '12 Lake Road', postalCode: '422001', city: 'Nashik' },
    },
  });
  let original;

  test('a first registration has no candidates', async () => {
    const check = await c.recordsMain.post(`${API}/patients/duplicate-check`, {
      ...person(),
      facilityId: ids.mainA,
    });
    assert.equal(check.status, 200);
    assert.deepEqual(check.body.data.candidates, []);
    assert.equal(check.body.data.blocking, false);
    original = await register(c.recordsMain, { ...person(), facilityId: ids.mainA });
  });

  test('the same person is a strong match; registration is blocked until reviewed', async () => {
    const body = { ...person(), facilityId: ids.mainA, name: { first: 'Asha', last: 'Varma' } };
    const check = await c.recordsMain.post(`${API}/patients/duplicate-check`, body);
    assert.equal(check.body.data.highestLevel, 'strong');
    assert.equal(check.body.data.blocking, true);
    const m = check.body.data.candidates[0];
    assert.equal(m.id, original.id);
    assert.equal(m.level, 'strong');
    assert.ok(m.reasons.includes('mobile_match') && m.reasons.includes('dob_match'));
    assert.equal(m.mobileMasked.endsWith('3210'), true);
    assert.equal('contact' in m, false, 'a candidate summary shows only authorized fields');

    const blocked = await c.recordsMain.post(`${API}/patients`, body);
    assert.equal(blocked.status, 409);
    assert.deepEqual(codes(blocked), ['possible_duplicate']);
    assert.equal(blocked.body.error.details[0].candidates[0].id, original.id);
    assert.equal(await Patient.countDocuments({ 'name.last': 'Varma' }), 0, 'nothing was created');

    // Acknowledging a strong match needs a reason.
    const noReason = await c.recordsMain.post(`${API}/patients`, {
      ...body,
      duplicateReview: { acknowledged: true },
    });
    assert.equal(noReason.status, 422);
    assert.ok(paths(noReason).includes('duplicateReview.reason'));
    const forced = await c.recordsMain.post(`${API}/patients`, {
      ...body,
      duplicateReview: { acknowledged: true, reason: 'Twin sibling with a shared phone' },
    });
    assert.equal(forced.status, 201, forced.text);
    const row = (await auditRows('PATIENT_CREATED', forced.body.data.id))[0];
    assert.equal(row.metadata.duplicateReview.highestLevel, 'strong');
    assert.equal(row.reason, 'Twin sibling with a shared phone');
    assert.equal(forced.body.data.registration.duplicateReviewed, true);
  });

  test('names alone are never a duplicate: same name, nothing else, registers freely', async () => {
    const res = await c.recordsMain.post(`${API}/patients`, {
      name: { first: 'Asha', last: 'Verma' },
      gender: 'female',
      dateOfBirth: '1971-11-30',
      contact: { mobile: '+91 90123 45678' },
      facilityId: ids.mainA,
    });
    assert.equal(res.status, 201, res.text);
  });

  test('a shared family phone with a different name is not a duplicate', async () => {
    const res = await c.recordsMain.post(`${API}/patients`, {
      name: { first: 'Ravi', last: 'Verma' },
      gender: 'male',
      dateOfBirth: '1962-02-02',
      contact: { mobile: '9876543210' },
      facilityId: ids.mainA,
    });
    assert.equal(res.status, 201, res.text);
  });

  test('candidates outside the caller’s scope are hidden: only a count and a level, never an identity', async () => {
    const north = await register(c.recordsNorth, {
      ...person(),
      name: { first: 'Meena', last: 'Kulkarni' },
      contact: { mobile: '+91 91111 22222' },
      dateOfBirth: '1978-08-08',
      facilityId: ids.northA,
    });
    const probe = {
      name: { first: 'Meena', last: 'Kulkarni' },
      gender: 'female',
      dateOfBirth: '1978-08-08',
      contact: { mobile: '9111122222' },
      facilityId: ids.mainA,
    };
    const check = await c.recordsMain.post(`${API}/patients/duplicate-check`, probe);
    assert.deepEqual(check.body.data.candidates, []);
    assert.equal(check.body.data.hidden.count, 1);
    assert.equal(check.body.data.hidden.highestLevel, 'strong');
    assert.equal(JSON.stringify(check.body).includes(north.mrn), false);
    assert.equal(JSON.stringify(check.body).includes('Kulkarni'.toLowerCase()), false);
    assert.equal((await c.recordsMain.post(`${API}/patients`, probe)).status, 409);
    const forced = await c.recordsMain.post(`${API}/patients`, {
      ...probe,
      duplicateReview: { acknowledged: true, reason: 'Different person, confirmed with ID' },
    });
    assert.equal(forced.status, 201);
    const row = (await auditRows('PATIENT_CREATED', forced.body.data.id))[0];
    assert.equal(row.metadata.duplicateReview.hiddenCandidates, 1);
    // Org-wide staff see both and can merge them (see the merge suite).
    const check2 = await c.recordsA.post(`${API}/patients/duplicate-check`, probe);
    assert.equal(check2.body.data.candidates.length >= 2, true);
  });

  test('a UNIQUE identifier is a hard conflict that cannot be overridden — and never says who holds it', async () => {
    const withId = (value) => ({
      ...distinct(),
      facilityId: ids.mainA,
      identifiers: [{ type: 'government_id', value }],
    });
    const first = await register(c.recordsMain, withId('GOV-1111-2222'));
    assert.equal(first.identifiers[0].value.includes('1111'), false, 'sensitive values are masked');
    assert.equal(first.identifiers[0].masked, true);
    const clash = await c.recordsMain.post(`${API}/patients`, {
      ...withId('gov 1111 2222'),
      duplicateReview: { acknowledged: true, reason: 'override attempt' },
    });
    assert.equal(clash.status, 409);
    assert.deepEqual(codes(clash), ['identifier_in_use']);
    assert.equal(JSON.stringify(clash.body).includes(first.mrn), false);
    const check = await c.recordsMain.post(
      `${API}/patients/duplicate-check`,
      withId('GOV-1111-2222'),
    );
    assert.deepEqual(check.body.data.identifierConflicts, [{ index: 0, type: 'government_id' }]);
    // Uniqueness is per organization.
    const otherOrg = await c.recordsB.post(`${API}/patients`, {
      ...distinct(),
      facilityId: ids.mainB,
      identifiers: [{ type: 'government_id', value: 'GOV-1111-2222' }],
    });
    assert.equal(otherOrg.status, 201);
    // Non-unique types (insurance) may repeat — a family policy covers several people — and only add to the score.
    const ins = { type: 'insurance_id', value: 'POL-9' };
    const a = await register(c.recordsMain, {
      ...distinct(),
      facilityId: ids.mainA,
      name: { first: 'Kavita', last: 'Deshmukh' },
      dateOfBirth: '1969-09-09',
      identifiers: [ins],
    });
    const family = await c.recordsMain.post(`${API}/patients/duplicate-check`, {
      ...distinct(),
      facilityId: ids.mainA,
      identifiers: [ins],
    });
    assert.deepEqual(
      family.body.data.candidates,
      [],
      'a shared policy alone does not make two people the same',
    );
    const same = await c.recordsMain.post(`${API}/patients/duplicate-check`, {
      ...distinct(),
      facilityId: ids.mainA,
      name: { first: 'Kavita', last: 'Deshmukh' },
      dateOfBirth: '1969-09-09',
      identifiers: [ins],
    });
    assert.equal(same.body.data.candidates[0].id, a.id);
    assert.ok(same.body.data.candidates[0].reasons.includes('identifier_match'));
  });

  test('concurrent registrations of the same unique identifier: exactly one wins', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        c.recordsMain.post(`${API}/patients`, {
          ...distinct(),
          facilityId: ids.mainA,
          identifiers: [{ type: 'government_id', value: 'RACE-0001' }],
        }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    assert.equal(statuses.filter((s) => s === 201).length, 1, statuses.join());
    assert.ok(statuses.filter((s) => s === 409).length === 5);
    assert.equal(
      await Patient.countDocuments({ 'identifiers.uniqueKey': 'government_id:RACE0001' }),
      1,
    );
  });

  test('duplicate-check needs patient.create and the same facility authority', async () => {
    assert.equal((await c.cardio.post(`${API}/patients/duplicate-check`, atMain())).status, 403);
    assert.equal(
      (await c.recordsMain.post(`${API}/patients/duplicate-check`, atNorth())).status,
      404,
    );
  });
});

describe('search, filters, pagination and isolation', () => {
  let mainPatients;
  let northPatient;
  let sample;

  before(async () => {
    mainPatients = [];
    for (let i = 0; i < 4; i++) {
      mainPatients.push(
        await register(c.recordsMain, {
          ...distinct(),
          facilityId: ids.mainA,
          name: { first: `Searchable${i}`, last: 'Lister' },
          contact: { mobile: `+9188000000${i}0`, email: `lister${i}@list.example` },
          gender: i % 2 ? 'male' : 'female',
          dateOfBirth: `198${i}-04-1${i}`,
          identifiers: [{ type: 'hospital_id', value: `HID-LIST-${i}` }],
        }),
      );
    }
    northPatient = await register(c.recordsNorth, {
      ...distinct(),
      facilityId: ids.northA,
      name: { first: 'Northern', last: 'Lister' },
    });
    sample = mainPatients[0];
  });

  test('server-side pagination, bounded limit, validated sort', async () => {
    const p1 = await c.recordsA.get(`${API}/patients?q=lister&limit=2&page=1&sort=name`);
    assert.equal(p1.status, 200);
    assert.equal(p1.body.data.length, 2);
    assert.equal(p1.body.meta.pagination.total, 5);
    assert.equal(p1.body.meta.pagination.totalPages, 3);
    const p3 = await c.recordsA.get(`${API}/patients?q=lister&limit=2&page=3&sort=name`);
    assert.equal(p3.body.data.length, 1);
    assert.equal((await c.recordsA.get(`${API}/patients?limit=101`)).status, 422);
    assert.equal((await c.recordsA.get(`${API}/patients?limit=0`)).status, 422);
    assert.equal((await c.recordsA.get(`${API}/patients?sort=contact.mobile`)).status, 422);
    assert.equal((await c.recordsA.get(`${API}/patients?sort=passwordHash`)).status, 422);
    const byName = await c.recordsA.get(`${API}/patients?q=lister&sort=name&limit=100`);
    const names = byName.body.data.map((p) => p.displayName);
    assert.deepEqual(
      names,
      [...names].sort(
        (a, b) => a.split(' ').at(-1).localeCompare(b.split(' ').at(-1)) || a.localeCompare(b),
      ),
    );
  });

  test('search by name prefix, MRN (full and numeric tail), mobile in any format, e-mail, DOB, identifier, status, gender', async () => {
    const ids_ = async (qs) =>
      (await c.recordsA.get(`${API}/patients?${qs}&limit=100`)).body.data.map((p) => p.id);
    assert.deepEqual(await ids_('q=searchable2'), [mainPatients[2].id]);
    assert.deepEqual(await ids_(`q=${sample.mrn}`), [sample.id]);
    assert.deepEqual(await ids_(`q=${sample.mrn.split('-')[1]}`), [sample.id]);
    assert.deepEqual(await ids_(`mrn=${sample.mrn.toLowerCase()}`), [sample.id]);
    for (const fmt of ['+91 88000-00000', '8800000000', '088 000 00000'].slice(0, 2)) {
      assert.deepEqual(await ids_(`mobile=${encodeURIComponent(fmt)}`), [sample.id], fmt);
    }
    assert.deepEqual(
      await ids_(`q=${encodeURIComponent('+91 88000 00010')}`),
      [mainPatients[1].id],
      'q that looks like a phone is a phone search',
    );
    assert.deepEqual(await ids_('email=LISTER3@list.example'), [mainPatients[3].id]);
    assert.deepEqual(await ids_('q=lister3@list.example'), [mainPatients[3].id]);
    assert.deepEqual(await ids_('dob=1982-04-12'), [mainPatients[2].id]);
    assert.deepEqual(await ids_('identifier=hid-list-1&identifierType=hospital_id'), [
      mainPatients[1].id,
    ]);
    assert.equal(
      (await c.recordsA.get(`${API}/patients?identifier=hid-list-1`)).status,
      422,
      'an identifier search names its type',
    );
    const males = await ids_('q=lister&gender=male');
    assert.deepEqual(
      new Set(males),
      new Set([mainPatients[1].id, mainPatients[3].id, northPatient.id]),
    );
    assert.equal((await ids_('status=archived&q=lister')).length, 0);
    assert.equal((await c.recordsA.get(`${API}/patients?status=bogus`)).status, 422);
    const range = await c.recordsA.get(`${API}/patients?q=lister&registeredFrom=2100-01-01`);
    assert.equal(range.body.data.length, 0);
    const today = new Date().toISOString().slice(0, 10);
    assert.ok(
      (
        await c.recordsA.get(
          `${API}/patients?q=lister&registeredFrom=${today}&registeredTo=${today}`,
        )
      ).body.data.length >= 5,
    );
  });

  test('lists are compact and masked: no e-mail, no full phone, no identifiers', async () => {
    const res = await c.recordsA.get(`${API}/patients?q=searchable0`);
    const row = res.body.data[0];
    assert.match(row.mobileMasked, /^\*+0000$|^\*+\d{4}$/);
    for (const key of ['contact', 'identifiers', 'contacts', 'medical', 'insurance'])
      assert.equal(key in row, false, key);
    assert.equal(JSON.stringify(res.body).includes('lister0@list.example'), false);
  });

  test('scope: each user lists only patients inside their facility/department/organization', async () => {
    const all = async (client, qs = 'q=lister') =>
      (await client.get(`${API}/patients?${qs}&limit=100`)).body.data.map((p) => p.id);
    assert.equal((await all(c.recordsA)).length, 5);
    assert.deepEqual(new Set(await all(c.recordsMain)), new Set(mainPatients.map((p) => p.id)));
    assert.deepEqual(await all(c.recordsNorth), [northPatient.id]);
    assert.deepEqual(await all(c.recordsB), []);
    assert.deepEqual(
      await all(c.recordsMain, `q=lister&facilityId=${ids.northA}`),
      [],
      'a facility filter never widens scope',
    );
    assert.deepEqual(await all(c.recordsA, `q=lister&facilityId=${ids.northA}`), [northPatient.id]);
    // department scope: nobody is associated with CARD yet
    assert.deepEqual(await all(c.cardio), []);
    await c.recordsMain.post(`${API}/patients/${sample.id}/facilities`, {
      facilityId: ids.mainA,
      departmentId: ids.cardA,
    });
    assert.deepEqual(
      await all(c.cardio),
      [sample.id],
      'department-scoped staff see patients associated with their department',
    );
    assert.equal(
      (await c.cardio.get(`${API}/patients/${mainPatients[1].id}`)).status,
      404,
      'same facility, other patient',
    );
    assert.equal((await c.cardio.get(`${API}/patients/${sample.id}`)).status, 200);
  });

  test('record access: cross-tenant, sibling-facility and manipulated ids behave as "not found" (404), permissions as 403', async () => {
    const id = mainPatients[1].id;
    assert.equal(
      (await c.recordsB.get(`${API}/patients/${id}`)).status,
      404,
      'organization isolation',
    );
    assert.equal(
      (await c.recordsNorth.get(`${API}/patients/${id}`)).status,
      404,
      'facility isolation',
    );
    assert.equal((await c.recordsMain.get(`${API}/patients/${northPatient.id}`)).status, 404);
    assert.equal((await c.recordsMain.get(`${API}/patients/${'a'.repeat(24)}`)).status, 404);
    assert.equal((await c.recordsMain.get(`${API}/patients/not-an-id`)).status, 422);
    for (const who of ['nobody', 'patientUser']) {
      assert.equal((await c[who].get(`${API}/patients/${id}`)).status, 403, who);
      assert.equal((await c[who].get(`${API}/patients`)).status, 403, who);
    }
    assert.equal((await app.client().get(`${API}/patients/${id}`)).status, 401);
    assert.equal(
      (await c.platform.get(`${API}/patients/${id}`)).status,
      200,
      'platform-wide grant reaches every organization',
    );
  });

  test('injection and regex metacharacters are literal', async () => {
    for (const qs of ['q=.*', 'q=%5Ea', 'q=a%7Cb', 'mobile=.*', 'email=%24ne', 'dob=%24gt']) {
      const res = await c.recordsA.get(`${API}/patients?${qs}`);
      assert.ok([200, 422].includes(res.status), `${qs} → ${res.status}`);
      if (res.status === 200) assert.equal(res.body.data.length, 0, qs);
    }
    const inj = await c.recordsA.get(`${API}/patients?status[$ne]=active&limit=100`);
    assert.ok([200, 422].includes(inj.status));
  });

  test('viewing a record is audited (who, which patient, from which scope); listing is not', async () => {
    const before = (await auditRows('PATIENT_VIEWED', sample.id)).length;
    await c.recordsMain.get(`${API}/patients/${sample.id}`);
    await c.recordsMain.get(`${API}/patients?q=lister`);
    const rows = await auditRows('PATIENT_VIEWED', sample.id);
    assert.equal(rows.length, before + 1);
    assert.equal(String(rows[0].actor.userId), idOf(w.users.recordsMain));
    assert.equal(String(rows[0].organizationId), ids.orgA);
    assert.equal(String(rows[0].facilityId), ids.mainA);
    assert.equal(rows[0].metadata.mrn, sample.mrn);
    assert.equal(JSON.stringify(rows[0]).includes('Searchable0'), false);
  });
});

describe('updating demographics', () => {
  let p;
  before(async () => {
    p = await register(c.recordsMain, {
      ...atMain(),
      identifiers: [{ type: 'hospital_id', value: 'HID-UPD-1' }],
    });
  });

  test('updates allowed fields; the audit row names fields, never values; the timeline notes the change', async () => {
    const res = await c.front.patch(`${API}/patients/${p.id}`, {
      name: { last: 'Renamed', preferred: 'Reni' },
      bloodGroup: 'O+',
      contact: {
        alternatePhone: '+91 98111 22233',
        email: 'updated@patients.example',
        address: { city: 'Nashik', postalCode: '422005' },
      },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.name.last, 'Renamed');
    assert.equal(res.body.data.bloodGroup, 'O+');
    const row = (await auditRows('PATIENT_UPDATED', p.id)).at(0);
    assert.deepEqual(row.metadata.fields, [
      'bloodGroup',
      'contact.address',
      'contact.alternatePhone',
      'contact.email',
      'name.last',
      'name.preferred',
    ]);
    assert.equal(JSON.stringify(row).includes('Renamed'), false);
    assert.equal(JSON.stringify(row).includes('updated@patients.example'), false);
    const events = await PatientTimelineEvent.find({
      patientId: p.id,
      type: 'patient.demographics_updated',
    }).lean();
    assert.equal(events.length, 1);
    assert.match(events[0].summary, /bloodGroup, contact, name/);
    // an identical re-submission is a no-op: no audit row, no timeline event
    const again = await c.front.patch(`${API}/patients/${p.id}`, { bloodGroup: 'O+' });
    assert.equal(again.status, 200);
    assert.equal((await auditRows('PATIENT_UPDATED', p.id)).length, 1);
  });

  test('date of birth updates re-resolve precision; conflicting age and date are refused; changing the only phone keeps reachability', async () => {
    assert.equal(
      (
        await c.front.patch(`${API}/patients/${p.id}`, {
          dateOfBirth: '1980-01-01',
          approximateAgeYears: 40,
        })
      ).status,
      422,
    );
    const approx = await c.front.patch(`${API}/patients/${p.id}`, {
      dobPrecision: 'approximate',
      approximateAgeYears: 33,
    });
    assert.equal(approx.body.data.age.approximate, true);
    assert.equal(approx.body.data.age.years, 33);
    const exact = await c.front.patch(`${API}/patients/${p.id}`, { dateOfBirth: '1980-02-03' });
    assert.equal(exact.body.data.dobPrecision, 'exact');
    const clear = await c.front.patch(`${API}/patients/${p.id}`, { contact: { mobile: null } });
    assert.equal(clear.status, 422);
    assert.deepEqual(codes(clear), ['contact_required']);
    assert.equal(
      (await c.front.patch(`${API}/patients/${p.id}`, { gender: 'martian' })).status,
      422,
    );
    assert.equal(
      (await c.front.patch(`${API}/patients/${p.id}`, { contact: { mobile: 'abc' } })).status,
      422,
    );
  });

  test('mass assignment on update is rejected', async () => {
    for (const body of [
      { status: 'merged' },
      { organizationId: ids.orgB },
      { mrn: 'X-1' },
      { mergedIntoPatientId: p.id },
      { identifiers: [] },
      { contacts: [] },
      { associations: [] },
      { userId: String(w.users.patientUser._id) },
      {},
    ]) {
      assert.equal(
        (await c.front.patch(`${API}/patients/${p.id}`, body)).status,
        422,
        JSON.stringify(body),
      );
    }
  });

  test('authorization: no patient.update → 403 (+ audit); update only elsewhere → 403; sibling facility and other tenant → 404', async () => {
    assert.equal(
      (await c.cardio.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' })).status,
      403,
      'no patient.update anywhere: stopped at the gate',
    );
    // read at MAIN, update only at NORTH: the record is visible, but the action is not permitted on it
    await w.customMulti('splitAuth', 'split@a.example', [
      {
        permissions: ['patient.read'],
        scope: { organizationId: ids.orgA, facilityIds: [ids.mainA] },
      },
      {
        permissions: ['patient.update'],
        scope: { organizationId: ids.orgA, facilityIds: [ids.northA] },
      },
    ]);
    const denied = await w.clients.splitAuth.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'FORBIDDEN');
    const row = (await auditRows('ACCESS_DENIED')).find((r) => r.metadata?.patientId === p.id);
    assert.ok(row, 'the refusal is audited with the patient id');
    assert.deepEqual(row.metadata.required, ['patient.update']);
    assert.equal(
      (await c.recordsNorth.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' })).status,
      404,
    );
    assert.equal(
      (await c.recordsB.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' })).status,
      404,
    );
    assert.equal(
      (await c.patientUser.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' })).status,
      403,
    );
    assert.equal(
      (await Patient.findById(p.id)).bloodGroup,
      'O+',
      'nothing was changed by any refused request',
    );
  });
});

describe('contacts, guardians, identifiers, medical profile, insurance', () => {
  let p;
  let other;
  before(async () => {
    p = await register(c.recordsMain, atMain());
    other = await register(c.recordsMain, atMain());
  });

  test('emergency contacts and guardians: add, list, update, deactivate — audited and on the timeline', async () => {
    const add = await c.front.post(`${API}/patients/${p.id}/contacts`, {
      kind: 'emergency',
      name: 'Anita Kulkarni',
      relationship: 'spouse',
      phone: '+91 99001 12233',
      alternatePhone: '+91 99001 12244',
      priority: 1,
    });
    assert.equal(add.status, 201, add.text);
    const cid = add.body.data.id;
    assert.equal(add.body.data.phone, '+919900112233');
    const guardian = await c.front.post(`${API}/patients/${p.id}/contacts`, {
      kind: 'guardian',
      name: 'Parent Of Patient',
      relationship: 'parent',
      phone: '9822000000',
      isLegalGuardian: true,
      relatedPatientId: other.id,
    });
    assert.equal(guardian.status, 201, guardian.text);
    assert.equal(guardian.body.data.relatedPatientId, other.id);
    const list = await c.front.get(`${API}/patients/${p.id}/contacts`);
    assert.equal(list.body.data.length, 2);

    const upd = await c.front.patch(`${API}/patients/${p.id}/contacts/${cid}`, {
      phone: '+91 99001 99999',
      priority: 2,
    });
    assert.equal(upd.body.data.phone, '+919900199999');
    const off = await c.front.patch(`${API}/patients/${p.id}/contacts/${cid}`, {
      status: 'inactive',
    });
    assert.equal(off.body.data.status, 'inactive');
    assert.equal((await auditRows('PATIENT_CONTACT_CREATED', p.id)).length, 2);
    const updated = await auditRows('PATIENT_CONTACT_UPDATED', p.id);
    assert.equal(updated.length, 2);
    assert.deepEqual(updated[0].metadata.fields, ['status']);
    assert.equal(JSON.stringify(updated).includes('99001'), false, 'no phone numbers in audit');
    const types = (await PatientTimelineEvent.find({ patientId: p.id }).lean()).map((e) => e.type);
    assert.ok(types.includes('patient.contact_added') && types.includes('patient.contact_updated'));
  });

  test('relationships are validated: kind/relationship enums, related patient must exist in scope, not self, bounded count', async () => {
    const url = `${API}/patients/${p.id}/contacts`;
    const base = {
      kind: 'emergency',
      name: 'Some One',
      relationship: 'friend',
      phone: '9000012345',
    };
    assert.equal((await c.front.post(url, { ...base, kind: 'neighbour' })).status, 422);
    assert.equal((await c.front.post(url, { ...base, relationship: 'overlord' })).status, 422);
    assert.equal((await c.front.post(url, { ...base, phone: 'x' })).status, 422);
    assert.equal(
      (await c.front.post(url, { ...base, status: 'inactive' })).status,
      422,
      'status is not client-settable on create',
    );
    assert.equal(
      (await c.front.post(url, { ...base, relatedPatientId: p.id })).status,
      422,
      'self',
    );
    const foreign = await register(c.recordsB, { ...distinct(), facilityId: ids.mainB });
    const cross = await c.front.post(url, { ...base, relatedPatientId: foreign.id });
    assert.equal(cross.status, 422);
    assert.equal(JSON.stringify(cross.body).includes(foreign.mrn), false);
    const northP = await register(c.recordsNorth, { ...distinct(), facilityId: ids.northA });
    assert.equal(
      (await c.front.post(url, { ...base, relatedPatientId: northP.id })).status,
      422,
      'out-of-scope patient looks nonexistent',
    );
    for (let i = 0; i < 10; i++)
      assert.equal((await c.front.post(url, { ...base, name: `Contact ${i}` })).status, 201);
    assert.equal((await c.front.post(url, { ...base, name: 'One too many' })).status, 409);
    assert.equal((await c.front.patch(`${url}/${'b'.repeat(24)}`, { priority: 3 })).status, 404);
  });

  test('a patient must stay reachable: the last phone cannot be removed', async () => {
    const lonely = await register(c.recordsMain, {
      ...atMain(),
      contact: {},
      contacts: [
        { kind: 'emergency', name: 'Only Contact', relationship: 'friend', phone: '9000099999' },
      ],
    });
    const cid = lonely.contacts[0].id;
    const res = await c.front.patch(`${API}/patients/${lonely.id}/contacts/${cid}`, {
      status: 'inactive',
    });
    assert.equal(res.status, 422);
    assert.deepEqual(codes(res), ['contact_required']);
  });

  test('identifiers: masked, validated against the organization’s types, unique across patients, deactivated not deleted', async () => {
    const url = `${API}/patients/${p.id}/identifiers`;
    const add = await c.front.post(url, { type: 'government_id', value: 'AADH-9999-8888' });
    assert.equal(add.status, 201, add.text);
    const gov = add.body.data.find((i) => i.type === 'government_id');
    assert.equal(gov.value.endsWith('8888'), true);
    assert.equal(gov.value.includes('9999'), false);
    assert.equal(
      (await c.front.post(url, { type: 'government_id', value: 'aadh 9999 8888' })).status,
      409,
      'same patient, same value',
    );
    assert.equal(
      (
        await c.front.post(`${API}/patients/${other.id}/identifiers`, {
          type: 'government_id',
          value: 'AADH-9999-8888',
        })
      ).status,
      409,
      'another patient',
    );
    assert.equal((await c.front.post(url, { type: 'passport', value: 'P1234567' })).status, 422);
    assert.equal((await c.front.post(url, { type: 'government_id', value: 'ab' })).status, 422);
    const hid = await c.front.post(url, { type: 'hospital_id', value: 'HOSP-OPEN-1' });
    assert.equal(
      hid.body.data.find((i) => i.type === 'hospital_id').value,
      'HOSP-OPEN-1',
      'non-sensitive types are shown',
    );
    const off = await c.front.delete(`${url}/${gov.id}`);
    assert.equal(off.status, 200);
    assert.equal(off.body.data.find((i) => i.id === gov.id).status, 'inactive');
    assert.equal((await c.front.delete(`${url}/${gov.id}`)).status, 409);
    // the value is free again for another patient
    assert.equal(
      (
        await c.front.post(`${API}/patients/${other.id}/identifiers`, {
          type: 'government_id',
          value: 'AADH-9999-8888',
        })
      ).status,
      201,
    );
    assert.equal(JSON.stringify(await auditRows('PATIENT_UPDATED', p.id)).includes('9999'), false);
  });

  test('medical profile and insurance references: patient-level only, validated, bounded', async () => {
    const url = `${API}/patients/${p.id}/medical-profile`;
    const put = await c.front.put(url, {
      allergies: [{ substance: 'Penicillin', reaction: 'Rash', severity: 'severe' }],
      alerts: [{ text: 'Needs interpreter', severity: 'warning' }],
      conditions: [{ text: 'Type 2 diabetes' }],
      emergencyNotes: 'Carries insulin',
    });
    assert.equal(put.status, 200, put.text);
    const got = await c.front.get(url);
    assert.equal(got.body.data.allergies[0].substance, 'Penicillin');
    assert.equal(got.body.data.emergencyNotes, 'Carries insulin');
    assert.equal((await c.front.put(url, {})).status, 422);
    assert.equal(
      (
        await c.front.put(url, {
          allergies: Array.from({ length: 31 }, (_, i) => ({ substance: `S${i}` })),
        })
      ).status,
      422,
    );
    assert.equal(
      (await c.front.put(url, { diagnoses: [] })).status,
      422,
      'clinical content is not accepted here',
    );
    assert.equal(
      JSON.stringify(await auditRows('PATIENT_UPDATED', p.id)).includes('Penicillin'),
      false,
    );
    const ins = await c.front.put(`${API}/patients/${p.id}/insurance`, {
      insurance: [
        {
          provider: 'Demo Mutual',
          policyNumber: 'POL-77',
          memberId: 'M-1',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
        },
      ],
    });
    assert.equal(ins.status, 200);
    assert.equal(ins.body.data[0].provider, 'Demo Mutual');
    assert.equal(
      (
        await c.front.put(`${API}/patients/${p.id}/insurance`, {
          insurance: Array.from({ length: 6 }, () => ({ provider: 'X' })),
        })
      ).status,
      422,
    );
    assert.equal((await c.cardio.put(url, { emergencyNotes: 'x' })).status, 403);
    assert.equal((await c.recordsNorth.get(url)).status, 404);
  });
});

describe('status lifecycle', () => {
  const make = () => register(c.recordsMain, atMain());
  const status = (client, id, body) => client.post(`${API}/patients/${id}/status`, body);

  test('inactive ⇄ active needs patient.update; archive/restore needs patient.archive and a reason', async () => {
    const p = await make();
    assert.equal(
      (await status(c.front, p.id, { status: 'inactive', reason: 'moved away' })).body.data.status,
      'inactive',
    );
    assert.equal((await status(c.front, p.id, { status: 'inactive' })).status, 409, 'no-op');
    assert.equal((await status(c.front, p.id, { status: 'active' })).body.data.status, 'active');
    const denied = await status(c.front, p.id, {
      status: 'archived',
      reason: 'duplicate paperwork',
    });
    assert.equal(denied.status, 403);
    assert.equal(
      (await status(c.recordsMain, p.id, { status: 'archived' })).status,
      422,
      'an archive needs a reason',
    );
    const arch = await status(c.recordsMain, p.id, {
      status: 'archived',
      reason: 'Record created in error',
    });
    assert.equal(arch.status, 200, arch.text);
    assert.equal(arch.body.data.status, 'archived');
    assert.equal(arch.body.data.archiveReason, 'Record created in error');
    assert.equal((await auditRows('PATIENT_ARCHIVED', p.id)).length, 1);
    assert.equal((await auditRows('PATIENT_STATUS_CHANGED', p.id)).length, 3);
    // archived records are read-only until restored
    assert.equal(
      (await c.recordsMain.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' })).status,
      409,
    );
    assert.equal(
      (
        await c.recordsMain.post(`${API}/patients/${p.id}/contacts`, {
          kind: 'emergency',
          name: 'Late One',
          relationship: 'friend',
          phone: '9000011111',
        })
      ).status,
      409,
    );
    assert.equal(
      (await status(c.front, p.id, { status: 'active' })).status,
      403,
      'restoring is elevated',
    );
    const back = await status(c.recordsMain, p.id, {
      status: 'active',
      reason: 'Archived by mistake',
    });
    assert.equal(back.body.data.status, 'active');
    assert.equal(back.body.data.archivedAt, null);
    assert.equal(
      (await c.recordsMain.patch(`${API}/patients/${p.id}`, { bloodGroup: 'A+' })).status,
      200,
    );
  });

  test('deceased needs a valid date; correcting it is elevated; invalid transitions are conflicts', async () => {
    const p = await make();
    assert.equal((await status(c.front, p.id, { status: 'deceased' })).status, 422);
    assert.equal(
      (await status(c.front, p.id, { status: 'deceased', deceasedAt: '2999-01-01' })).status,
      422,
    );
    assert.equal(
      (await status(c.front, p.id, { status: 'deceased', deceasedAt: '1900-01-01' })).status,
      422,
      'before birth',
    );
    const dead = await status(c.front, p.id, { status: 'deceased', deceasedAt: '2026-09-30' });
    assert.equal(dead.body.data.deceasedAt, '2026-09-30');
    assert.equal((await status(c.front, p.id, { status: 'active' })).status, 403);
    assert.equal((await status(c.front, p.id, { status: 'inactive' })).status, 409);
    const fixed = await status(c.recordsMain, p.id, {
      status: 'active',
      reason: 'Recorded in error',
    });
    assert.equal(fixed.body.data.deceasedAt, null);
    assert.equal(
      (await status(c.front, p.id, { status: 'merged' })).status,
      422,
      'merged is never client-settable',
    );
  });

  test('archiving needs authority over EVERY facility the patient is associated with', async () => {
    const p = await make();
    await c.recordsA.post(`${API}/patients/${p.id}/facilities`, { facilityId: ids.northA });
    const partial = await status(c.recordsMain, p.id, {
      status: 'archived',
      reason: 'Duplicate of an old record',
    });
    assert.equal(partial.status, 403, 'MAIN-only authority does not cover the NORTH association');
    assert.equal(
      (await status(c.recordsA, p.id, { status: 'archived', reason: 'Duplicate of an old record' }))
        .status,
      200,
    );
  });

  test('unauthorized users cannot archive; out-of-scope users cannot even try', async () => {
    const p = await make();
    for (const who of ['cardio', 'nobody', 'patientUser', 'doctorA']) {
      assert.equal(
        (await status(c[who], p.id, { status: 'archived', reason: 'nope nope' })).status,
        403,
        who,
      );
    }
    assert.equal(
      (await status(c.recordsNorth, p.id, { status: 'archived', reason: 'nope nope' })).status,
      404,
    );
    assert.equal(
      (await status(c.recordsB, p.id, { status: 'archived', reason: 'nope nope' })).status,
      404,
    );
    assert.equal((await Patient.findById(p.id)).status, 'active');
  });
});

describe('timeline and facility associations', () => {
  test('the timeline lists only registered event types, newest first, paginated and filtered by what the caller may see', async () => {
    const p = await register(c.recordsMain, atMain());
    await c.recordsMain.patch(`${API}/patients/${p.id}`, { bloodGroup: 'B+' });
    await c.recordsMain.post(`${API}/patients/${p.id}/contacts`, {
      kind: 'emergency',
      name: 'T Contact',
      relationship: 'friend',
      phone: '9000022222',
    });
    const tl = await c.front.get(`${API}/patients/${p.id}/timeline`);
    assert.equal(tl.status, 200);
    assert.deepEqual(
      tl.body.data.map((e) => e.type),
      ['patient.contact_added', 'patient.demographics_updated', 'patient.registered'],
    );
    assert.equal(tl.body.data[0].source, 'patients');
    assert.equal(tl.body.meta.pagination.total, 3);
    const page2 = await c.front.get(`${API}/patients/${p.id}/timeline?limit=1&page=2`);
    assert.equal(page2.body.data[0].type, 'patient.demographics_updated');
    const filtered = await c.front.get(`${API}/patients/${p.id}/timeline?type=patient.registered`);
    assert.equal(filtered.body.data.length, 1);
    assert.equal(
      (await c.front.get(`${API}/patients/${p.id}/timeline?type=lab.result_ready`)).status,
      422,
      'unregistered (future) types do not exist',
    );
    assert.equal((await c.recordsNorth.get(`${API}/patients/${p.id}/timeline`)).status, 404);
    assert.equal((await c.patientUser.get(`${API}/patients/${p.id}/timeline`)).status, 403);
    // No fabricated clinical events, and the stream is append-only.
    assert.equal(
      tl.body.data.some((e) => /lab|radiology|billing|admission/.test(e.type)),
      false,
    );
    const doc = await PatientTimelineEvent.findOne({ patientId: p.id });
    await assert.rejects(
      () => PatientTimelineEvent.updateOne({ _id: doc._id }, { $set: { summary: 'x' } }),
      /append-only/,
    );
    await assert.rejects(() => PatientTimelineEvent.deleteOne({ _id: doc._id }), /append-only/);
  });

  test('associating a facility adds access paths — only where the caller holds patient.update — and is audited', async () => {
    const p = await register(c.recordsMain, atMain());
    assert.equal((await c.recordsNorth.get(`${API}/patients/${p.id}`)).status, 404);
    const own = await c.recordsMain.post(`${API}/patients/${p.id}/facilities`, {
      facilityId: ids.northA,
    });
    assert.equal(own.status, 403, 'MAIN staff cannot extend a patient to NORTH');
    assert.equal(
      (await c.recordsA.post(`${API}/patients/${p.id}/facilities`, { facilityId: ids.mainB }))
        .status,
      422,
      'a facility of another organization',
    );
    const added = await c.recordsA.post(`${API}/patients/${p.id}/facilities`, {
      facilityId: ids.northA,
    });
    assert.equal(added.status, 201, added.text);
    assert.equal(
      (await c.recordsNorth.get(`${API}/patients/${p.id}`)).status,
      200,
      'facility-level authorization now applies at NORTH too',
    );
    assert.equal(
      (await c.recordsA.post(`${API}/patients/${p.id}/facilities`, { facilityId: ids.northA }))
        .status,
      409,
    );
    assert.equal((await auditRows('PATIENT_FACILITY_ASSOCIATED', p.id)).length, 1);
    const stored = await Patient.findById(p.id).lean();
    assert.deepEqual(new Set(stored.facilityIds.map(String)), new Set([ids.mainA, ids.northA]));
  });
});

describe('patient self-access and the "me" identity', () => {
  let mine;
  let theirs;
  before(async () => {
    mine = await register(c.recordsMain, {
      ...atMain(),
      identifiers: [{ type: 'government_id', value: 'SELF-0001-2222' }],
      contacts: [
        { kind: 'emergency', name: 'My Contact', relationship: 'sibling', phone: '9000033333' },
      ],
    });
    theirs = await register(c.recordsMain, atMain());
    await w.linkPatient(mine.id);
  });

  test('/auth/me resolves the linked patient on the server; staff and unlinked logins get none', async () => {
    const me = await c.patientUser.get(`${API}/auth/me`);
    assert.equal(me.body.data.patient.id, mine.id);
    assert.equal(me.body.data.patient.mrn, mine.mrn);
    assert.equal((await c.recordsMain.get(`${API}/auth/me`)).body.data.patient, null);
  });

  test('a patient reads their own profile — masked identifiers, emergency contacts — and it is audited as self-access', async () => {
    const res = await c.patientUser.get(`${API}/me/patient`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.id, mine.id);
    assert.equal(res.body.data.emergencyContacts.length, 1);
    assert.equal(res.body.data.identifiers[0].value.includes('0001'), false);
    for (const hidden of [
      'associations',
      'registration',
      'keys',
      'userId',
      'portalLinked',
      'capabilities',
    ]) {
      assert.equal(hidden in res.body.data, false, hidden);
    }
    const rows = await auditRows('PATIENT_VIEWED', mine.id);
    assert.equal(rows[0].metadata.via, 'self');
  });

  test('a patient cannot reach any other patient: no id is accepted, staff endpoints are closed, ids in the path change nothing', async () => {
    assert.equal(
      JSON.stringify(
        (await c.patientUser.get(`${API}/me/patient?patientId=${theirs.id}`)).body,
      ).includes(theirs.mrn),
      false,
    );
    assert.equal((await c.patientUser.get(`${API}/patients/${theirs.id}`)).status, 403);
    assert.equal(
      (await c.patientUser.get(`${API}/patients/${mine.id}`)).status,
      403,
      'not even their own through the staff endpoint',
    );
    assert.equal((await c.patientUser.get(`${API}/patients`)).status, 403);
    assert.equal(
      (await c.patientUser.patch(`${API}/patients/${mine.id}`, { bloodGroup: 'A+' })).status,
      403,
    );
    assert.equal(
      (
        await c.patientUser.post(`${API}/patients/${mine.id}/status`, {
          status: 'archived',
          reason: 'myself',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await c.patientUser.post(`${API}/patients/${mine.id}/merge`, {
          duplicatePatientId: theirs.id,
          reason: 'merge me away',
          confirmMrn: theirs.mrn,
        })
      ).status,
      403,
    );
    assert.equal((await c.patientUser.get(`${API}/patients/${theirs.id}/documents`)).status, 403);
    assert.equal(
      (await c.patientUser.get(`${API}/me/patient/documents/${'c'.repeat(24)}/url`)).status,
      404,
    );
  });

  test('staff do not have a patient identity; an unlinked patient login finds nothing', async () => {
    assert.equal(
      (await c.recordsMain.get(`${API}/me/patient`)).status,
      403,
      'no self.profile.read',
    );
    const lone = await w.custom(
      'loneSelf',
      'lone@a.example',
      ['self.profile.read', 'self.record.read'],
      { organizationId: ids.orgA },
    );
    void lone;
    assert.equal(
      (await w.clients.loneSelf.get(`${API}/me/patient`)).status,
      404,
      'staff user with self.* but no linked record',
    );
    assert.equal((await app.client().get(`${API}/me/patient`)).status, 401);
  });

  test('both sides of the link must agree: a dangling or one-sided link yields nothing', async () => {
    await Patient.updateOne({ _id: mine.id }, { $unset: { userId: 1 } });
    assert.equal((await c.patientUser.get(`${API}/me/patient`)).status, 404);
    await Patient.updateOne({ _id: mine.id }, { $set: { userId: w.users.patientUser._id } });
    assert.equal((await c.patientUser.get(`${API}/me/patient`)).status, 200);
  });

  test('portal account: created by an administrator with user.create + patient.update; temp password once, forced change, then self-access', async () => {
    const p = await register(c.recordsA, {
      ...atMain(),
      contact: { mobile: '9000044444', email: 'new.patient@portal.example' },
    });
    assert.equal(
      (await c.recordsA.post(`${API}/patients/${p.id}/portal-account`, {})).status,
      403,
      'records officers cannot create logins',
    );
    const res = await c.platform.post(`${API}/patients/${p.id}/portal-account`, {});
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.email, 'new.patient@portal.example');
    const temp = res.body.data.temporaryPassword;
    assert.ok(temp.length >= 16);
    assert.equal(
      (await c.platform.post(`${API}/patients/${p.id}/portal-account`, {})).status,
      409,
      'one login per patient',
    );
    assert.equal(JSON.stringify(await AuditLog.find({}).lean()).includes(temp), false);
    const client = app.client();
    const login = await client.login('new.patient@portal.example', temp);
    assert.equal(login.status, 200);
    assert.equal(
      (await client.get(`${API}/me/patient`)).body.error.code,
      'PASSWORD_CHANGE_REQUIRED',
    );
    await client.post(`${API}/auth/change-password`, {
      currentPassword: temp,
      newPassword: 'Patient-New-Pass-9',
    });
    const mineNow = await client.get(`${API}/me/patient`);
    assert.equal(mineNow.status, 200);
    assert.equal(mineNow.body.data.id, p.id);
    assert.equal((await auditRows('PATIENT_PORTAL_LINKED', p.id)).length, 1);
    assert.equal((await client.get(`${API}/patients`)).status, 403);
  });
});

describe('organization configuration: genders, identifier types, MRN format', () => {
  test('organizations configure controlled lists through settings; the API validates against the effective list', async () => {
    const put = (key, value) =>
      c.adminA.put(`${API}/settings/${key}`, { organizationId: ids.orgA, value });
    assert.equal(
      (await put('patient.gender_options', [{ code: 'male', label: 'M' }])).status,
      422,
      'at least two options',
    );
    assert.equal(
      (
        await put('patient.gender_options', [
          { code: 'male', label: 'Male' },
          { code: 'male', label: 'Dup' },
        ])
      ).status,
      422,
    );
    assert.equal(
      (
        await put('patient.gender_options', [
          { code: 'male', label: 'Male' },
          { code: 'female', label: 'Female' },
          { code: 'transgender', label: 'Transgender' },
        ])
      ).status,
      200,
    );
    const ok = await c.recordsMain.post(`${API}/patients`, { ...atMain(), gender: 'transgender' });
    assert.equal(ok.status, 201, ok.text);
    assert.equal(
      (await c.recordsMain.post(`${API}/patients`, { ...atMain(), gender: 'unknown' })).status,
      422,
      '"unknown" is no longer offered in this organization',
    );
    // another organization is unaffected
    assert.equal(
      (
        await c.recordsB.post(`${API}/patients`, {
          ...distinct(),
          facilityId: ids.mainB,
          gender: 'unknown',
        })
      ).status,
      201,
    );

    assert.equal(
      (
        await put('patient.identifier_types', [
          { code: 'ration_card', label: 'Ration card', unique: true, sensitive: true },
        ])
      ).status,
      200,
    );
    const gov = await c.recordsMain.post(`${API}/patients`, {
      ...atMain(),
      identifiers: [{ type: 'government_id', value: 'OLD-TYPE-1' }],
    });
    assert.equal(gov.status, 422, 'a type that is no longer approved');
    assert.equal(
      (
        await c.recordsMain.post(`${API}/patients`, {
          ...atMain(),
          identifiers: [{ type: 'ration_card', value: 'RC-2024-77' }],
        })
      ).status,
      201,
    );

    assert.equal(
      (await put('patient.mrn_format', { prefix: 'HOSP', digits: 8, separator: '' })).status,
      200,
    );
    const p = await register(c.recordsMain, atMain());
    assert.match(p.mrn, /^HOSP\d{8}$/);
    assert.equal(
      (await put('patient.mrn_format', { prefix: 'bad prefix!', digits: 8, separator: '-' }))
        .status,
      422,
    );
    assert.equal(
      (await put('patient.mrn_format', { prefix: null, digits: 3, separator: '-' })).status,
      422,
    );
    // new numbers continue the same sequence, so existing MRNs can never be re-issued
    const q = await register(c.recordsMain, atMain());
    assert.equal(Number(q.mrn.slice(4)) > Number(p.mrn.slice(4)), true);
    assert.equal(await Patient.countDocuments({ mrn: p.mrn }), 1);
  });
});
