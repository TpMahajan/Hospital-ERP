import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  ENCOUNTER_STATUSES,
  ENCOUNTER_TRANSITIONS,
  PRIORITY_RANK,
  QUEUE_STATUSES,
  QUEUE_TRANSITIONS,
  SLOT_HOLDING_STATUSES,
  VISIT_PRIORITIES,
  VITAL_RANGES,
  canTransition,
  computeBmi,
} from '@hospital-erp/shared';
import {
  addDays,
  daysBetween,
  hhmm,
  localDateOf,
  localTimeOf,
  minutesOf,
  weekdayOf,
  zonedToUtc,
} from '../../src/core/time/zoned.js';
import {
  clash,
  patternProblems,
  slotsForDate,
} from '../../src/modules/scheduling/schedule.rules.js';
import {
  toAppointmentDto,
  toSelfAppointmentDto,
} from '../../src/modules/appointments/appointment.dto.js';
import { toEncounterDto } from '../../src/modules/encounters/encounter.dto.js';
import { buildAccessContext } from '../../src/modules/rbac/access.js';

const allowAll = (...codes) => ({
  can: (c) => codes.includes(c),
});

describe('status tables', () => {
  for (const [name, statuses, table] of [
    ['appointment', APPOINTMENT_STATUSES, APPOINTMENT_TRANSITIONS],
    ['queue', QUEUE_STATUSES, QUEUE_TRANSITIONS],
    ['encounter', ENCOUNTER_STATUSES, ENCOUNTER_TRANSITIONS],
  ]) {
    test(`${name}: every status has a row and every target is a known status`, () => {
      assert.deepEqual(Object.keys(table).sort(), [...statuses].sort());
      for (const [from, targets] of Object.entries(table))
        for (const to of targets) assert.ok(statuses.includes(to), `${from} → ${to}`);
    });
    test(`${name}: terminal states have no way out and nothing returns to the start`, () => {
      for (const terminal of ['completed', 'cancelled'])
        if (table[terminal]) assert.deepEqual(table[terminal], [], terminal);
      assert.equal(canTransition(table, 'completed', statuses[0]), false);
    });
  }

  test('appointments: only live states hold a slot; cancelled, missed and rescheduled free it', () => {
    for (const s of ['cancelled', 'no_show', 'rescheduled'])
      assert.equal(SLOT_HOLDING_STATUSES.includes(s), false, s);
    for (const s of ['scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed'])
      assert.equal(SLOT_HOLDING_STATUSES.includes(s), true, s);
  });

  test('appointments: status is reachable only through the documented path', () => {
    assert.equal(canTransition(APPOINTMENT_TRANSITIONS, 'scheduled', 'completed'), false);
    assert.equal(canTransition(APPOINTMENT_TRANSITIONS, 'cancelled', 'scheduled'), false);
    assert.equal(canTransition(APPOINTMENT_TRANSITIONS, 'no_show', 'checked_in'), false);
    assert.equal(canTransition(APPOINTMENT_TRANSITIONS, 'in_progress', 'scheduled'), false);
    assert.equal(canTransition(APPOINTMENT_TRANSITIONS, 'checked_in', 'in_progress'), true);
  });

  test('queue: a patient cannot jump from waiting to completed; encounter cannot skip the consultation', () => {
    assert.equal(canTransition(QUEUE_TRANSITIONS, 'waiting', 'completed'), false);
    assert.equal(canTransition(QUEUE_TRANSITIONS, 'skipped', 'in_consultation'), false);
    assert.equal(canTransition(ENCOUNTER_TRANSITIONS, 'waiting', 'completed'), false);
    assert.equal(canTransition(ENCOUNTER_TRANSITIONS, 'registered', 'in_consultation'), false);
  });

  test('priority ranks are strictly ordered and cover every priority', () => {
    const ranks = VISIT_PRIORITIES.map((p) => PRIORITY_RANK[p]);
    assert.deepEqual(
      ranks,
      [...ranks].sort((a, b) => a - b),
    );
    assert.equal(new Set(ranks).size, VISIT_PRIORITIES.length);
  });
});

describe('vitals vocabulary', () => {
  test('ranges are plausibility limits with sane bounds, and BMI is computed or null', () => {
    for (const [k, r] of Object.entries(VITAL_RANGES)) assert.ok(r.min < r.max, k);
    assert.equal(computeBmi(170, 68.5), 23.7);
    assert.equal(computeBmi(undefined, 70), null);
    assert.equal(computeBmi(180, undefined), null);
  });
});

describe('zoned time', () => {
  test('a local clock time maps to the right UTC instant in a fixed-offset zone', () => {
    assert.equal(
      zonedToUtc('2030-03-04', '09:30', 'Asia/Kolkata').toISOString(),
      '2030-03-04T04:00:00.000Z',
    );
    assert.equal(localDateOf(new Date('2030-03-04T20:30:00Z'), 'Asia/Kolkata'), '2030-03-05');
    assert.equal(localTimeOf(new Date('2030-03-04T20:30:00Z'), 'Asia/Kolkata'), '02:00');
  });

  test('daylight saving: before/after the change use different offsets; a skipped hour resolves forward; round trip holds', () => {
    // New York 2030: DST starts 2030-03-10 02:00 → 03:00
    assert.equal(
      zonedToUtc('2030-03-09', '09:00', 'America/New_York').toISOString(),
      '2030-03-09T14:00:00.000Z',
    );
    assert.equal(
      zonedToUtc('2030-03-11', '09:00', 'America/New_York').toISOString(),
      '2030-03-11T13:00:00.000Z',
    );
    const gap = zonedToUtc('2030-03-10', '02:30', 'America/New_York');
    assert.equal(
      localTimeOf(gap, 'America/New_York'),
      '03:30',
      'a nonexistent time lands just after the gap',
    );
    // clocks fall back on 2030-11-03: 01:30 happens twice → the first occurrence (still daylight time)
    assert.equal(
      zonedToUtc('2030-11-03', '01:30', 'America/New_York').toISOString(),
      '2030-11-03T05:30:00.000Z',
    );
    // a schedule never offers a slot inside the skipped hour, and never two slots at the same instant
    const sched = {
      status: 'active',
      slotMinutes: 60,
      weekly: [{ day: 'sun', ranges: [{ start: '00:00', end: '06:00' }] }],
    };
    const slots = slotsForDate(sched, '2030-03-10', 'America/New_York');
    assert.deepEqual(
      slots.map((x) => x.startTime),
      ['00:00', '01:00', '03:00', '04:00', '05:00'],
    );
    assert.equal(new Set(slots.map((x) => x.startAt.getTime())).size, slots.length);
    for (const t of ['00:00', '08:15', '12:00', '23:45']) {
      const u = zonedToUtc('2030-11-03', t, 'America/New_York'); // fall-back day
      assert.equal(localDateOf(u, 'America/New_York'), '2030-11-03');
    }
  });

  test('calendar arithmetic: month ends, leap years, weekdays, differences', () => {
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addDays('2029-02-28', 1), '2029-03-01');
    assert.equal(addDays('2030-12-31', 1), '2031-01-01');
    assert.equal(addDays('2030-03-01', -1), '2030-02-28');
    assert.equal(weekdayOf('2030-03-04'), 'mon');
    assert.equal(weekdayOf('2030-03-10'), 'sun');
    assert.equal(daysBetween('2030-03-01', '2030-03-31'), 30);
    assert.equal(minutesOf('09:30'), 570);
    assert.equal(hhmm(570), '09:30');
  });
});

describe('schedule rules', () => {
  const schedule = {
    status: 'active',
    slotMinutes: 20,
    weekly: [
      {
        day: 'mon',
        ranges: [
          { start: '09:00', end: '10:00' },
          { start: '14:00', end: '14:45' },
        ],
      },
      { day: 'tue', ranges: [{ start: '09:00', end: '09:30' }] },
    ],
  };

  test('slots follow the grid, never run past the end of a session, and skip days without sessions', () => {
    const mon = slotsForDate(schedule, '2030-03-04', 'UTC');
    assert.deepEqual(
      mon.map((s) => s.startTime),
      ['09:00', '09:20', '09:40', '14:00', '14:20'],
    );
    assert.equal(
      mon.at(-1).endTime,
      '14:40',
      'the 14:40–15:00 slot would overrun 14:45 and is not offered',
    );
    assert.equal(
      slotsForDate(schedule, '2030-03-06', 'UTC').length,
      0,
      'Wednesday has no sessions',
    );
    assert.equal(slotsForDate(schedule, '2030-03-05', 'UTC').length, 1);
  });

  test('validity windows and the active flag switch a schedule off', () => {
    assert.equal(
      slotsForDate({ ...schedule, validFrom: '2030-03-05' }, '2030-03-04', 'UTC').length,
      0,
    );
    assert.equal(
      slotsForDate({ ...schedule, validTo: '2030-03-03' }, '2030-03-04', 'UTC').length,
      0,
    );
    assert.equal(slotsForDate({ ...schedule, status: 'inactive' }, '2030-03-04', 'UTC').length, 0);
  });

  test('slot instants honour the zone', () => {
    const [first] = slotsForDate(schedule, '2030-03-04', 'Asia/Kolkata');
    assert.equal(first.startAt.toISOString(), '2030-03-04T03:30:00.000Z');
    assert.equal(first.endAt.getTime() - first.startAt.getTime(), 20 * 60000);
  });

  test('pattern problems: inverted and overlapping sessions are reported with a path', () => {
    const bad = patternProblems([
      { day: 'mon', ranges: [{ start: '10:00', end: '09:00' }] },
      {
        day: 'tue',
        ranges: [
          { start: '09:00', end: '11:00' },
          { start: '10:30', end: '12:00' },
        ],
      },
    ]);
    assert.equal(bad.length, 2);
    assert.ok(bad.every((p) => p.path.startsWith('weekly.')));
    assert.deepEqual(patternProblems(schedule.weekly), []);
  });

  test('a provider cannot be in two places at once: overlap detection respects day, hour and validity window', () => {
    const a = { ...schedule };
    const b = { weekly: [{ day: 'mon', ranges: [{ start: '09:30', end: '11:00' }] }] };
    assert.deepEqual(clash(a, b), { day: 'mon', from: '09:30', to: '10:00' });
    assert.equal(
      clash(a, { weekly: [{ day: 'mon', ranges: [{ start: '10:00', end: '11:00' }] }] }),
      null,
      'touching is not overlapping',
    );
    assert.equal(
      clash(a, { weekly: [{ day: 'wed', ranges: [{ start: '09:00', end: '10:00' }] }] }),
      null,
    );
    assert.equal(
      clash({ ...a, validTo: '2030-01-01' }, { ...b, validFrom: '2030-02-01' }),
      null,
      'disjoint validity windows never clash',
    );
  });
});

describe('DTO shapes', () => {
  const base = {
    _id: 'a'.repeat(24),
    organizationId: 'o'.repeat(24),
    facilityId: 'f'.repeat(24),
    departmentId: 'd'.repeat(24),
    patientId: 'p'.repeat(24),
    providerId: 'u'.repeat(24),
    number: 'APT-000001',
    status: 'scheduled',
    type: 'consultation',
    source: 'reception',
    startAt: new Date(Date.now() + 86400000),
    endAt: new Date(Date.now() + 86400000 + 900000),
    localDate: '2030-01-01',
    startTime: '09:00',
    timezone: 'UTC',
    notes: 'INTERNAL NOTE',
    history: [{ to: 'scheduled', at: new Date(), by: 'x'.repeat(24) }],
    cancellation: { at: new Date(), by: 'z'.repeat(24), reason: 'staff comment' },
  };

  test('staff actions follow status AND permission; check-in only offers itself today', () => {
    const reception = allowAll(
      'appointment.update',
      'appointment.cancel',
      'appointment.manage',
      'opd.checkin',
    );
    const dto = toAppointmentDto(base, { access: reception });
    assert.deepEqual(dto.actions.sort(), ['cancel', 'confirm', 'edit', 'reschedule']);
    const today = new Date();
    const iso = today.toISOString().slice(0, 10);
    const todays = toAppointmentDto(
      {
        ...base,
        localDate: iso,
        startAt: new Date(today.getTime() - 60000),
        endAt: new Date(today.getTime() + 60000),
      },
      { access: reception, now: today },
    );
    assert.ok(todays.actions.includes('check_in') && todays.actions.includes('no_show'));
    assert.deepEqual(
      toAppointmentDto({ ...base, status: 'cancelled' }, { access: reception }).actions,
      [],
    );
    assert.deepEqual(
      toAppointmentDto(base, { access: allowAll() }).actions,
      [],
      'no permission → no actions',
    );
  });

  test('the patient view carries no internal notes, history, staff ids or staff comments', () => {
    const self = toSelfAppointmentDto(
      { ...base, status: 'cancelled' },
      {
        provider: { displayName: 'Dr X', designation: 'Cardiologist' },
        facility: { name: 'Main' },
        department: { name: 'Cardiology' },
        patientUserId: 'q'.repeat(24),
      },
    );
    const raw = JSON.stringify(self);
    for (const secret of [
      'INTERNAL NOTE',
      'staff comment',
      'history',
      'providerId',
      'createdBy',
      'patientId',
      'organizationId',
      'u'.repeat(24),
    ])
      assert.equal(raw.includes(secret), false, secret);
    assert.equal(self.cancelledBy, 'hospital');
    assert.equal(
      toSelfAppointmentDto(
        { ...base, status: 'cancelled', cancellation: { by: 'q'.repeat(24) } },
        { patientUserId: 'q'.repeat(24) },
      ).cancelledBy,
      'patient',
    );
  });

  test('encounter DTO never includes clinical content and hints only what the caller may do', () => {
    const e = {
      _id: 'e'.repeat(24),
      organizationId: 'o',
      facilityId: 'f',
      departmentId: 'd',
      patientId: 'p',
      status: 'in_consultation',
      number: 'ENC-1',
      type: 'opd',
      source: 'walk_in',
      priority: 'routine',
      consultation: { chiefComplaint: 'SECRET', revision: 3 },
    };
    const dto = toEncounterDto(e, {
      access: allowAll('encounter.complete', 'clinical.write', 'encounter.update'),
    });
    assert.equal(JSON.stringify(dto).includes('SECRET'), false);
    assert.deepEqual(dto.actions.sort(), ['cancel', 'complete']);
    assert.equal(dto.permissions.clinicalRead, false);
    assert.deepEqual(
      toEncounterDto(
        { ...e, status: 'completed' },
        { access: allowAll('encounter.complete', 'clinical.write', 'encounter.update') },
      ).actions,
      [],
    );
  });

  test('the access engine really does keep reception away from clinical permissions (templates)', async () => {
    const { ROLE_TEMPLATES, expandPermissionPatterns } = await import('@hospital-erp/shared');
    const perms = (key) =>
      new Set(expandPermissionPatterns(ROLE_TEMPLATES.find((r) => r.key === key).patterns));
    const reception = perms('receptionist');
    for (const p of [
      'clinical.read',
      'clinical.write',
      'vitals.read',
      'vitals.write',
      'diagnosis.read',
      'diagnosis.write',
      'prescription.read',
      'prescription.write',
      'encounter.create',
      'encounter.update',
      'encounter.complete',
    ])
      assert.equal(reception.has(p), false, `receptionist must not hold ${p}`);
    for (const p of [
      'appointment.create',
      'opd.checkin',
      'opd.register',
      'queue.manage',
      'patient.read',
    ])
      assert.equal(reception.has(p), true, p);
    const nurse = perms('nurse');
    for (const p of ['vitals.write', 'queue.read', 'encounter.read'])
      assert.equal(nurse.has(p), true, p);
    for (const p of [
      'clinical.write',
      'diagnosis.write',
      'prescription.write',
      'appointment.create',
    ])
      assert.equal(nurse.has(p), false, `nurse must not hold ${p}`);
    const doctor = perms('doctor');
    for (const p of [
      'encounter.complete',
      'clinical.write',
      'diagnosis.write',
      'prescription.write',
      'vitals.write',
    ])
      assert.equal(doctor.has(p), true, p);
    for (const p of ['schedule.manage', 'appointment.create', 'opd.checkin'])
      assert.equal(doctor.has(p), false, `doctor must not hold ${p}`);
    const patient = perms('patient');
    assert.equal(patient.has('self.appointment.read'), true);
    for (const p of ['appointment.read', 'encounter.read', 'clinical.read'])
      assert.equal(patient.has(p), false, p);
    assert.ok(buildAccessContext('u', [], new Map()).permissions.length === 0);
  });
});
