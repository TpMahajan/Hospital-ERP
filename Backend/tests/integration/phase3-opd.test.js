import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, at, buildClinicalWorld, codes, dayStr, todayStr } from '../helpers/clinical-world.js';
import { Appointment } from '../../src/modules/appointments/appointment.model.js';
import { Encounter } from '../../src/modules/encounters/encounter.model.js';
import { QueueEntry } from '../../src/modules/opd/queue.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';

let app;
let w;
let c;
let ids;

before(async () => {
  app = await startTestApp();
  w = await buildClinicalWorld(app);
  c = w.clients;
  ids = w.ids;
  await w.schedule('cardio');
  await w.schedule('cardio2');
});
after(() => app.stop());

const walkIn = (client, patientId, extra = {}) =>
  client.post(`${API}/opd/walk-in`, {
    patientId,
    facilityId: ids.mainA,
    departmentId: ids.cardA,
    ...extra,
  });
const board = (client, q = '') =>
  client.get(`${API}/opd/queue?facilityId=${ids.mainA}&departmentId=${ids.cardA}${q}`);
const callNext = (client, providerId) =>
  client.post(`${API}/opd/queue/call-next`, {
    facilityId: ids.mainA,
    departmentId: ids.cardA,
    ...(providerId ? { providerId } : {}),
  });
const newWalkIn = async (extra = {}, client = c.front) => {
  const p = await w.patientAtMain();
  const res = await walkIn(client, p.id, extra);
  assert.equal(res.status, 201, res.text);
  return { patient: p, ...res.body.data };
};

async function drain() {
  const items = (await board(c.front)).body.data.items;
  for (const i of items) {
    if (i.status === 'in_consultation') {
      await QueueEntry.updateOne({ _id: i.id }, { $set: { status: 'completed' } });
      await Encounter.updateOne(
        { _id: i.encounter.id },
        { $set: { status: 'completed', isOpen: false } },
      );
    } else await c.front.post(`${API}/opd/queue/${i.id}/cancel`, { reason: 'Test cleanup' });
  }
}

describe('check-in from an appointment', () => {
  test('creates the encounter and a queue token, moves the appointment, writes timeline and audit', async () => {
    const p = await w.patientAtMain();
    const appt = await w.todayAppointment(p.id);
    const res = await c.front.post(`${API}/appointments/${appt.id}/check-in`, {
      priority: 'priority',
    });
    assert.equal(res.status, 201, res.text);
    const { encounter, queue } = res.body.data;
    assert.equal(encounter.status, 'waiting');
    assert.equal(encounter.source, 'appointment');
    assert.equal(encounter.appointment.id, String(appt._id));
    assert.match(queue.tokenLabel, /^CARD-\d{3}$/);
    assert.equal(queue.status, 'waiting');
    assert.equal(queue.priority, 'priority');
    assert.equal(queue.providerId, ids.doctor);
    const stored = await Appointment.findById(appt._id);
    assert.equal(stored.status, 'checked_in');
    assert.equal(String(stored.encounterId), encounter.id);
    const types = (await PatientTimelineEvent.find({ patientId: p.id }).lean()).map((e) => e.type);
    for (const t of ['opd.checked_in', 'queue.token_issued', 'encounter.opened'])
      assert.ok(types.includes(t), t);
    assert.equal((await auditRows('OPD_CHECKED_IN', String(appt._id))).length, 1);
    assert.equal((await auditRows('QUEUE_ENTRY_CREATED', queue.id)).length, 1);
    assert.equal((await auditRows('ENCOUNTER_CREATED', encounter.id)).length, 1);
  });

  test('two receptionists check in the same appointment at once: one visit, one 409', async () => {
    const p = await w.patientAtMain();
    const appt = await w.todayAppointment(p.id);
    const rs = await Promise.all([
      c.front.post(`${API}/appointments/${appt.id}/check-in`, {}),
      c.front.post(`${API}/appointments/${appt.id}/check-in`, {}),
      c.front.post(`${API}/appointments/${appt.id}/check-in`, {}),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409]);
    assert.equal(await Encounter.countDocuments({ appointmentId: appt._id }), 1);
    assert.equal(await QueueEntry.countDocuments({ appointmentId: appt._id }), 1);
  });

  test('only on the day; only with opd.checkin; not across facilities or tenants', async () => {
    const p = await w.patientAtMain();
    const future = (await w.book(c.front, { patientId: p.id, startAt: at(3, '10:00') })).body.data;
    const early = await c.front.post(`${API}/appointments/${future.id}/check-in`, {});
    assert.equal(early.status, 422);
    assert.ok(codes(early).includes('not_today'));
    const today = await w.todayAppointment((await w.patientAtMain()).id);
    assert.equal(
      (await c.cardio.post(`${API}/appointments/${today.id}/check-in`, {})).status,
      403,
      'doctors do not check in',
    );
    assert.equal((await c.nurse.post(`${API}/appointments/${today.id}/check-in`, {})).status, 403);
    for (const who of ['frontNorth', 'frontB'])
      assert.equal(
        (await c[who].post(`${API}/appointments/${today.id}/check-in`, {})).status,
        404,
        who,
      );
    assert.equal(
      (await c.docGen.post(`${API}/appointments/${today.id}/check-in`, {})).status,
      403,
      'no opd.checkin at all',
    );
    // a cancelled appointment cannot be checked in
    const gone = await w.todayAppointment((await w.patientAtMain()).id);
    assert.equal(
      (await c.front.post(`${API}/appointments/${gone.id}/cancel`, { reason: 'Withdrawn' })).status,
      200,
    );
    assert.equal((await c.front.post(`${API}/appointments/${gone.id}/check-in`, {})).status, 409);
  });
});

describe('walk-in registration', () => {
  test('registers an existing patient into the queue with a token — the patient is never recreated', async () => {
    const before = await (
      await import('../../src/modules/patients/patient.model.js')
    ).Patient.countDocuments();
    const v = await newWalkIn({ reason: 'Chest pain', priority: 'urgent' });
    assert.equal(v.encounter.source, 'walk_in');
    assert.equal(v.queue.priority, 'urgent');
    assert.equal(v.queue.providerId, null, 'no provider chosen → department pool');
    assert.equal(v.encounter.patient.id, v.patient.id);
    assert.equal(
      await (await import('../../src/modules/patients/patient.model.js')).Patient.countDocuments(),
      before + 1,
      'only the registered patient exists',
    );
    assert.equal((await auditRows('OPD_WALK_IN_REGISTERED', v.encounter.id)).length, 1);
    const types = (await PatientTimelineEvent.find({ patientId: v.patient.id }).lean()).map(
      (e) => e.type,
    );
    assert.ok(types.includes('opd.walk_in'));
  });

  test('a patient with an open visit cannot be registered again; a booked appointment must be checked in instead', async () => {
    const v = await newWalkIn();
    const dup = await walkIn(c.front, v.patient.id);
    assert.equal(dup.status, 409);
    assert.ok(codes(dup).includes('visit_open'));
    const p = await w.patientAtMain();
    const appt = await w.todayAppointment(p.id);
    const has = await walkIn(c.front, p.id);
    assert.equal(has.status, 409);
    assert.ok(codes(has).includes('has_appointment'));
    assert.equal(has.body.error.details[0].appointmentId, String(appt._id));
  });

  test('20 concurrent walk-ins get 20 distinct, never-reused tokens; duplicate registration races to one visit', async () => {
    const ps = await Promise.all(Array.from({ length: 20 }, () => w.patientAtMain()));
    const rs = await Promise.all(ps.map((p) => walkIn(c.front, p.id)));
    assert.ok(
      rs.every((r) => r.status === 201),
      rs.map((r) => r.status).join(),
    );
    const tokens = rs.map((r) => r.body.data.queue.tokenNumber);
    assert.equal(new Set(tokens).size, 20);
    const one = await w.patientAtMain();
    const dups = await Promise.all([
      walkIn(c.front, one.id),
      walkIn(c.front, one.id),
      walkIn(c.front, one.id),
    ]);
    assert.deepEqual(dups.map((r) => r.status).sort(), [201, 409, 409]);
    assert.equal(await Encounter.countDocuments({ patientId: one.id }), 1);
  });

  test('validation and authorization: provider, priority, permissions, tenants', async () => {
    const p = await w.patientAtMain();
    assert.equal((await walkIn(c.front, p.id, { priority: 'asap' })).status, 422);
    assert.equal(
      (await walkIn(c.front, p.id, { providerId: String(w.users.front._id) })).status,
      422,
    );
    assert.equal((await walkIn(c.nurse, p.id)).status, 403, 'nurses do not register walk-ins');
    assert.equal((await walkIn(c.cardio, p.id)).status, 403);
    assert.equal((await walkIn(c.frontB, p.id)).status, 404);
    assert.equal((await walkIn(c.frontNorth, p.id)).status, 404);
    assert.equal((await walkIn(c.front, 'f'.repeat(24))).status, 404);
    const withProvider = await walkIn(c.front, p.id, { providerId: ids.doctor2, reason: 'Review' });
    assert.equal(withProvider.status, 201, withProvider.text);
    assert.equal(withProvider.body.data.queue.providerId, ids.doctor2);
  });
});

describe('queue ordering and board', () => {
  test('served by priority, then arrival; the board shows position, counts and delay', async () => {
    await drain();
    const a = await newWalkIn({ providerId: ids.doctor2, priority: 'routine' });
    const b = await newWalkIn({ providerId: ids.doctor2, priority: 'routine' });
    const urgent = await newWalkIn({ providerId: ids.doctor2, priority: 'urgent' });
    const res = await board(c.front, `&providerId=${ids.doctor2}`);
    assert.equal(res.status, 200, res.text);
    const waiting = res.body.data.items.filter((i) => i.status === 'waiting').map((i) => i.id);
    assert.deepEqual(waiting.slice(0, 3), [urgent.queue.id, a.queue.id, b.queue.id]);
    const first = res.body.data.items.find((i) => i.id === urgent.queue.id);
    assert.equal(first.position, 1);
    assert.equal(first.patient.mrn, urgent.patient.mrn);
    assert.ok(res.body.data.counts.waiting >= 3);
    assert.equal(res.body.data.delayMinutes, 30);
    // delay: push one arrival back 45 minutes
    // checkedInAt is immutable through the model; age the row at driver level
    await QueueEntry.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(b.queue.id) },
      { $set: { checkedInAt: new Date(Date.now() - 45 * 60000) } },
    );
    const later = (await board(c.front, `&providerId=${ids.doctor2}`)).body.data.items;
    assert.equal(later.find((i) => i.id === b.queue.id).delayed, true);
    assert.equal(later.find((i) => i.id === a.queue.id).delayed, false);
    // clean for later tests
    for (const v of [a, b, urgent])
      await c.front.post(`${API}/opd/queue/${v.queue.id}/cancel`, { reason: 'Test cleanup' });
  });

  test('priority change is audited, needs a reason and re-orders the queue; there is no way to set a position', async () => {
    await drain();
    const a = await newWalkIn({ providerId: ids.doctor2 });
    const b = await newWalkIn({ providerId: ids.doctor2 });
    assert.equal(
      (await c.front.post(`${API}/opd/queue/${b.queue.id}/priority`, { priority: 'emergency' }))
        .status,
      422,
    );
    const res = await c.front.post(`${API}/opd/queue/${b.queue.id}/priority`, {
      priority: 'emergency',
      reason: 'Collapsed in waiting area',
    });
    assert.equal(res.status, 200, res.text);
    const order = (await board(c.front, `&providerId=${ids.doctor2}`)).body.data.items
      .filter((i) => i.status === 'waiting')
      .map((i) => i.id);
    assert.ok(order.indexOf(b.queue.id) < order.indexOf(a.queue.id));
    assert.equal((await auditRows('QUEUE_PRIORITY_CHANGED', b.queue.id)).length, 1);
    assert.equal(
      (
        await c.front.post(`${API}/opd/queue/${b.queue.id}/priority`, {
          priority: 'emergency',
          reason: 'again',
        })
      ).status,
      409,
    );
    assert.equal(
      (await c.front.patch(`${API}/opd/queue/${b.queue.id}`, { position: 1 })).status,
      404,
    );
    assert.equal(
      (
        await c.front.post(`${API}/opd/queue/${b.queue.id}/priority`, {
          priority: 'urgent',
          reason: 'fine',
          tokenNumber: 1,
        })
      ).status,
      422,
    );
    for (const v of [a, b])
      await c.front.post(`${API}/opd/queue/${v.queue.id}/cancel`, { reason: 'Test cleanup' });
  });

  test('board scope: the GEN doctor sees nothing of CARD; another facility/tenant do not see the facility', async () => {
    await newWalkIn();
    const gen = await c.docGen.get(`${API}/opd/queue?facilityId=${ids.mainA}`);
    assert.equal(gen.status, 200);
    assert.equal(gen.body.data.items.length, 0);
    assert.equal(
      (await c.docGen.get(`${API}/opd/queue?facilityId=${ids.mainA}&departmentId=${ids.cardA}`))
        .body.data.items.length,
      0,
    );
    assert.equal((await c.frontNorth.get(`${API}/opd/queue?facilityId=${ids.mainA}`)).status, 404);
    assert.equal((await c.frontB.get(`${API}/opd/queue?facilityId=${ids.mainA}`)).status, 404);
    assert.ok(
      (await c.nurse.get(`${API}/opd/queue?facilityId=${ids.mainA}&departmentId=${ids.cardA}`)).body
        .data.items.length > 0,
    );
    assert.equal(
      (await c.front.get(`${API}/opd/queue?facilityId=${ids.mainA}&status=bogus`)).status,
      422,
    );
    const sum = await c.front.get(`${API}/opd/summary?facilityId=${ids.mainA}`);
    assert.equal(sum.status, 200);
    assert.equal(sum.body.data.date, todayStr());
    assert.ok(sum.body.data.queue.waiting >= 1);
  });
});

describe('calling patients — concurrency', () => {
  test('two doctors calling next at the same moment receive different patients', async () => {
    await drain();
    const vs = await Promise.all([newWalkIn(), newWalkIn(), newWalkIn()]);
    const rs = await Promise.all([callNext(c.cardio), callNext(c.cardio2)]);
    assert.deepEqual(
      rs.map((r) => r.status),
      [200, 200],
      JSON.stringify(rs.map((r) => r.body)),
    );
    const [a, b] = rs.map((r) => r.body.data.entry);
    assert.ok(a && b);
    assert.notEqual(a.id, b.id, 'each caller gets a distinct patient');
    assert.equal(a.status, 'called');
    assert.equal(vs.length, 3);
    await drain();
  });

  test('one provider calling next twice in parallel: one patient called, the other call refused', async () => {
    await drain();
    await Promise.all([newWalkIn(), newWalkIn()]);
    const rs = await Promise.all([callNext(c.cardio), callNext(c.cardio), callNext(c.cardio)]);
    const statuses = rs.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409]);
    assert.ok(codes(rs.find((r) => r.status === 409)).includes('provider_occupied'));
    assert.equal(
      (await QueueEntry.countDocuments({
        providerId: undefined,
        status: 'called',
        queueDate: todayStr(),
      })) >= 0,
      true,
    );
    assert.equal(await QueueEntry.countDocuments({ status: 'called', queueDate: todayStr() }), 1);
    await drain();
  });

  test('call-next respects priority and provider assignment; empty queue → entry null', async () => {
    await drain();
    assert.equal((await callNext(c.cardio)).body.data.entry, null);
    const mine = await newWalkIn({ providerId: ids.doctor });
    const theirs = await newWalkIn({ providerId: ids.doctor2, priority: 'emergency' });
    const pool = await newWalkIn({ priority: 'urgent' });
    const first = (await callNext(c.cardio)).body.data.entry;
    assert.equal(
      first.id,
      pool.queue.id,
      'urgent pool patient is served before the routine one assigned to me',
    );
    assert.notEqual(first.id, theirs.queue.id, 'another provider’s patient is never handed to me');
    assert.equal(
      (await c.cardio.post(`${API}/opd/queue/${first.id}/skip`, { reason: 'Not present' })).status,
      200,
    );
    const second = (await callNext(c.cardio)).body.data.entry;
    assert.equal(second.id, mine.queue.id);
    // a reception call-next must name the provider
    assert.equal((await callNext(c.front)).status, 422);
    assert.equal(first.priority, 'urgent');
    await drain();
  });
});

describe('queue actions and the consultation lifecycle', () => {
  test('call → skip → requeue (back of the line) → start → complete, with every transition guarded', async () => {
    const a = await newWalkIn({ providerId: ids.doctor });
    const b = await newWalkIn({ providerId: ids.doctor });
    assert.equal(
      (await c.front.post(`${API}/opd/queue/${a.queue.id}/skip`, {})).status,
      409,
      'cannot skip a waiting patient',
    );
    assert.equal((await c.front.post(`${API}/opd/queue/${a.queue.id}/requeue`)).status, 409);
    const called = await c.front.post(`${API}/opd/queue/${a.queue.id}/call`);
    assert.equal(called.status, 200);
    assert.equal(called.body.data.status, 'called');
    assert.equal(
      (await c.front.post(`${API}/opd/queue/${a.queue.id}/call`)).body.data.callCount,
      2,
      're-calling announces again',
    );
    assert.equal(
      (await c.front.post(`${API}/opd/queue/${a.queue.id}/skip`, { reason: 'Not in room' })).body
        .data.status,
      'skipped',
    );
    const back = await c.front.post(`${API}/opd/queue/${a.queue.id}/requeue`);
    assert.equal(back.body.data.status, 'waiting');
    const order = (await board(c.front, `&providerId=${ids.doctor}`)).body.data.items
      .filter((i) => i.status === 'waiting')
      .map((i) => i.id);
    assert.ok(
      order.indexOf(b.queue.id) < order.indexOf(a.queue.id),
      'a skipped patient rejoins behind those who waited',
    );

    // start by the wrong doctor → refused; by the assigned doctor → in consultation
    assert.equal((await c.cardio2.post(`${API}/encounters/${a.encounter.id}/start`)).status, 409);
    assert.equal(
      (await c.front.post(`${API}/encounters/${a.encounter.id}/start`)).status,
      403,
      'reception cannot start a consultation',
    );
    const started = await c.cardio.post(`${API}/encounters/${a.encounter.id}/start`);
    assert.equal(started.status, 200, started.text);
    assert.equal(started.body.data.encounter.status, 'in_consultation');
    assert.equal(started.body.data.queue.status, 'in_consultation');
    assert.equal(
      (await c.cardio.post(`${API}/encounters/${a.encounter.id}/start`)).status,
      409,
      'already started',
    );
    // busy: the doctor cannot start a second patient
    assert.equal((await c.cardio.post(`${API}/encounters/${b.encounter.id}/start`)).status, 409);
    assert.equal((await auditRows('ENCOUNTER_STARTED', a.encounter.id)).length, 1);

    // completion needs documentation
    const empty = await c.cardio.post(`${API}/encounters/${a.encounter.id}/complete`, {});
    assert.equal(empty.status, 409);
    assert.ok(codes(empty).includes('incomplete_documentation'));
    const rev = (await c.cardio.get(`${API}/encounters/${a.encounter.id}/consultation`)).body.data
      .revision;
    assert.equal(
      (
        await c.cardio.put(`${API}/encounters/${a.encounter.id}/consultation`, {
          revision: rev,
          sections: { chiefComplaint: 'Cough for 3 days' },
        })
      ).status,
      200,
    );
    const done = await c.cardio.post(`${API}/encounters/${a.encounter.id}/complete`, {});
    assert.equal(done.status, 200, done.text);
    assert.equal(done.body.data.encounter.status, 'completed');
    assert.equal(done.body.data.queue.status, 'completed');
    assert.equal(
      (await c.cardio.post(`${API}/encounters/${a.encounter.id}/complete`, {})).status,
      409,
    );
    assert.equal(
      (await c.front.post(`${API}/opd/queue/${a.queue.id}/cancel`, { reason: 'too late' })).status,
      409,
    );
    const types = (await PatientTimelineEvent.find({ patientId: a.patient.id }).lean()).map(
      (e) => e.type,
    );
    for (const t of ['encounter.opened', 'encounter.started', 'encounter.completed'])
      assert.ok(types.includes(t), t);
    await c.front.post(`${API}/opd/queue/${b.queue.id}/cancel`, { reason: 'Test cleanup' });
  });

  test('appointment visit: check-in → in progress → completed; cancelling a visit cancels its appointment', async () => {
    const p = await w.patientAtMain();
    const appt = await w.todayAppointment(p.id);
    const v = (await c.front.post(`${API}/appointments/${appt.id}/check-in`, {})).body.data;
    assert.equal((await c.cardio.post(`${API}/encounters/${v.encounter.id}/start`)).status, 200);
    assert.equal((await Appointment.findById(appt._id)).status, 'in_progress');
    await c.cardio.put(`${API}/encounters/${v.encounter.id}/consultation`, {
      revision: 0,
      sections: { assessment: 'Stable' },
    });
    assert.equal(
      (await c.cardio.post(`${API}/encounters/${v.encounter.id}/complete`, {})).status,
      200,
    );
    assert.equal((await Appointment.findById(appt._id)).status, 'completed');

    const p2 = await w.patientAtMain();
    const appt2 = await w.todayAppointment(p2.id);
    const v2 = (await c.front.post(`${API}/appointments/${appt2.id}/check-in`, {})).body.data;
    const cancelled = await c.front.post(`${API}/opd/queue/${v2.queue.id}/cancel`, {
      reason: 'Patient left',
    });
    assert.equal(cancelled.status, 200, cancelled.text);
    assert.equal((await Appointment.findById(appt2._id)).status, 'cancelled');
    assert.equal((await Encounter.findById(v2.encounter.id)).status, 'cancelled');
    assert.equal((await auditRows('QUEUE_CANCELLED', v2.queue.id)).length, 1);
  });

  test('conflicting transitions: start vs cancel at the same moment — one wins and all three records agree', async () => {
    const v = await newWalkIn({ providerId: ids.doctor });
    const rs = await Promise.all([
      c.cardio.post(`${API}/encounters/${v.encounter.id}/start`),
      c.front.post(`${API}/opd/queue/${v.queue.id}/cancel`, { reason: 'Left before consultation' }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    const [e, q] = await Promise.all([
      Encounter.findById(v.encounter.id),
      QueueEntry.findById(v.queue.id),
    ]);
    assert.equal(e.status === 'in_consultation', q.status === 'in_consultation');
    assert.equal(e.status === 'cancelled', q.status === 'cancelled');
    if (e.status === 'in_consultation') {
      await c.cardio.put(`${API}/encounters/${v.encounter.id}/consultation`, {
        revision: 0,
        sections: { plan: 'x' },
      });
      await c.cardio.post(`${API}/encounters/${v.encounter.id}/complete`, {});
    }
  });

  test('reassign moves a waiting patient to another provider (or back to the pool)', async () => {
    const v = await newWalkIn({ providerId: ids.doctor });
    const res = await c.front.post(`${API}/opd/queue/${v.queue.id}/reassign`, {
      providerId: ids.doctor2,
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.providerId, ids.doctor2);
    assert.equal((await Encounter.findById(v.encounter.id)).providerId.toString(), ids.doctor2);
    assert.equal(
      (
        await c.front.post(`${API}/opd/queue/${v.queue.id}/reassign`, {
          providerId: String(w.users.front._id),
        })
      ).status,
      422,
    );
    assert.equal(
      (await c.front.post(`${API}/opd/queue/${v.queue.id}/reassign`, { providerId: null })).body
        .data.providerId,
      null,
    );
    await c.front.post(`${API}/opd/queue/${v.queue.id}/cancel`, { reason: 'Test cleanup' });
  });

  test('a clinician opens a direct encounter and is immediately in consultation; a second is refused while busy', async () => {
    const p = await w.patientAtMain();
    // a department clinician sees patients associated with their department
    assert.equal(
      (
        await c.recordsMain.post(`${API}/patients/${p.id}/facilities`, {
          facilityId: ids.mainA,
          departmentId: ids.cardA,
        })
      ).status,
      201,
    );
    const res = await c.cardio2.post(`${API}/encounters`, {
      patientId: p.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      reason: 'Corridor consult',
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.encounter.status, 'in_consultation');
    assert.equal(res.body.data.encounter.source, 'direct');
    const p2 = await w.patientAtMain();
    await c.recordsMain.post(`${API}/patients/${p2.id}/facilities`, {
      facilityId: ids.mainA,
      departmentId: ids.cardA,
    });
    assert.equal(
      (
        await c.cardio2.post(`${API}/encounters`, {
          patientId: p2.id,
          facilityId: ids.mainA,
          departmentId: ids.cardA,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await c.front.post(`${API}/encounters`, {
          patientId: p2.id,
          facilityId: ids.mainA,
          departmentId: ids.cardA,
        })
      ).status,
      403,
    );
    await c.cardio2.put(`${API}/encounters/${res.body.data.encounter.id}/consultation`, {
      revision: 0,
      sections: { plan: 'Rest' },
    });
    assert.equal(
      (await c.cardio2.post(`${API}/encounters/${res.body.data.encounter.id}/complete`, {})).status,
      200,
    );
  });

  test('reception sees that a visit exists but never its clinical content', async () => {
    const v = await newWalkIn({ providerId: ids.doctor });
    await c.cardio.post(`${API}/encounters/${v.encounter.id}/start`);
    await c.cardio.put(`${API}/encounters/${v.encounter.id}/consultation`, {
      revision: 0,
      sections: { chiefComplaint: 'Secret complaint text' },
    });
    const asFront = await c.front.get(`${API}/encounters/${v.encounter.id}`);
    assert.equal(asFront.status, 200);
    assert.equal(JSON.stringify(asFront.body).includes('Secret complaint text'), false);
    for (const sub of ['consultation', 'vitals', 'diagnoses', 'notes', 'prescriptions', 'orders'])
      assert.equal(
        (await c.front.get(`${API}/encounters/${v.encounter.id}/${sub}`)).status,
        403,
        sub,
      );
    await c.cardio.post(`${API}/encounters/${v.encounter.id}/complete`, {});
  });

  test('dayStr helper', () => assert.match(dayStr(1), /^\d{4}-\d{2}-\d{2}$/));
});
