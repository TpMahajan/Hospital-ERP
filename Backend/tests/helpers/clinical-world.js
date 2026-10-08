import assert from 'node:assert/strict';
import { createUser } from './harness.js';
import { buildPatientWorld, API, distinct, register, idOf } from './patient-world.js';
import { addDays, localDateOf, zonedToUtc } from '../../src/core/time/zoned.js';
import { Appointment } from '../../src/modules/appointments/appointment.model.js';
import { Department } from '../../src/modules/organizations/organization.model.js';
import { Patient } from '../../src/modules/patients/patient.model.js';
import { User } from '../../src/modules/users/user.model.js';

export { API, idOf, register, distinct };

const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const fullWeek = (ranges = [{ start: '00:00', end: '23:45' }]) =>
  ALL_DAYS.map((day) => ({ day, ranges }));

/** Test organizations use the UTC zone, so "local" and UTC coincide. */
export const todayStr = () => localDateOf(new Date(), 'UTC');
export const dayStr = (offset) => addDays(todayStr(), offset);
/** ISO instant for `HH:MM` on the day `offset` days from today. */
export const at = (offset, hhmm) => zonedToUtc(dayStr(offset), hhmm, 'UTC').toISOString();

/**
 * The Phase 3 world: the patient world plus the clinical staff the OPD workflow needs.
 *
 *   front        receptionist  @ A/MAIN                (from the patient world)
 *   frontNorth   receptionist  @ A/NORTH
 *   cardio       doctor        @ A/MAIN/CARD (dept)    (from the patient world)
 *   cardio2      doctor        @ A/MAIN/CARD (dept)
 *   docGen       doctor        @ A/MAIN/GEN (dept)
 *   nurse        nurse         @ A/MAIN/CARD (dept)
 *   adminA       hospital_admin @ org A                (from the Phase 1 world)
 *   docB, frontB                 org B (other tenant)
 */
export async function buildClinicalWorld(app) {
  const w = await buildPatientWorld(app);
  const { A, B } = w;
  A.cardiology =
    A.cardiology ?? (await Department.findOne({ organizationId: A.org._id, code: 'CARD' }));
  const deptScope = (org, facility, dept) => ({
    organizationId: org.org._id,
    facilityIds: [facility._id],
    departmentIds: [dept._id],
  });
  const facScope = (org, facility) => ({
    organizationId: org.org._id,
    facilityIds: [facility._id],
  });

  async function add(key, email, { roleKey, scope, org }) {
    w.users[key] = await createUser(app.hasher, {
      email,
      roleKey,
      scope,
      organizationId: org.org._id,
    });
    const client = app.client();
    const res = await client.login(email);
    assert.equal(res.status, 200, `login ${email}: ${res.text}`);
    w.clients[key] = client;
  }

  await add('cardio2', 'cardio2@a.example', {
    roleKey: 'doctor',
    scope: deptScope(A, A.facility, A.cardiology),
    org: A,
  });
  await add('docGen', 'docgen@a.example', {
    roleKey: 'doctor',
    scope: deptScope(A, A.facility, A.dept),
    org: A,
  });
  await add('nurse', 'nurse@a.example', {
    roleKey: 'nurse',
    scope: deptScope(A, A.facility, A.cardiology),
    org: A,
  });
  await add('frontNorth', 'front.north@a.example', {
    roleKey: 'receptionist',
    scope: facScope(A, A.facility2),
    org: A,
  });
  await add('docB', 'doc@b.example', { roleKey: 'doctor', scope: facScope(B, B.facility), org: B });
  await add('frontB', 'front@b.example', {
    roleKey: 'receptionist',
    scope: facScope(B, B.facility),
    org: B,
  });

  const ids = {
    ...w.ids,
    doctor: idOf(w.users.cardio),
    doctor2: idOf(w.users.cardio2),
    docGen: idOf(w.users.docGen),
  };

  /** Full-week, all-day schedule so a slot exists whatever time the suite runs. */
  async function schedule(
    provider = 'cardio',
    { facilityId, departmentId, slotMinutes = 15, weekly } = {},
  ) {
    const res = await w.clients.adminA.post(`${API}/schedules`, {
      facilityId: facilityId ?? ids.mainA,
      departmentId: departmentId ?? ids.cardA,
      providerId: idOf(w.users[provider]),
      slotMinutes,
      weekly: weekly ?? fullWeek(),
    });
    assert.equal(res.status, 201, res.text);
    return res.body.data;
  }

  /** A registered patient at MAIN (so reception, the doctors of MAIN and the nurse can see them). */
  async function patientAtMain(overrides = {}) {
    const p = await register(w.clients.recordsMain, {
      ...distinct(overrides),
      facilityId: ids.mainA,
    });
    return p;
  }

  async function book(
    client,
    { patientId, providerId = ids.doctor, startAt, type, reason, departmentId = ids.cardA },
  ) {
    return client.post(`${API}/appointments`, {
      patientId,
      facilityId: ids.mainA,
      departmentId,
      providerId,
      startAt,
      ...(type ? { type } : {}),
      ...(reason ? { reason } : {}),
    });
  }

  /**
   * An appointment for TODAY inserted directly (the booking rule refuses a slot in the past, and "now" is a moving target);
   * used by check-in tests. `n` offsets the slot so each call is a distinct slot.
   */
  let slotSeq = 0;
  async function todayAppointment(patientId, { provider = 'cardio', status = 'scheduled' } = {}) {
    slotSeq += 1;
    const hh = String(Math.floor(slotSeq / 4)).padStart(2, '0');
    const mm = String((slotSeq % 4) * 15).padStart(2, '0');
    const startAt = new Date(at(0, `${hh}:${mm}`));
    return Appointment.create({
      organizationId: A.org._id,
      facilityId: A.facility._id,
      departmentId: A.cardiology._id,
      patientId,
      providerId: w.users[provider]._id,
      number: `APT-T${String(slotSeq).padStart(5, '0')}`,
      startAt,
      endAt: new Date(startAt.getTime() + 15 * 60000),
      localDate: todayStr(),
      startTime: `${hh}:${mm}`,
      timezone: 'UTC',
      status,
      history: [{ to: status, at: new Date() }],
    });
  }

  /** Link the single patient login to a patient, first releasing any earlier link (the link is one-to-one). */
  async function relinkPatient(patientId) {
    await Patient.updateMany({ userId: w.users.patientUser._id }, { $unset: { userId: '' } });
    await User.updateOne({ _id: w.users.patientUser._id }, { $unset: { patientId: '' } });
    await w.linkPatient(patientId);
  }

  return { ...w, ids, schedule, patientAtMain, book, todayAppointment, linkPatient: relinkPatient };
}

export const codes = (res) => (res.body?.error?.details ?? []).map((d) => d.code);
