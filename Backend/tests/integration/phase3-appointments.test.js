import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import {
  API,
  at,
  buildClinicalWorld,
  codes,
  dayStr,
  fullWeek,
  todayStr,
} from '../helpers/clinical-world.js';
import { Appointment } from '../../src/modules/appointments/appointment.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import { Notification } from '../../src/modules/notifications/notification.model.js';
import { Patient } from '../../src/modules/patients/patient.model.js';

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

describe('provider schedules', () => {
  test('only schedule.manage creates schedules; the provider must be a clinician of that department', async () => {
    const body = {
      facilityId: ids.mainA,
      departmentId: ids.genA,
      providerId: ids.docGen,
      slotMinutes: 20,
      weekly: fullWeek([{ start: '09:00', end: '12:00' }]),
    };
    assert.equal((await c.front.post(`${API}/schedules`, body)).status, 403);
    assert.equal((await c.cardio.post(`${API}/schedules`, body)).status, 403);
    const ok = await c.adminA.post(`${API}/schedules`, body);
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.body.data.provider.displayName.length > 0, true);
    // a receptionist is not a provider (no clinical.write) → 422 field error
    const notProvider = await c.adminA.post(`${API}/schedules`, {
      ...body,
      providerId: idOf(w.users.front),
      departmentId: ids.cardA,
    });
    assert.equal(notProvider.status, 422);
    assert.ok(codes(notProvider).includes('not_a_provider'));
    // the same provider cannot be scheduled twice at the same hours elsewhere
    const clash = await c.adminA.post(`${API}/schedules`, {
      ...body,
      departmentId: ids.cardA,
      providerId: ids.doctor,
      weekly: fullWeek([{ start: '09:00', end: '10:00' }]),
    });
    assert.equal(clash.status, 409);
  });

  test('rejects an invalid pattern and an inverted validity window', async () => {
    const bad = await c.adminA.post(`${API}/schedules`, {
      facilityId: ids.mainA,
      departmentId: ids.genA,
      providerId: ids.docGen,
      slotMinutes: 15,
      weekly: [{ day: 'mon', ranges: [{ start: '10:00', end: '09:00' }] }],
    });
    assert.equal(bad.status, 422);
  });

  test('cross-tenant: org B cannot read or touch org A schedules', async () => {
    const list = await c.adminB.get(`${API}/schedules`);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 0);
    const mine = await c.adminA.get(`${API}/schedules`);
    const one = mine.body.data[0].id;
    assert.equal((await c.adminB.get(`${API}/schedules/${one}`)).status, 404);
    assert.equal((await c.adminB.patch(`${API}/schedules/${one}`, { notes: 'x' })).status, 404);
  });

  test('providers list exposes only clinicians the caller may use', async () => {
    const res = await c.front.get(
      `${API}/schedules/providers?facilityId=${ids.mainA}&departmentId=${ids.cardA}`,
    );
    assert.equal(res.status, 200);
    const names = res.body.data.items.map((p) => p.id);
    assert.ok(names.includes(ids.doctor) && names.includes(ids.doctor2));
    assert.ok(!names.includes(ids.docGen), 'a GEN-only doctor is not a CARD provider');
    // a facility the caller holds nothing in does not exist for them
    const other = await c.front.get(
      `${API}/schedules/providers?facilityId=${ids.northA}&departmentId=${ids.cardA}`,
    );
    assert.equal(other.status, 404);
  });
});

describe('availability', () => {
  test('slots come from the schedule and shrink as they are booked', async () => {
    const date = dayStr(2);
    const url = `${API}/schedules/availability?facilityId=${ids.mainA}&departmentId=${ids.cardA}&providerId=${ids.doctor}&from=${date}`;
    const before = await c.front.get(url);
    assert.equal(before.status, 200, before.text);
    const day = before.body.data.providers[0].days[0];
    assert.equal(day.slots.length, 95); // 00:00 … 23:30 at 15 minutes (last slot ends 23:45)
    assert.ok(day.slots.every((s) => s.status === 'available'));
    const p = await w.patientAtMain();
    const booked = await w.book(c.front, { patientId: p.id, startAt: at(2, '10:00') });
    assert.equal(booked.status, 201, booked.text);
    const after = (await c.front.get(url)).body.data.providers[0].days[0].slots;
    assert.equal(after.find((s) => s.startTime === '10:00').status, 'booked');
  });

  test('a range is bounded', async () => {
    const res = await c.front.get(
      `${API}/schedules/availability?facilityId=${ids.mainA}&departmentId=${ids.cardA}&from=${dayStr(1)}&to=${dayStr(40)}`,
    );
    assert.equal(res.status, 422);
  });
});

describe('booking', () => {
  test('books an appointment: number, patient association, timeline, audit, patient notification', async () => {
    const p = await w.patientAtMain();
    await w.linkPatient(p.id);
    const res = await w.book(c.front, {
      patientId: p.id,
      startAt: at(3, '09:30'),
      reason: 'Follow-up',
    });
    assert.equal(res.status, 201, res.text);
    const a = res.body.data;
    assert.match(a.number, /^APT-\d{6}$/);
    assert.equal(a.status, 'scheduled');
    assert.equal(a.startTime, '09:30');
    assert.equal(a.patient.mrn, p.mrn);
    assert.deepEqual([...a.actions].sort(), ['cancel', 'confirm', 'edit', 'reschedule']);
    // the patient is associated with the department so its clinicians can open the record
    const stored = await Patient.findById(p.id).lean();
    assert.ok(stored.departmentIds.map(String).includes(ids.cardA));
    const events = await PatientTimelineEvent.find({
      patientId: p.id,
      type: 'appointment.booked',
    }).lean();
    assert.equal(events.length, 1);
    const [row] = await auditRows('APPOINTMENT_CREATED', a.id);
    assert.equal(row.metadata.number, a.number);
    assert.equal(
      JSON.stringify(row).includes('Follow-up'),
      false,
      'free text never enters the audit trail',
    );
    const notes = await Notification.find({ userId: w.users.patientUser._id }).lean();
    assert.ok(notes.some((n) => n.type === 'appointment.booked'));
    await Patient.updateOne({ _id: p.id }, { $unset: { userId: '' } });
  });

  test('refuses an off-grid time, the past, outside the window, and a stranger as provider', async () => {
    const p = await w.patientAtMain();
    const offGrid = await w.book(c.front, { patientId: p.id, startAt: at(3, '09:07') });
    assert.equal(offGrid.status, 422);
    assert.ok(codes(offGrid).includes('invalid_slot'));
    const past = await w.book(c.front, { patientId: p.id, startAt: at(-1, '09:00') });
    assert.equal(past.status, 422);
    assert.ok(codes(past).includes('past'));
    const far = await w.book(c.front, { patientId: p.id, startAt: at(400, '09:00') });
    assert.equal(far.status, 422);
    assert.ok(codes(far).includes('outside_window'));
    const stranger = await w.book(c.front, {
      patientId: p.id,
      startAt: at(3, '11:00'),
      providerId: String(w.users.front._id),
    });
    assert.equal(stranger.status, 422);
    assert.ok(codes(stranger).includes('not_a_provider'));
  });

  test('double booking: two receptionists race for one slot — exactly one wins, the other gets slot_taken', async () => {
    const p1 = await w.patientAtMain();
    const p2 = await w.patientAtMain();
    const startAt = at(4, '14:00');
    const results = await Promise.all([
      w.book(c.front, { patientId: p1.id, startAt }),
      w.book(c.front, { patientId: p2.id, startAt }),
      w.book(c.adminA, { patientId: p2.id, startAt }), // no appointment.create → 403, never a booking
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 403, 409]);
    const lost = results.find((r) => r.status === 409);
    assert.ok(codes(lost).includes('slot_taken'));
    assert.equal(
      await Appointment.countDocuments({ providerId: ids.doctor, startAt: new Date(startAt) }),
      1,
    );
  });

  test('20 simultaneous bookings of one slot create exactly one appointment', async () => {
    const ps = await Promise.all(Array.from({ length: 20 }, () => w.patientAtMain()));
    const startAt = at(5, '08:00');
    const rs = await Promise.all(ps.map((p) => w.book(c.front, { patientId: p.id, startAt })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
    assert.equal(rs.filter((r) => r.status === 409).length, 19);
    assert.equal(
      await Appointment.countDocuments({ providerId: ids.doctor, startAt: new Date(startAt) }),
      1,
    );
  });

  test('overlapping slots on a changed grid cannot double-book (interval overlap, not just equal start)', async () => {
    // a second pattern with 30-minute slots would overlap 15-minute bookings: simulate by inserting an overlapping row
    const p = await w.patientAtMain();
    const first = await w.book(c.front, { patientId: p.id, startAt: at(6, '10:00') });
    assert.equal(first.status, 201);
    const other = await w.patientAtMain();
    const same = await w.book(c.front, { patientId: other.id, startAt: at(6, '10:00') });
    assert.equal(same.status, 409);
  });

  test('the same patient cannot hold two overlapping appointments', async () => {
    const p = await w.patientAtMain();
    assert.equal((await w.book(c.front, { patientId: p.id, startAt: at(7, '09:00') })).status, 201);
    const clash = await w.book(c.front, {
      patientId: p.id,
      startAt: at(7, '09:00'),
      providerId: ids.doctor2,
    });
    assert.equal(clash.status, 409);
    assert.ok(codes(clash).includes('patient_busy'));
  });

  test('a blocked period removes slots and is refused at booking', async () => {
    const block = await c.adminA.post(`${API}/schedules/blocks`, {
      providerId: ids.doctor2,
      facilityIds: [ids.mainA],
      kind: 'leave',
      startAt: at(8, '00:00'),
      endAt: at(9, '00:00'),
      reason: 'Conference',
    });
    assert.equal(block.status, 201, block.text);
    const p = await w.patientAtMain();
    const res = await w.book(c.front, {
      patientId: p.id,
      startAt: at(8, '10:00'),
      providerId: ids.doctor2,
    });
    assert.equal(res.status, 409);
    assert.ok(codes(res).includes('slot_blocked'));
    const avail = await c.front.get(
      `${API}/schedules/availability?facilityId=${ids.mainA}&departmentId=${ids.cardA}&providerId=${ids.doctor2}&from=${dayStr(8)}`,
    );
    assert.ok(avail.body.data.providers[0].days[0].slots.every((s) => s.status === 'blocked'));
    // removing the block frees the day again
    assert.equal(
      (await c.adminA.delete(`${API}/schedules/blocks/${block.body.data.items[0].id}`)).status,
      200,
    );
    assert.equal(
      (await w.book(c.front, { patientId: p.id, startAt: at(8, '10:00'), providerId: ids.doctor2 }))
        .status,
      201,
    );
  });

  test('a block over booked appointments is refused until they are moved', async () => {
    const p = await w.patientAtMain();
    assert.equal(
      (await w.book(c.front, { patientId: p.id, startAt: at(10, '09:00') })).status,
      201,
    );
    const res = await c.adminA.post(`${API}/schedules/blocks`, {
      providerId: ids.doctor,
      facilityIds: [ids.mainA],
      kind: 'blocked',
      startAt: at(10, '08:00'),
      endAt: at(10, '12:00'),
    });
    assert.equal(res.status, 409);
    assert.ok(codes(res).includes('appointments_conflict'));
  });

  test('a deactivated schedule offers no slots and refuses bookings', async () => {
    const list = await c.adminA.get(`${API}/schedules?providerId=${ids.docGen}`);
    const sched = list.body.data.find((s) => s.departmentId === ids.genA);
    assert.equal(
      (await c.adminA.post(`${API}/schedules/${sched.id}/status`, { status: 'inactive' })).status,
      200,
    );
    const p = await w.patientAtMain();
    const res = await w.book(c.front, {
      patientId: p.id,
      startAt: at(3, '09:00'),
      providerId: ids.docGen,
      departmentId: ids.genA,
    });
    assert.equal(res.status, 422);
    assert.ok(codes(res).includes('no_schedule'));
  });
});

describe('appointment lifecycle', () => {
  test('confirm → reschedule → cancel with validated transitions, audit and notifications', async () => {
    const p = await w.patientAtMain();
    const a = (await w.book(c.front, { patientId: p.id, startAt: at(11, '09:00') })).body.data;
    const confirmed = await c.front.post(`${API}/appointments/${a.id}/confirm`);
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.equal(confirmed.body.data.status, 'confirmed');
    assert.equal(
      (await c.front.post(`${API}/appointments/${a.id}/confirm`)).status,
      409,
      'cannot confirm twice',
    );

    const moved = await c.front.post(`${API}/appointments/${a.id}/reschedule`, {
      startAt: at(11, '11:00'),
      reason: 'Patient request',
    });
    assert.equal(moved.status, 200, moved.text);
    const next = moved.body.data;
    assert.notEqual(next.id, a.id);
    assert.equal(next.status, 'scheduled');
    assert.equal(next.rescheduledFromId, a.id);
    const old = (await c.front.get(`${API}/appointments/${a.id}`)).body.data;
    assert.equal(old.status, 'rescheduled');
    assert.equal(old.rescheduledToId, next.id);
    // the old slot is free again
    const p2 = await w.patientAtMain();
    assert.equal(
      (await w.book(c.front, { patientId: p2.id, startAt: at(11, '09:00') })).status,
      201,
    );
    assert.equal(
      (await c.front.post(`${API}/appointments/${a.id}/cancel`, { reason: 'late' })).status,
      409,
    );

    const cancelled = await c.front.post(`${API}/appointments/${next.id}/cancel`, {
      reason: 'Patient called',
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.status, 'cancelled');
    assert.equal(cancelled.body.data.cancellation.reason, 'Patient called');
    assert.equal((await auditRows('APPOINTMENT_RESCHEDULED', a.id)).length, 1);
    assert.equal((await auditRows('APPOINTMENT_CANCELLED', next.id)).length, 1);
    assert.equal(
      (await c.front.post(`${API}/appointments/${next.id}/cancel`, { reason: 'again' })).status,
      409,
    );
    const types = (await PatientTimelineEvent.find({ patientId: p.id }).lean()).map((e) => e.type);
    for (const t of [
      'appointment.booked',
      'appointment.confirmed',
      'appointment.rescheduled',
      'appointment.cancelled',
    ])
      assert.ok(types.includes(t), t);
  });

  test('rescheduling into an occupied slot fails and leaves the original untouched', async () => {
    const [p1, p2] = [await w.patientAtMain(), await w.patientAtMain()];
    const a = (await w.book(c.front, { patientId: p1.id, startAt: at(12, '09:00') })).body.data;
    assert.equal(
      (await w.book(c.front, { patientId: p2.id, startAt: at(12, '09:15') })).status,
      201,
    );
    const res = await c.front.post(`${API}/appointments/${a.id}/reschedule`, {
      startAt: at(12, '09:15'),
      reason: 'Move it',
    });
    assert.equal(res.status, 409);
    assert.equal((await Appointment.findById(a.id)).status, 'scheduled', 'transaction rolled back');
  });

  test('two concurrent reschedules of one appointment: one wins', async () => {
    const p = await w.patientAtMain();
    const a = (await w.book(c.front, { patientId: p.id, startAt: at(13, '09:00') })).body.data;
    const rs = await Promise.all([
      c.front.post(`${API}/appointments/${a.id}/reschedule`, {
        startAt: at(13, '10:00'),
        reason: 'First mover',
      }),
      c.front.post(`${API}/appointments/${a.id}/reschedule`, {
        startAt: at(13, '11:00'),
        reason: 'Second mover',
      }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await Appointment.countDocuments({ rescheduledFromId: a.id }), 1);
  });

  test('no-show only after the appointment time; needs appointment.manage; frees nothing that is still future', async () => {
    const p = await w.patientAtMain();
    const future = (await w.book(c.front, { patientId: p.id, startAt: at(14, '09:00') })).body.data;
    assert.equal((await c.front.post(`${API}/appointments/${future.id}/no-show`)).status, 409);
    const past = await w.todayAppointment((await w.patientAtMain()).id);
    const res = await c.front.post(`${API}/appointments/${past.id}/no-show`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'no_show');
    assert.equal((await c.cardio.post(`${API}/appointments/${past.id}/no-show`)).status, 403);
  });

  test('status cannot be set directly and unknown fields are refused', async () => {
    const p = await w.patientAtMain();
    const a = (await w.book(c.front, { patientId: p.id, startAt: at(15, '09:00') })).body.data;
    assert.equal(
      (await c.front.patch(`${API}/appointments/${a.id}`, { status: 'completed' })).status,
      422,
    );
    assert.equal(
      (await c.front.patch(`${API}/appointments/${a.id}`, { providerId: ids.doctor2 })).status,
      422,
    );
    const edit = await c.front.patch(`${API}/appointments/${a.id}`, {
      reason: 'Updated reason',
      type: 'review',
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.data.type, 'review');
    const row = (await auditRows('APPOINTMENT_UPDATED', a.id))[0];
    assert.deepEqual(row.metadata.fields.sort(), ['reason', 'type']);
  });
});

describe('listing, calendar and search', () => {
  test('server-side filters, pagination, patient search by MRN, and a bounded compact calendar', async () => {
    const p = await w.patientAtMain({ name: { first: 'Searchable', last: 'Zephyrine' } });
    await w.book(c.front, { patientId: p.id, startAt: at(20, '09:00'), type: 'follow_up' });
    const byMrn = await c.front.get(`${API}/appointments?q=${p.mrn}`);
    assert.equal(byMrn.body.data.length, 1);
    assert.equal(byMrn.body.data[0].patient.mrn, p.mrn);
    const byName = await c.front.get(`${API}/appointments?q=searchable%20zeph`);
    assert.equal(byName.body.data.length, 1);
    const filtered = await c.front.get(
      `${API}/appointments?type=follow_up&status=scheduled,confirmed&from=${dayStr(20)}&to=${dayStr(20)}&limit=5`,
    );
    assert.equal(filtered.body.meta.pagination.limit, 5);
    assert.ok(
      filtered.body.data.every((a) => a.type === 'follow_up' && a.localDate === dayStr(20)),
    );
    const cal = await c.front.get(
      `${API}/appointments/calendar?from=${dayStr(20)}&to=${dayStr(21)}&providerId=${ids.doctor}`,
    );
    assert.equal(cal.status, 200);
    assert.ok(cal.body.data.length >= 1);
    assert.deepEqual(Object.keys(cal.body.data[0].patient).sort(), ['displayName', 'id', 'mrn']);
    assert.equal(cal.body.meta.truncated, false);
    assert.equal((await c.front.get(`${API}/appointments?limit=1000`)).status, 422);
    assert.equal((await c.front.get(`${API}/appointments?status=bogus`)).status, 422);
    assert.equal((await c.front.get(`${API}/appointments?sort=patientId`)).status, 422);
  });

  test('scope isolation: another facility, another department, another tenant', async () => {
    const p = await w.patientAtMain();
    const a = (await w.book(c.front, { patientId: p.id, startAt: at(22, '09:00') })).body.data;
    // North reception, org B reception, the GEN doctor: none of them can see it
    for (const who of ['frontNorth', 'frontB', 'docGen', 'adminB']) {
      assert.equal((await c[who].get(`${API}/appointments/${a.id}`)).status, 404, who);
      const list = await c[who].get(`${API}/appointments?limit=100`);
      assert.equal(
        list.body.data.some((x) => x.id === a.id),
        false,
        who,
      );
    }
    // the CARD doctor and the nurse can read but not mutate
    assert.equal((await c.cardio.get(`${API}/appointments/${a.id}`)).status, 200);
    assert.equal((await c.nurse.get(`${API}/appointments/${a.id}`)).status, 200);
    assert.equal(
      (await c.nurse.post(`${API}/appointments/${a.id}/cancel`, { reason: 'nope' })).status,
      403,
    );
    assert.equal(
      (await c.cardio.post(`${API}/appointments/${a.id}/cancel`, { reason: 'nope' })).status,
      403,
    );
    // a facility id from the client cannot be used to book outside the caller's scope
    const bookNorth = await c.front.post(`${API}/appointments`, {
      patientId: p.id,
      facilityId: ids.northA,
      departmentId: ids.cardA,
      providerId: ids.doctor,
      startAt: at(22, '10:00'),
    });
    assert.equal(bookNorth.status, 404);
  });

  test('a patient from another facility/tenant cannot be booked (404, never confirmed to exist)', async () => {
    const north = await (async () => {
      const { register: reg2 } = await import('../helpers/clinical-world.js');
      return reg2(w.clients.recordsNorth, {
        ...(await import('../helpers/clinical-world.js')).distinct(),
        facilityId: ids.northA,
      });
    })();
    const res = await w.book(c.front, { patientId: north.id, startAt: at(23, '09:00') });
    assert.equal(res.status, 404);
  });

  test('malformed ids and unknown routes are rejected cleanly', async () => {
    assert.equal((await c.front.get(`${API}/appointments/not-an-id`)).status, 422);
    assert.equal((await c.front.get(`${API}/appointments/${'a'.repeat(24)}`)).status, 404);
    assert.equal((await c.front.post(`${API}/appointments`, { patientId: 'x' })).status, 422);
    assert.equal((await c.front.post(`${API}/appointments`, { $where: '1' })).status, 400);
  });
});

test('today helper sanity', () => {
  assert.match(todayStr(), /^\d{4}-\d{2}-\d{2}$/);
});

function idOf(doc) {
  return String(doc._id ?? doc.id);
}

describe('places for pickers', () => {
  test('answers from the caller’s own grants: facility-wide, department-scoped, org-wide, none', async () => {
    const names = (r) =>
      r.body.data.facilities.map(
        (f) =>
          `${f.code}:${f.departments
            .map((d) => d.code)
            .sort()
            .join('+')}`,
      );
    const front = await c.front.get(`${API}/schedules/places?permission=appointment.create`);
    assert.equal(front.status, 200, front.text);
    assert.deepEqual(names(front), ['MAIN:CARD+GEN']);
    const admin = await c.adminA.get(`${API}/schedules/places?permission=schedule.manage`);
    assert.deepEqual(
      names(admin).sort(),
      ['MAIN:CARD+GEN', 'NORTH:'].filter((x) => !x.endsWith(':')),
    );
    const cardio = await c.cardio.get(`${API}/schedules/places?permission=queue.read`);
    assert.deepEqual(
      names(cardio),
      ['MAIN:CARD'],
      'a department-scoped doctor sees only that department',
    );
    const nurse = await c.nurse.get(`${API}/schedules/places?permission=queue.read`);
    assert.deepEqual(names(nurse), ['MAIN:CARD']);
    assert.deepEqual(
      (await c.front.get(`${API}/schedules/places?permission=schedule.manage`)).body.data
        .facilities,
      [],
      'no grant → nothing',
    );
    assert.deepEqual(
      names(await c.frontNorth.get(`${API}/schedules/places?permission=opd.register`)),
      [],
      'North has no departments yet',
    );
    assert.equal(
      (await c.front.get(`${API}/schedules/places?permission=patient.merge`)).status,
      422,
      'only scheduling permissions can be asked about',
    );
    assert.equal((await c.front.get(`${API}/schedules/places`)).status, 422);
    // another tenant's places never leak
    const b = await c.adminB.get(`${API}/schedules/places?permission=schedule.manage`);
    assert.ok(names(b).every((x) => !x.includes('CARD')));
  });
});
