import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startTestApp, WEB_ORIGIN } from '../helpers/harness.js';
import { API, at, buildClinicalWorld, codes, dayStr } from '../helpers/clinical-world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';

/**
 * The Phase 3 outpatient journey, role by role, through the real HTTP API and the real socket (no direct database
 * writes except housekeeping noted inline):
 *
 *   administrator configured the schedule → reception books (and a rival loses the slot) → confirms → the patient sees it
 *   → on the day reception checks the patient in → the live queue signals reception → nurse triage vitals → doctor starts,
 *   documents, diagnoses, prescribes, orders, completes → the patient sees the visit but nothing clinical → the timeline
 *   and the audit trail tell the story, without clinical text → every role that must not see the record is refused.
 */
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
  await w.schedule('cardio'); // the administrator (adminA) creates the provider's schedule through the API
});
after(async () => {
  sockets.forEach((s) => s.close());
  await app.stop();
});

const SECRET_TEXT = [
  'Viral fever with chills',
  'Paracetamol 500',
  'Rest and fluids',
  'Wound dressing round',
];

test('outpatient journey: appointment → check-in → queue → consultation → completion, as every role sees it', async () => {
  // ---- the patient (registered by records) and her portal login
  const patient = await w.patientAtMain();
  await w.linkPatient(patient.id);

  // ---- RECEPTION books a slot for tomorrow; a rival loses the same slot (server-side double-booking guard)
  const startAt = at(1, '10:00');
  const [booked, rival] = await Promise.all([
    w.book(c.front, { patientId: patient.id, startAt, reason: 'Fever for two days' }),
    w.book(c.front, { patientId: (await w.patientAtMain()).id, startAt }),
  ]);
  const winner = [booked, rival].find((r) => r.status === 201);
  const loser = [booked, rival].find((r) => r.status === 409);
  assert.ok(winner && loser, 'exactly one booking wins');
  assert.ok(codes(loser).includes('slot_taken'));
  // make sure the appointment under test is the one for our patient
  const mine =
    booked.status === 201
      ? booked.body.data
      : (await w.book(c.front, { patientId: patient.id, startAt: at(1, '10:15') })).body.data;
  assert.equal(mine.status, 'scheduled');
  assert.equal((await c.front.post(`${API}/appointments/${mine.id}/confirm`)).status, 200);

  // ---- the PATIENT sees her own confirmed appointment, with no staff-only fields
  const upcoming = await c.patientUser.get(`${API}/me/appointments?scope=upcoming`);
  assert.equal(upcoming.status, 200, upcoming.text);
  const seen = upcoming.body.data.find((a) => a.id === mine.id);
  assert.equal(seen.status, 'confirmed');
  assert.equal(JSON.stringify(upcoming.body).includes('internalNotes'), false);

  // ---- ON THE DAY: reception checks in (today's appointment) while a reception socket listens
  const todayAppt = await w.todayAppointment(patient.id);
  const socket = io(app.base, {
    auth: { token: c.front.token },
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: WEB_ORIGIN },
  });
  sockets.push(socket);
  const signals = [];
  socket.on('queue.entry.changed', (p) => signals.push(p));
  await new Promise((resolve) => socket.once('connection.ready', resolve));

  const checkIn = await c.front.post(`${API}/appointments/${todayAppt._id}/check-in`, {
    priority: 'routine',
  });
  assert.equal(checkIn.status, 201, checkIn.text);
  const { encounter, queue } = checkIn.body.data;
  assert.equal(queue.status, 'waiting');
  // the same appointment cannot be checked in twice
  assert.equal(
    (await c.front.post(`${API}/appointments/${todayAppt._id}/check-in`, {})).status,
    409,
  );

  // the live queue: the signal arrives without any polling and carries no patient data
  for (let i = 0; i < 40 && signals.length === 0; i += 1)
    await new Promise((r) => setTimeout(r, 25));
  assert.ok(signals.length >= 1, 'reception received a queue signal');
  assert.equal(
    JSON.stringify(signals).includes(patient.mrn),
    false,
    'signals carry ids/status only',
  );
  const board = await c.front.get(
    `${API}/opd/queue?facilityId=${ids.mainA}&departmentId=${ids.cardA}`,
  );
  assert.ok(board.body.data.items.some((i) => i.id === queue.id && i.status === 'waiting'));

  // ---- NURSE records triage vitals; reception cannot
  const vit = await c.nurse.post(`${API}/encounters/${encounter.id}/vitals`, {
    heartRate: 88,
    temperatureC: 38.4,
  });
  assert.equal(vit.status, 201, vit.text);
  assert.equal(
    (await c.front.post(`${API}/encounters/${encounter.id}/vitals`, { heartRate: 80 })).status,
    403,
  );

  // ---- DOCTOR: housekeeping (one consultation at a time) is not needed on a fresh provider; start, document, complete
  const start = await c.cardio.post(`${API}/encounters/${encounter.id}/start`);
  assert.equal(start.status, 200, start.text);
  const saved = await c.cardio.put(`${API}/encounters/${encounter.id}/consultation`, {
    revision: 0,
    sections: { chiefComplaint: 'Fever for two days', plan: 'Rest and fluids' },
  });
  assert.equal(saved.status, 200, saved.text);
  const dx = await c.cardio.post(`${API}/encounters/${encounter.id}/diagnoses`, {
    text: 'Viral fever with chills',
    rank: 'primary',
  });
  assert.equal(dx.status, 201, dx.text);
  const rx = await c.cardio.post(`${API}/encounters/${encounter.id}/prescriptions`, {
    items: [{ medicationName: 'Paracetamol 500', dosage: '500 mg', frequency: 'TDS' }],
  });
  assert.equal(rx.status, 201, rx.text);
  assert.equal(
    (await c.cardio.post(`${API}/clinical/prescriptions/${rx.body.data.id}/issue`, { revision: 0 }))
      .status,
    200,
  );
  assert.equal(
    (
      await c.cardio.post(`${API}/encounters/${encounter.id}/orders`, {
        type: 'lab',
        description: 'CBC panel',
      })
    ).status,
    201,
  );
  // other doctors/nurses cannot complete this visit; the assigned doctor can
  assert.equal(
    (await c.cardio2.post(`${API}/encounters/${encounter.id}/complete`, {})).status,
    403,
  );
  assert.equal((await c.nurse.post(`${API}/encounters/${encounter.id}/complete`, {})).status, 403);
  const done = await c.cardio.post(`${API}/encounters/${encounter.id}/complete`, {});
  assert.equal(done.status, 200, done.text);

  // ---- the PATIENT sees the visit in her history — and nothing clinical, and no staff screens
  const visits = await c.patientUser.get(`${API}/me/visits`);
  assert.equal(visits.status, 200, visits.text);
  assert.ok(visits.body.data.length >= 1);
  for (const t of SECRET_TEXT)
    assert.equal(JSON.stringify(visits.body).includes(t), false, `patient visit list leaks "${t}"`);
  for (const path of [
    `/encounters/${encounter.id}`,
    `/clinical/patients/${patient.id}/summary`,
    `/encounters/${encounter.id}/diagnoses`,
    `/opd/queue?facilityId=${ids.mainA}`,
  ]) {
    const res = await c.patientUser.get(`${API}${path}`);
    assert.ok(
      [403, 404].includes(res.status),
      `${path} must be refused for a patient (${res.status})`,
    );
  }

  // ---- TIMELINE: the whole story, each event only for those who may see it
  const kinds = (await PatientTimelineEvent.find({ patientId: patient.id }).lean()).map(
    (e) => e.type,
  );
  for (const t of [
    'appointment.booked',
    'opd.checked_in',
    'queue.token_issued',
    'encounter.opened',
    'encounter.started',
    'vitals.recorded',
    'diagnosis.recorded',
    'prescription.issued',
    'clinical_order.requested',
    'encounter.completed',
  ])
    assert.ok(kinds.includes(t), `timeline is missing ${t}`);
  const frontTimeline = (await c.front.get(`${API}/patients/${patient.id}/timeline?limit=50`)).body
    .data;
  assert.equal(
    frontTimeline.some((e) => e.type === 'diagnosis.recorded'),
    false,
  );

  // ---- AUDIT: the corresponding events exist; no clinical text anywhere in the trail
  const events = new Set((await AuditLog.find({}).lean()).map((r) => r.event));
  for (const e of [
    'APPOINTMENT_CREATED',
    'APPOINTMENT_CONFIRMED',
    'OPD_CHECKED_IN',
    'QUEUE_ENTRY_CREATED',
    'ENCOUNTER_CREATED',
  ])
    assert.ok(events.has(e), `audit is missing ${e}`);
  const everything = JSON.stringify(await AuditLog.find({}).lean());
  for (const t of [...SECRET_TEXT, 'Fever for two days'])
    assert.equal(everything.includes(t), false, `audit leaks "${t}"`);

  // ---- BOUNDARIES: other facility, other department, other tenant, reception on clinical content
  for (const who of ['frontNorth', 'docGen', 'docB', 'frontB']) {
    assert.equal(
      (await c[who].get(`${API}/clinical/patients/${patient.id}/summary`)).status,
      404,
      `${who} must not learn the patient exists`,
    );
    assert.equal((await c[who].get(`${API}/encounters/${encounter.id}`)).status, 404, who);
  }
  assert.ok(
    [403, 404].includes((await c.front.get(`${API}/encounters/${encounter.id}/diagnoses`)).status),
    'reception cannot read diagnoses',
  );
  assert.equal(dayStr(1).length, 10); // keeps the date helper honest for the booked slot
});
