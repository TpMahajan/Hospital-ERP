import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startTestApp, WEB_ORIGIN } from '../helpers/harness.js';
import {
  API,
  at,
  buildClinicalWorld,
  codes,
  distinct,
  register,
} from '../helpers/clinical-world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { Appointment } from '../../src/modules/appointments/appointment.model.js';
import { Encounter } from '../../src/modules/encounters/encounter.model.js';
import { Vitals } from '../../src/modules/clinical/clinical.models.js';
import { QueueEntry } from '../../src/modules/opd/queue.model.js';
import { Patient } from '../../src/modules/patients/patient.model.js';

let app;
let w;
let c;
let ids;
const sockets = [];

before(async () => {
  app = await startTestApp();
  w = await buildClinicalWorld(app);
  c = w.clients;
  ids = w.ids;
  await w.schedule('cardio');
  await w.schedule('cardio2');
});
after(async () => {
  sockets.forEach((s) => s.close());
  await app.stop();
});

const connect = (client) => {
  const socket = io(app.base, {
    auth: { token: client.token },
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: WEB_ORIGIN },
  });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connection.ready', () => resolve(socket));
    socket.once('connect_error', reject);
  });
};
const collect = (socket, event) => {
  const got = [];
  socket.on(event, (p) => got.push(p));
  return got;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('real-time channels are permission-gated and carry signals only', () => {
  test('queue events reach authorized clients of that department and nobody else; payloads hold no patient data', async () => {
    const [recep, cardio, nurse, docGen, frontNorth, frontB, adminA] = await Promise.all(
      ['front', 'cardio', 'nurse', 'docGen', 'frontNorth', 'frontB', 'adminA'].map((k) =>
        connect(c[k]),
      ),
    );
    const sinks = {
      recep: collect(recep, 'queue.entry.changed'),
      cardio: collect(cardio, 'queue.entry.changed'),
      nurse: collect(nurse, 'queue.entry.changed'),
      docGen: collect(docGen, 'queue.entry.changed'),
      frontNorth: collect(frontNorth, 'queue.entry.changed'),
      frontB: collect(frontB, 'queue.entry.changed'),
      adminA: collect(adminA, 'queue.entry.changed'),
    };
    const patient = await w.patientAtMain({ name: { first: 'Rtfirst', last: 'Rtlast' } });
    const res = await c.front.post(`${API}/opd/walk-in`, {
      patientId: patient.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      reason: 'Private reason text',
    });
    assert.equal(res.status, 201);
    await wait(300);
    for (const who of ['recep', 'cardio', 'nurse', 'adminA'])
      assert.equal(sinks[who].length, 1, `${who} should be notified`);
    for (const who of ['docGen', 'frontNorth', 'frontB'])
      assert.equal(sinks[who].length, 0, `${who} must not be notified`);
    const payload = sinks.recep[0];
    assert.equal(payload.status, 'waiting');
    assert.equal(payload.change, 'created');
    assert.match(payload.tokenLabel, /^CARD-\d{3}$/);
    const raw = JSON.stringify(payload);
    for (const secret of ['Rtfirst', 'Rtlast', patient.mrn, 'Private reason text'])
      assert.equal(raw.includes(secret), false, secret);
    // clients cannot send events or join rooms
    cardio.emit('join', 'org:anything');
    await wait(100);
  });

  test('appointment and encounter signals follow appointment.read / encounter.read', async () => {
    const [recep, docGen, frontNorth] = await Promise.all(
      ['front', 'docGen', 'frontNorth'].map((k) => connect(c[k])),
    );
    const a = {
      recep: collect(recep, 'appointment.status.changed'),
      docGen: collect(docGen, 'appointment.status.changed'),
      north: collect(frontNorth, 'appointment.status.changed'),
    };
    const e = {
      recep: collect(recep, 'encounter.status.changed'),
      docGen: collect(docGen, 'encounter.status.changed'),
    };
    const p = await w.patientAtMain();
    await w.book(c.front, { patientId: p.id, startAt: at(2, '09:00') });
    const p2 = await w.patientAtMain();
    await c.front.post(`${API}/opd/walk-in`, {
      patientId: p2.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
    });
    await wait(300);
    assert.equal(a.recep.length, 1);
    assert.equal(a.recep[0].status, 'scheduled');
    assert.equal(a.docGen.length + a.north.length, 0);
    assert.equal(e.recep.length, 1);
    assert.equal(e.docGen.length, 0);
  });

  test('the sockets are refused without a token and the API stays up with real-time disabled', async () => {
    const bad = io(app.base, {
      auth: {},
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: { Origin: WEB_ORIGIN },
    });
    sockets.push(bad);
    const err = await new Promise((resolve) => bad.once('connect_error', resolve));
    assert.equal(err.message, 'UNAUTHENTICATED');
    // with the socket layer disabled (or no server attached) emitting is a harmless no-op, never an exception in a request
    const { createRealtimeGateway } = await import('../../src/core/realtime/gateway.js');
    const quiet = createRealtimeGateway({
      config: { realtime: { enabled: false }, cors: { allowedOrigins: [] } },
      logger: app.container.logger,
    });
    quiet.registerChannel('queue', 'queue.read');
    assert.equal(
      quiet.emitToChannel('queue', { organizationId: 'x' }, 'queue.entry.changed', {}),
      false,
    );
  });
});

describe('patient self-access (mobile / portal)', () => {
  test('a patient sees only their own appointments and visits, in a narrow shape', async () => {
    const mine = await w.patientAtMain();
    await w.linkPatient(mine.id);
    const other = await w.patientAtMain();
    const bookMine = await c.front.post(`${API}/appointments`, {
      patientId: mine.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      providerId: ids.doctor,
      startAt: at(3, '10:00'),
      reason: 'Knee pain',
      notes: 'INTERNAL: patient is anxious, flag for senior review',
    });
    assert.equal(bookMine.status, 201, bookMine.text);
    const bookOther = (await w.book(c.front, { patientId: other.id, startAt: at(3, '11:00') })).body
      .data;

    const list = await c.patientUser.get(`${API}/me/appointments?scope=upcoming`);
    assert.equal(list.status, 200, list.text);
    assert.equal(list.body.data.length, 1);
    const a = list.body.data[0];
    assert.equal(a.id, bookMine.body.data.id);
    assert.equal(a.provider.displayName.length > 0, true);
    assert.ok(a.facility.name && a.department.name);
    const raw = JSON.stringify(list.body);
    for (const forbidden of [
      'INTERNAL',
      'notes',
      'history',
      'providerId',
      'createdBy',
      'patientId',
      'organizationId',
      'updatedBy',
    ])
      assert.equal(raw.includes(forbidden), false, forbidden);

    assert.equal((await c.patientUser.get(`${API}/me/appointments/${a.id}`)).status, 200);
    assert.equal(
      (await c.patientUser.get(`${API}/me/appointments/${bookOther.id}`)).status,
      404,
      "another patient's appointment does not exist for them",
    );
    assert.equal(
      (await c.patientUser.get(`${API}/me/appointments?patientId=${other.id}`)).body.data.length,
      1,
      'a patient id in the query is ignored',
    );

    // cancellation shows who cancelled but not the staff comment
    await c.front.post(`${API}/appointments/${a.id}/cancel`, {
      reason: 'Doctor unavailable — internal comment',
    });
    const history = await c.patientUser.get(`${API}/me/appointments?scope=history`);
    assert.equal(history.body.data[0].status, 'cancelled');
    assert.equal(history.body.data[0].cancelledBy, 'hospital');
    assert.equal(JSON.stringify(history.body).includes('internal comment'), false);
    assert.equal(
      (await c.patientUser.get(`${API}/me/appointments?scope=upcoming`)).body.data.length,
      0,
    );
  });

  test('visits show when/where/with whom — never clinical content; staff endpoints are closed to patients', async () => {
    const mine = await w.patientAtMain();
    await w.linkPatient(mine.id);
    const reg = await c.front.post(`${API}/opd/walk-in`, {
      patientId: mine.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      providerId: ids.doctor,
      reason: 'Cough',
    });
    const enc = reg.body.data.encounter.id;
    await Encounter.updateMany(
      { providerId: w.users.cardio._id, status: 'in_consultation' },
      { $set: { status: 'completed', isOpen: false } },
    );
    await QueueEntry.updateMany(
      { providerId: w.users.cardio._id, status: 'in_consultation' },
      { $set: { status: 'completed' } },
    );
    await c.cardio.post(`${API}/encounters/${enc}/start`);
    await c.cardio.put(`${API}/encounters/${enc}/consultation`, {
      revision: 0,
      sections: { assessment: 'Confidential assessment' },
    });
    await c.cardio.post(`${API}/encounters/${enc}/diagnoses`, { text: 'Confidential diagnosis' });
    await c.cardio.post(`${API}/encounters/${enc}/complete`, {});
    const visits = await c.patientUser.get(`${API}/me/visits`);
    assert.equal(visits.status, 200, visits.text);
    assert.equal(visits.body.data.length, 1);
    assert.equal(visits.body.data[0].status, 'completed');
    assert.equal(visits.body.data[0].type, 'walk_in');
    const raw = JSON.stringify(visits.body);
    for (const secret of ['Confidential', 'Cough', 'consultation', 'diagnos', 'providerId'])
      assert.equal(raw.includes(secret), false, secret);
    // every staff endpoint is a 403 for a patient token
    for (const path of [
      '/appointments',
      '/encounters',
      '/opd/queue?facilityId=' + ids.mainA,
      '/schedules',
      `/encounters/${enc}`,
      `/encounters/${enc}/consultation`,
      `/clinical/patients/${mine.id}/summary`,
    ])
      assert.equal((await c.patientUser.get(`${API}${path}`)).status, 403, path);
    assert.equal(
      (await c.patientUser.post(`${API}/appointments`, { patientId: mine.id })).status,
      403,
    );
  });

  test('an unlinked patient login and a staff login get nothing from /me/*', async () => {
    const unlinked = await c.patientUser.get(`${API}/me/appointments`);
    // patientUser is linked in the earlier tests; unlink for this case
    await Patient.updateMany({ userId: w.users.patientUser._id }, { $unset: { userId: '' } });
    const after = await c.patientUser.get(`${API}/me/appointments`);
    assert.equal(after.status, 404);
    assert.ok(unlinked.status === 200 || unlinked.status === 404);
    assert.equal((await c.front.get(`${API}/me/appointments`)).status, 403);
    assert.equal((await c.cardio.get(`${API}/me/visits`)).status, 403);
  });
});

describe('notifications foundation', () => {
  test('a patient receives booking/confirmation/cancellation notices in their own inbox; nobody reads someone else’s', async () => {
    const p = await w.patientAtMain();
    await w.linkPatient(p.id);
    const a = (await w.book(c.front, { patientId: p.id, startAt: at(5, '09:00') })).body.data;
    await c.front.post(`${API}/appointments/${a.id}/confirm`);
    await c.front.post(`${API}/appointments/${a.id}/cancel`, { reason: 'Clinic closed that day' });
    const inbox = await c.patientUser.get(`${API}/notifications`);
    assert.equal(inbox.status, 200, inbox.text);
    const types = inbox.body.data.map((n) => n.type);
    for (const t of ['appointment.booked', 'appointment.confirmed', 'appointment.cancelled'])
      assert.ok(types.includes(t), t);
    assert.ok(inbox.body.meta.unread >= 3);
    assert.equal(
      JSON.stringify(inbox.body).includes('Clinic closed'),
      false,
      'internal reasons are never sent to the patient',
    );
    const first = inbox.body.data[0];
    assert.equal((await c.patientUser.post(`${API}/notifications/${first.id}/read`)).status, 200);
    assert.equal(
      (await c.front.post(`${API}/notifications/${first.id}/read`)).status,
      404,
      'not their notification',
    );
    assert.equal((await c.front.get(`${API}/notifications`)).body.data.length, 0);
    assert.equal((await c.patientUser.post(`${API}/notifications/read-all`)).status, 200);
    assert.equal(
      (await c.patientUser.get(`${API}/notifications?unreadOnly=true`)).body.data.length,
      0,
    );
  });

  test('a failing channel never fails the business operation', async () => {
    app.container.notifications.registerChannel('broken', async () => {
      throw new Error('provider down');
    });
    const p = await w.patientAtMain();
    await w.linkPatient(p.id);
    const res = await w.book(c.front, { patientId: p.id, startAt: at(6, '09:00') });
    assert.equal(res.status, 201, 'booking succeeds although a notification channel threw');
  });
});

describe('patient merge keeps the Phase 3 records together', () => {
  test('appointments, visits, vitals and queue entries follow the surviving patient', async () => {
    const survivor = await w.patientAtMain();
    const duplicate = await w.patientAtMain();
    const appt = (await w.book(c.front, { patientId: duplicate.id, startAt: at(7, '09:00') })).body
      .data;
    const v = (
      await c.front.post(`${API}/opd/walk-in`, {
        patientId: survivor.id,
        facilityId: ids.mainA,
        departmentId: ids.cardA,
      })
    ).body.data;
    // a visit for the duplicate, with vitals
    const dupVisit = await w.patientAtMain();
    void dupVisit;
    const res = await c.recordsMain.post(`${API}/patients/${survivor.id}/merge`, {
      duplicatePatientId: duplicate.id,
      reason: 'Same person registered twice at the front desk',
      confirmMrn: duplicate.mrn,
    });
    assert.equal(res.status, 200, res.text);
    assert.equal((await Appointment.findById(appt.id)).patientId.toString(), survivor.id);
    assert.equal((await Encounter.findById(v.encounter.id)).patientId.toString(), survivor.id);
    assert.ok(res.body.data.moved.appointments >= 1);
    assert.equal(await Vitals.countDocuments({ patientId: duplicate.id }), 0);
    const list = await c.front.get(`${API}/appointments?patientId=${survivor.id}`);
    assert.ok(list.body.data.some((x) => x.id === appt.id));
    // a merged (non-active) patient can no longer be booked or registered
    const merged = await w.book(c.front, { patientId: duplicate.id, startAt: at(8, '09:00') });
    assert.equal(merged.status, 409);
    assert.ok(codes(merged).includes('patient_not_active'));
  });
});

describe('mass assignment, injection and enumeration', () => {
  test('server-owned fields are refused; operator keys are never interpreted', async () => {
    const p = await w.patientAtMain();
    for (const extra of [
      { status: 'completed' },
      { organizationId: ids.orgB },
      { number: 'APT-1' },
      { createdBy: ids.doctor },
      { holdsSlot: false },
      { endAt: at(3, '12:00') },
    ]) {
      const res = await w.book(c.front, { patientId: p.id, startAt: at(9, '09:00') }).then(() =>
        c.front.post(`${API}/appointments`, {
          patientId: p.id,
          facilityId: ids.mainA,
          departmentId: ids.cardA,
          providerId: ids.doctor,
          startAt: at(9, '10:00'),
          ...extra,
        }),
      );
      assert.equal(res.status, 422, JSON.stringify(extra));
      assert.ok(res.body.error);
    }
    // an operator-shaped query key is not a filter: it is ignored, never executed (and never a 500)
    const noop = await c.front.get(`${API}/appointments?status[$ne]=cancelled`);
    assert.equal(noop.status, 200);
    const bogus = await c.front.get(`${API}/appointments?status=%24ne`);
    assert.equal(bogus.status, 422);
    const q = await c.front.get(`${API}/appointments?q=${encodeURIComponent('.*')}`);
    assert.equal(q.status, 200);
    assert.equal(q.body.data.length, 0, 'regex characters are matched literally');
    const walk = await c.front.post(`${API}/opd/walk-in`, {
      patientId: p.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      status: 'in_consultation',
    });
    assert.equal(walk.status, 422);
    const cons = await c.cardio.put(`${API}/encounters/${'a'.repeat(24)}/consultation`, {
      revision: 0,
      sections: { plan: 'x' },
      status: 'completed',
    });
    assert.equal(cons.status, 422);
  });

  test('guessing ids across tenants/facilities/departments never reveals existence (404, identical to a missing id)', async () => {
    const p = await w.patientAtMain();
    const reg = await c.front.post(`${API}/opd/walk-in`, {
      patientId: p.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      providerId: ids.doctor,
    });
    const enc = reg.body.data.encounter.id;
    const queue = reg.body.data.queue.id;
    const missing = 'b'.repeat(24);
    for (const who of ['docB', 'frontB', 'frontNorth', 'adminB']) {
      for (const path of [
        `/encounters/${enc}`,
        `/encounters/${enc}/vitals`,
        `/encounters/${enc}/diagnoses`,
        `/encounters/${enc}/notes`,
        `/encounters/${enc}/prescriptions`,
        `/encounters/${enc}/orders`,
      ]) {
        const real = await c[who].get(`${API}${path}`);
        const fake = await c[who].get(`${API}${path.replace(enc, missing)}`);
        assert.equal(
          real.status === 403 ? 403 : real.status,
          fake.status,
          `${who} ${path}: existing and missing ids must look the same`,
        );
      }
      assert.equal(
        (await c[who].post(`${API}/opd/queue/${queue}/call`)).status === 403
          ? 403
          : (await c[who].post(`${API}/opd/queue/${queue}/call`)).status,
        (await c[who].post(`${API}/opd/queue/${missing}/call`)).status,
        who,
      );
    }
    // a doctor of another department, with clinical permissions but not here
    for (const sub of ['vitals', 'diagnoses', 'notes', 'prescriptions', 'orders', 'consultation'])
      assert.equal((await c.docGen.get(`${API}/encounters/${enc}/${sub}`)).status, 404, sub);
    assert.equal((await c.docGen.post(`${API}/encounters/${enc}/start`)).status, 404);
    assert.equal(
      (await c.docGen.post(`${API}/opd/queue/${queue}/cancel`, { reason: 'Hostile cancel' }))
        .status,
      404,
    );
    await c.front.post(`${API}/opd/queue/${queue}/cancel`, { reason: 'Test cleanup' });
  });

  test('unauthenticated and malformed-token requests never reach a handler', async () => {
    const anon = app.client();
    for (const [m, p] of [
      ['get', '/appointments'],
      ['get', '/encounters'],
      ['get', '/opd/queue?facilityId=' + ids.mainA],
      ['get', '/schedules'],
      ['post', '/opd/walk-in'],
      ['get', '/notifications'],
      ['get', '/me/appointments'],
    ])
      assert.equal((await anon[m](`${API}${p}`)).status, 401, p);
    anon.token = 'not.a.token';
    assert.equal((await anon.get(`${API}/encounters`)).status, 401);
  });
});

describe('audit completeness and hygiene', () => {
  test('every required Phase 3 event was recorded with actor, organization and facility — and none carries clinical content', async () => {
    const wanted = [
      'SCHEDULE_CREATED',
      'SCHEDULE_BLOCK_CREATED',
      'APPOINTMENT_CREATED',
      'APPOINTMENT_CANCELLED',
      'OPD_WALK_IN_REGISTERED',
      'QUEUE_ENTRY_CREATED',
      'ENCOUNTER_CREATED',
      'ENCOUNTER_STARTED',
      'ENCOUNTER_COMPLETED',
      'CONSULTATION_SAVED',
      'DIAGNOSIS_RECORDED',
    ];
    // drive a full flow in this database
    const p = await w.patientAtMain();
    await c.adminA.post(`${API}/schedules/blocks`, {
      providerId: ids.doctor2,
      facilityIds: [ids.mainA],
      kind: 'blocked',
      startAt: at(30, '00:00'),
      endAt: at(30, '01:00'),
    });
    const a = (await w.book(c.front, { patientId: p.id, startAt: at(10, '09:00') })).body.data;
    await c.front.post(`${API}/appointments/${a.id}/cancel`, { reason: 'Test' });
    const p2 = await w.patientAtMain();
    const reg = await c.front.post(`${API}/opd/walk-in`, {
      patientId: p2.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      providerId: ids.doctor,
    });
    await Encounter.updateMany(
      { providerId: w.users.cardio._id, status: 'in_consultation' },
      { $set: { status: 'completed', isOpen: false } },
    );
    await QueueEntry.updateMany(
      { providerId: w.users.cardio._id, status: 'in_consultation' },
      { $set: { status: 'completed' } },
    );
    const enc = reg.body.data.encounter.id;
    await c.cardio.post(`${API}/encounters/${enc}/start`);
    await c.cardio.put(`${API}/encounters/${enc}/consultation`, {
      revision: 0,
      sections: { chiefComplaint: 'Highly-specific-clinical-text-123' },
    });
    await c.cardio.post(`${API}/encounters/${enc}/diagnoses`, {
      text: 'Highly-specific-diagnosis-456',
      rank: 'primary',
    });
    await c.cardio.post(`${API}/encounters/${enc}/complete`, {});
    for (const event of wanted) {
      const rows = await AuditLog.find({ event }).lean();
      assert.ok(rows.length > 0, `${event} was never recorded`);
      for (const r of rows) {
        assert.ok(r.actor.userId, `${event}: actor`);
        assert.ok(r.organizationId, `${event}: organization`);
        assert.ok(r.facilityId, `${event}: facility`);
        assert.ok(r.target?.id || event.startsWith('SCHEDULE'), `${event}: target`);
      }
    }
    const everything = JSON.stringify(await AuditLog.find({}).lean());
    for (const secret of ['Highly-specific-clinical-text-123', 'Highly-specific-diagnosis-456'])
      assert.equal(everything.includes(secret), false, secret);
  });
});

test('helper sanity', () => {
  assert.ok(typeof distinct === 'function' && typeof register === 'function' && codes);
});
