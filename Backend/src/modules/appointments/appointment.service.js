import {
  APPOINTMENT_TRANSITIONS,
  AUDIT_EVENTS,
  SLOT_HOLDING_STATUSES,
  canTransition,
} from '@hospital-erp/shared';
import { between, gt, inList, lt, ne } from '../../core/db/query.js';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { addDays, localDateOf, localTimeOf } from '../../core/time/zoned.js';
import { allOf, paginate } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Patient } from '../patients/patient.model.js';
import { loadIdentityPatients } from '../patients/patient-identity.js';
import { searchFilter } from '../../core/db/searchable.js';
import { acquireLock, nextNumber } from '../numbering/counter.model.js';
import { DoctorSchedule, ScheduleBlock } from '../scheduling/schedule.model.js';
import { slotsForDate } from '../scheduling/schedule.rules.js';
import { Encounter } from '../encounters/encounter.model.js';
import { Facility } from '../organizations/organization.model.js';
import { Appointment } from './appointment.model.js';
import { toAppointmentDto, toSelfAppointmentDto } from './appointment.dto.js';

const invalid = (path, message, code = 'invalid') => ({ path, message, code });
const ACTIVE_PLANNED = ['scheduled', 'confirmed'];

/** `$set` for a status change. `holdsSlot` is derived by a validate hook that `findOneAndUpdate` does not run — so it is set here. */
const statusSet = (to, extra = {}) => ({
  status: to,
  holdsSlot: SLOT_HOLDING_STATUSES.includes(to),
  ...extra,
});

/**
 * Appointments (ADR-0026). The server owns every rule; the web screens only advise.
 *
 *  - A slot is claimed inside a transaction that first takes a per-provider-day lock, then re-validates the schedule grid,
 *    the booking window, blocks, the provider's other bookings and the patient's own overlapping bookings. A partial
 *    unique index on (provider, start) is the database-level backstop for the same-slot race.
 *  - Status moves only through explicit actions validated against `APPOINTMENT_TRANSITIONS`; each is an atomic
 *    compare-and-set on the current status, so two staff acting at once get one winner and one clean 409.
 *  - Reschedule never edits a booking in place: it retires the old one (`rescheduled`) and creates a new one, linked both ways.
 *  - The patient is referenced, never copied; booking also associates the patient with the facility/department so the
 *    clinicians who will see them can open the record (Phase 2 association model).
 */
export function createAppointmentService({
  audit,
  guards,
  placement,
  providers,
  patients,
  timeline,
  notifications,
  events,
  settings,
  db,
}) {
  // ------------------------------------------------------------------------------------------ helpers
  const targetOf = (a) => ({
    organizationId: a.organizationId,
    facilityId: a.facilityId,
    departmentId: a.departmentId,
  });

  async function load(access, id, { session } = {}) {
    const a = await Appointment.findOne({ _id: id }).session(session ?? null);
    if (!a || !access.can('appointment.read', targetOf(a))) throw notFound('Appointment not found');
    return a;
  }

  async function loadFor(access, id, permission, opts) {
    const a = await load(access, id, opts);
    if (!access.can(permission, targetOf(a))) await guards.deny(permission, targetOf(a));
    return a;
  }

  function notStatus(a, to) {
    return conflict(`This appointment is ${a.status.replace('_', ' ')} and cannot be ${to}`, {
      details: [invalid('status', `Appointment is ${a.status}`, 'invalid_transition')],
    });
  }

  async function decorate(access, items, { withEncounters = false } = {}) {
    const [identities, provs, names, encounters] = await Promise.all([
      loadIdentityPatients(items.map((a) => a.patientId)),
      providers.names(items.map((a) => a.providerId)),
      placement.names(items),
      withEncounters
        ? Encounter.find(
            { _id: inList(items.map((a) => a.encounterId).filter(Boolean)) },
            { number: 1, status: 1 },
          ).lean()
        : [],
    ]);
    const enc = new Map(encounters.map((e) => [String(e._id), e]));
    const now = new Date();
    return items.map((a) => {
      const dto = toAppointmentDto(a, {
        patient: identities.get(String(a.patientId)),
        provider: provs.get(String(a.providerId)),
        facility: names.facilities.get(String(a.facilityId)),
        department: names.departments.get(String(a.departmentId)),
        access,
        now,
      });
      const e = a.encounterId ? enc.get(String(a.encounterId)) : null;
      if (withEncounters)
        dto.encounter =
          e && access.can('encounter.read', targetOf(a))
            ? { id: String(e._id), number: e.number, status: e.status }
            : null;
      return dto;
    });
  }

  const auditAppointment = (event, a, { metadata, reason, changes } = {}) =>
    audit.record({
      event,
      organizationId: a.organizationId,
      facilityId: a.facilityId,
      target: { type: 'Appointment', id: a._id },
      reason,
      metadata: {
        number: a.number,
        departmentId: String(a.departmentId),
        providerId: String(a.providerId),
        ...metadata,
      },
      changes,
    });

  function pushHistory(from, to, by, reason) {
    return { from, to, at: new Date(), by, ...(reason ? { reason } : {}) };
  }

  /** Notify the patient's portal login, if there is one. Never fails the operation. */
  async function notifyPatient(a, type, title, body) {
    const patient = await Patient.findOne({ _id: a.patientId }, { userId: 1 }).lean();
    if (!patient?.userId) return;
    await notifications.notify({
      organizationId: a.organizationId,
      userIds: [patient.userId],
      type,
      title,
      body,
      ref: { type: 'appointment', id: String(a._id) },
    });
  }

  const when = (a) => `${a.localDate} at ${a.startTime}`;

  // ------------------------------------------------------------------------------------------ the slot rule
  /**
   * The booking rule, re-run inside the transaction. Throws a field-level 422 for a request that can never be valid
   * (not a slot, in the past, outside the window) and a 409 for a slot somebody else holds right now.
   */
  async function assertSlotBookable(
    { place, providerId, patientId, startAt, ignoreAppointmentId },
    { session },
  ) {
    const schedule = await DoctorSchedule.findOne({
      providerId,
      facilityId: place.facility._id,
      departmentId: place.department._id,
      status: 'active',
    }).session(session);
    if (!schedule)
      throw validationError([
        invalid('providerId', 'This provider has no active schedule here', 'no_schedule'),
      ]);
    const tz = place.timezone;
    const date = localDateOf(startAt, tz);
    const slot = slotsForDate(schedule, date, tz).find(
      (s) => s.startAt.getTime() === startAt.getTime(),
    );
    if (!slot)
      throw validationError([
        invalid('startAt', 'That time is not an available slot for this provider', 'invalid_slot'),
      ]);
    const now = new Date();
    if (slot.startAt <= now)
      throw validationError([invalid('startAt', 'That time has already passed', 'past')]);
    const windowDays = await settings.resolve(
      place.organizationId,
      'appointment.booking_window_days',
      place.facility._id,
    );
    if (date > addDays(localDateOf(now, tz), windowDays))
      throw validationError([
        invalid(
          'startAt',
          `Appointments can be booked up to ${windowDays} days ahead`,
          'outside_window',
        ),
      ]);
    const overlapping = { startAt: lt(slot.endAt), endAt: gt(slot.startAt) };
    const ignore = ignoreAppointmentId ? { _id: ne(ignoreAppointmentId) } : {};
    const [blocked, taken, patientBusy] = await Promise.all([
      ScheduleBlock.countDocuments({
        providerId,
        facilityId: place.facility._id,
        status: 'active',
        ...overlapping,
      }).session(session),
      Appointment.countDocuments({
        providerId,
        holdsSlot: true,
        ...overlapping,
        ...ignore,
      }).session(session),
      Appointment.countDocuments({
        patientId,
        status: inList(ACTIVE_PLANNED),
        ...overlapping,
        ...ignore,
      }).session(session),
    ]);
    if (blocked)
      throw conflict('The provider is unavailable at that time', {
        details: [invalid('startAt', 'The provider is unavailable then', 'slot_blocked')],
      });
    if (taken)
      throw conflict('That slot was just taken — please choose another time', {
        details: [invalid('startAt', 'That slot is no longer available', 'slot_taken')],
      });
    if (patientBusy)
      throw conflict('The patient already has an appointment at that time', {
        details: [invalid('patientId', 'Overlaps another appointment', 'patient_busy')],
      });
    return slot;
  }

  const lockKey = (providerId, date) => `slot.${providerId}.${date}`;

  /** Association is idempotent; retried because two concurrent writers of one patient can collide on its version. */
  async function associatePatient(patientId, place, actorUserId) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const patient = await Patient.findOne({ _id: patientId, deletedAt: null });
        if (!patient) return;
        await patients.associate(
          patient,
          { facilityId: place.facility._id, departmentId: place.department._id },
          { actorUserId },
        );
        return;
      } catch (err) {
        if (err?.name !== 'VersionError' || attempt === 2) throw err;
      }
    }
  }

  // ------------------------------------------------------------------------------------------ book
  async function book(access, body) {
    const place = await placement.resolve(access, 'appointment.create', body);
    const patient = await patients.load(body.patientId);
    patients.assertVisible(access, patient);
    if (String(patient.organizationId) !== String(place.organizationId))
      throw notFound('Patient not found');
    if (patient.status !== 'active')
      throw conflict('Only active patients can be booked', {
        details: [invalid('patientId', `Patient is ${patient.status}`, 'patient_not_active')],
      });
    await providers.assertProvider(place.organizationId, body.providerId, place.target);
    const startAt = new Date(body.startAt);
    const date = localDateOf(startAt, place.timezone);

    const appointment = await db.withTransaction(async (session) => {
      await acquireLock(place.organizationId, lockKey(body.providerId, date), { session });
      const slot = await assertSlotBookable(
        { place, providerId: body.providerId, patientId: patient._id, startAt },
        { session },
      );
      const doc = new Appointment({
        organizationId: place.organizationId,
        facilityId: place.facility._id,
        departmentId: place.department._id,
        patientId: patient._id,
        providerId: body.providerId,
        number: await nextNumber(place.organizationId, 'appointment.number', 'APT', { session }),
        type: body.type,
        source: body.source,
        startAt: slot.startAt,
        endAt: slot.endAt,
        localDate: date,
        startTime: localTimeOf(slot.startAt, place.timezone),
        timezone: place.timezone,
        reason: body.reason,
        notes: body.notes,
        history: [pushHistory(null, 'scheduled', access.userId)],
        createdBy: access.userId,
        updatedBy: access.userId,
      });
      try {
        await doc.save({ session });
      } catch (err) {
        if (err?.code === 11000)
          throw conflict('That slot was just taken — please choose another time', {
            details: [invalid('startAt', 'That slot is no longer available', 'slot_taken')],
          });
        throw err;
      }
      await timeline.record(
        {
          organizationId: doc.organizationId,
          patientId: doc.patientId,
          facilityId: doc.facilityId,
          actorUserId: access.userId,
          type: 'appointment.booked',
          summary: `Appointment ${doc.number} booked for ${when(doc)}`,
          ref: { type: 'appointment', id: String(doc._id) },
        },
        { session },
      );
      return doc;
    });

    await associatePatient(patient._id, place, access.userId);
    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_CREATED, appointment, {
      metadata: {
        type: appointment.type,
        source: appointment.source,
        localDate: appointment.localDate,
      },
    });
    events.appointment(appointment);
    await notifyPatient(
      appointment,
      'appointment.booked',
      'Appointment booked',
      `Your appointment ${appointment.number} is booked for ${when(appointment)}.`,
    );
    return (await decorate(access, [appointment], { withEncounters: true }))[0];
  }

  // ------------------------------------------------------------------------------------------ reading
  function listFilter(access, q) {
    const parts = [scopeFilter(access, 'appointment.read')];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ departmentId: q.departmentId });
    if (q.providerId) parts.push({ providerId: q.providerId });
    if (q.patientId) parts.push({ patientId: q.patientId });
    if (q.status) parts.push({ status: inList(q.status) });
    if (q.type) parts.push({ type: q.type });
    if (q.from || q.to) parts.push({ localDate: between(q.from, q.to) });
    return parts;
  }

  /** Patient search is resolved through the patients' own visibility rule, then applied as an id list (bounded). */
  async function patientIdsFor(access, text) {
    const t = text.trim();
    const textFilter = /^[A-Za-z]{2,10}-\d{3,}$/.test(t)
      ? { mrn: t.toUpperCase() }
      : searchFilter(t);
    const found = await Patient.find(
      allOf({ deletedAt: null }, patients.visibilityFilter(access, 'patient.read'), textFilter),
      { _id: 1 },
    )
      .limit(200)
      .lean();
    return found.map((p) => p._id);
  }

  async function list(access, query) {
    const parts = listFilter(access, query);
    if (query.q) parts.push({ patientId: inList(await patientIdsFor(access, query.q)) });
    const sort = [[query.sort.replace('-', ''), query.sort.startsWith('-') ? -1 : 1]];
    const { items, total } = await paginate(Appointment, {
      filter: allOf(...parts),
      sort,
      page: query.page,
      limit: query.limit,
    });
    return { items: await decorate(access, items, { withEncounters: true }), total };
  }

  /** Compact items for the calendar grid (a bounded date window, no encounter lookups, no identity extras). */
  async function calendar(access, query) {
    const parts = listFilter(access, query);
    if (query.q) parts.push({ patientId: inList(await patientIdsFor(access, query.q)) });
    const filter = allOf(...parts);
    const [items, total] = await Promise.all([
      Appointment.find(filter, {
        number: 1,
        status: 1,
        type: 1,
        startAt: 1,
        endAt: 1,
        localDate: 1,
        startTime: 1,
        patientId: 1,
        providerId: 1,
        facilityId: 1,
        departmentId: 1,
        organizationId: 1,
        reason: 1,
      })
        .sort({ startAt: 1, _id: 1 })
        .limit(1000)
        .lean(),
      Appointment.countDocuments(filter),
    ]);
    const [identities, provs] = await Promise.all([
      loadIdentityPatients(items.map((a) => a.patientId)),
      providers.names(items.map((a) => a.providerId)),
    ]);
    return {
      items: items.map((a) => {
        const p = identities.get(String(a.patientId));
        return {
          id: String(a._id),
          number: a.number,
          status: a.status,
          type: a.type,
          startAt: a.startAt,
          endAt: a.endAt,
          localDate: a.localDate,
          startTime: a.startTime,
          reason: a.reason ?? null,
          patient: p
            ? { id: String(p._id), displayName: patientName(p), mrn: p.mrn }
            : { id: String(a.patientId) },
          provider: provs.get(String(a.providerId)) ?? { id: String(a.providerId) },
          facilityId: String(a.facilityId),
          departmentId: String(a.departmentId),
        };
      }),
      total,
      truncated: total > items.length,
    };
  }

  const patientName = (p) =>
    [p.name?.first, p.name?.middle, p.name?.last].filter(Boolean).join(' ') || p.mrn;

  async function get(access, id) {
    const a = await load(access, id);
    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_VIEWED, a);
    return (await decorate(access, [a], { withEncounters: true }))[0];
  }

  // ------------------------------------------------------------------------------------------ edit
  async function update(access, id, body) {
    const a = await loadFor(access, id, 'appointment.update');
    if (!['scheduled', 'confirmed', 'checked_in', 'in_progress'].includes(a.status))
      throw notStatus(a, 'changed');
    const before = {};
    const after = {};
    for (const k of ['type', 'reason', 'notes']) {
      if (body[k] === undefined) continue;
      const next = body[k] === null ? undefined : body[k];
      if ((a[k] ?? null) !== (next ?? null)) {
        before[k] = a[k] ?? null;
        after[k] = next ?? null;
        a.set(k, next);
      }
    }
    if (!Object.keys(after).length)
      return (await decorate(access, [a], { withEncounters: true }))[0];
    a.updatedBy = access.userId;
    await a.save();
    // Audit names the fields only: reasons and notes are free text that may carry clinical detail.
    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_UPDATED, a, {
      metadata: { fields: Object.keys(after) },
    });
    events.appointment(a);
    return (await decorate(access, [a], { withEncounters: true }))[0];
  }

  /** Atomic compare-and-set on the current status; the loser of a race gets a clean 409. */
  async function transition(a, from, to, { by, reason, extra = {}, session }) {
    if (!from.every((s) => canTransition(APPOINTMENT_TRANSITIONS, s, to))) {
      throw new Error(`Appointment transition to ${to} is not in the table for ${from}`);
    }
    const res = await Appointment.findOneAndUpdate(
      { _id: a._id, status: inList(from) },
      {
        $set: { ...statusSet(to, extra), updatedBy: by },
        $push: { history: pushHistory(a.status, to, by, reason) },
      },
      { returnDocument: 'after', session },
    );
    if (!res) {
      const now = await Appointment.findOne({ _id: a._id }, { status: 1 })
        .session(session ?? null)
        .lean();
      throw notStatus({ status: now?.status ?? a.status }, to);
    }
    return res;
  }

  async function confirm(access, id) {
    const a = await loadFor(access, id, 'appointment.update');
    const res = await db.withTransaction(async (session) => {
      const done = await transition(a, ['scheduled'], 'confirmed', {
        by: access.userId,
        extra: { confirmedAt: new Date() },
        session,
      });
      await timeline.record(
        {
          organizationId: a.organizationId,
          patientId: a.patientId,
          facilityId: a.facilityId,
          actorUserId: access.userId,
          type: 'appointment.confirmed',
          summary: `Appointment ${a.number} confirmed`,
          ref: { type: 'appointment', id: String(a._id) },
        },
        { session },
      );
      return done;
    });
    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_CONFIRMED, res);
    events.appointment(res);
    await notifyPatient(
      res,
      'appointment.confirmed',
      'Appointment confirmed',
      `Your appointment ${res.number} on ${when(res)} is confirmed.`,
    );
    return (await decorate(access, [res], { withEncounters: true }))[0];
  }

  async function cancel(access, id, { reason }) {
    const a = await loadFor(access, id, 'appointment.cancel');
    if (a.status === 'checked_in' || a.status === 'in_progress')
      throw conflict(
        'The patient is already in the OPD — cancel the visit from the queue instead',
        {
          details: [invalid('status', 'Visit in progress', 'visit_open')],
        },
      );
    const res = await db.withTransaction(async (session) => {
      const done = await transition(a, ACTIVE_PLANNED, 'cancelled', {
        by: access.userId,
        reason,
        extra: { cancellation: { at: new Date(), by: access.userId, reason } },
        session,
      });
      await timeline.record(
        {
          organizationId: a.organizationId,
          patientId: a.patientId,
          facilityId: a.facilityId,
          actorUserId: access.userId,
          type: 'appointment.cancelled',
          summary: `Appointment ${a.number} cancelled`,
          ref: { type: 'appointment', id: String(a._id) },
        },
        { session },
      );
      return done;
    });
    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_CANCELLED, res, { reason });
    events.appointment(res);
    await notifyPatient(
      res,
      'appointment.cancelled',
      'Appointment cancelled',
      `Your appointment ${res.number} on ${when(res)} was cancelled. Please contact the hospital to rebook.`,
    );
    return (await decorate(access, [res], { withEncounters: true }))[0];
  }

  async function noShow(access, id) {
    const a = await loadFor(access, id, 'appointment.manage');
    if (a.startAt > new Date())
      throw conflict('An appointment can only be marked as a no-show once its time has come', {
        details: [invalid('status', 'Not started yet', 'too_early')],
      });
    const res = await db.withTransaction(async (session) => {
      const done = await transition(a, ACTIVE_PLANNED, 'no_show', { by: access.userId, session });
      await timeline.record(
        {
          organizationId: a.organizationId,
          patientId: a.patientId,
          facilityId: a.facilityId,
          actorUserId: access.userId,
          type: 'appointment.no_show',
          summary: `Appointment ${a.number} was missed`,
          ref: { type: 'appointment', id: String(a._id) },
        },
        { session },
      );
      return done;
    });
    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_NO_SHOW, res);
    events.appointment(res);
    return (await decorate(access, [res], { withEncounters: true }))[0];
  }

  async function reschedule(access, id, body) {
    const a = await loadFor(access, id, 'appointment.update');
    if (!ACTIVE_PLANNED.includes(a.status)) throw notStatus(a, 'rescheduled');
    const place = await placement.resolve(access, 'appointment.update', {
      facilityId: a.facilityId,
      departmentId: a.departmentId,
    });
    const providerId = body.providerId ?? a.providerId;
    if (String(providerId) !== String(a.providerId))
      await providers.assertProvider(place.organizationId, providerId, place.target);
    const startAt = new Date(body.startAt);
    const date = localDateOf(startAt, place.timezone);

    const { previous, next } = await db.withTransaction(async (session) => {
      // Both provider-days, in a fixed order, so concurrent moves cannot interleave.
      const keys = [
        ...new Set([lockKey(a.providerId, a.localDate), lockKey(providerId, date)]),
      ].sort();
      for (const k of keys) await acquireLock(place.organizationId, k, { session });
      await transition(a, ACTIVE_PLANNED, 'rescheduled', {
        by: access.userId,
        reason: body.reason,
        session,
      });
      const slot = await assertSlotBookable(
        { place, providerId, patientId: a.patientId, startAt, ignoreAppointmentId: a._id },
        { session },
      );
      const doc = new Appointment({
        organizationId: a.organizationId,
        facilityId: a.facilityId,
        departmentId: a.departmentId,
        patientId: a.patientId,
        providerId,
        number: await nextNumber(a.organizationId, 'appointment.number', 'APT', { session }),
        type: a.type,
        source: a.source,
        startAt: slot.startAt,
        endAt: slot.endAt,
        localDate: date,
        startTime: localTimeOf(slot.startAt, place.timezone),
        timezone: place.timezone,
        reason: a.reason,
        notes: a.notes,
        rescheduledFromId: a._id,
        history: [pushHistory(null, 'scheduled', access.userId, `Rescheduled from ${a.number}`)],
        createdBy: access.userId,
        updatedBy: access.userId,
      });
      try {
        await doc.save({ session });
      } catch (err) {
        if (err?.code === 11000)
          throw conflict('That slot was just taken — please choose another time', {
            details: [invalid('startAt', 'That slot is no longer available', 'slot_taken')],
          });
        throw err;
      }
      const linked = await Appointment.findOneAndUpdate(
        { _id: a._id },
        { $set: { rescheduledToId: doc._id } },
        { returnDocument: 'after', session },
      );
      await timeline.record(
        {
          organizationId: a.organizationId,
          patientId: a.patientId,
          facilityId: a.facilityId,
          actorUserId: access.userId,
          type: 'appointment.rescheduled',
          summary: `Appointment ${a.number} moved to ${when(doc)} (${doc.number})`,
          ref: { type: 'appointment', id: String(doc._id) },
        },
        { session },
      );
      return { previous: linked, next: doc };
    });

    await auditAppointment(AUDIT_EVENTS.APPOINTMENT_RESCHEDULED, previous, {
      reason: body.reason,
      metadata: { toAppointmentId: String(next._id), toNumber: next.number },
    });
    events.appointment(previous);
    events.appointment(next);
    await notifyPatient(
      next,
      'appointment.rescheduled',
      'Appointment rescheduled',
      `Your appointment was moved to ${when(next)} (${next.number}).`,
    );
    return (await decorate(access, [next], { withEncounters: true }))[0];
  }

  // ------------------------------------------------------------------------------------------ patient self-service
  /**
   * The signed-in patient's own appointments. The patient is resolved from the login (never from the request); the
   * DTO is the narrow self shape (no internal notes, no staff ids, no history).
   */
  async function selfList(patient, userId, { scope, page, limit }) {
    const now = new Date();
    const upcoming = {
      status: inList(['scheduled', 'confirmed', 'checked_in', 'in_progress']),
      endAt: gt(now),
    };
    const filter =
      scope === 'upcoming'
        ? { patientId: patient._id, ...upcoming }
        : {
            patientId: patient._id,
            $nor: [upcoming],
          };
    const sort = scope === 'upcoming' ? { startAt: 1 } : { startAt: -1 };
    const [items, total] = await Promise.all([
      Appointment.find(filter)
        .sort({ ...sort, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Appointment.countDocuments(filter),
    ]);
    return { items: await selfDecorate(items, userId), total };
  }

  async function selfDecorate(items, userId) {
    const [provs, names] = await Promise.all([
      providers.names(items.map((a) => a.providerId)),
      placement.names(items),
    ]);
    const facs = await Facility.find(
      { _id: inList([...new Set(items.map((a) => String(a.facilityId)))]) },
      { name: 1, address: 1, contact: 1 },
    ).lean();
    const facilityById = new Map(facs.map((f) => [String(f._id), f]));
    return items.map((a) =>
      toSelfAppointmentDto(a, {
        provider: provs.get(String(a.providerId)),
        facility:
          facilityById.get(String(a.facilityId)) ?? names.facilities.get(String(a.facilityId)),
        department: names.departments.get(String(a.departmentId)),
        patientUserId: userId,
      }),
    );
  }

  async function selfGet(patient, userId, id) {
    // The id is looked up ONLY among this patient's own appointments: someone else's id is simply "not found".
    const a = await Appointment.findOne({ _id: id, patientId: patient._id }).lean();
    if (!a) throw notFound('Appointment not found');
    return (await selfDecorate([a], userId))[0];
  }

  /** The patient's own completed/in-progress visits: when, where, with whom — no clinical content. */
  async function selfVisits(patient, { page, limit }) {
    const filter = { patientId: patient._id, status: inList(['in_consultation', 'completed']) };
    const [items, total] = await Promise.all([
      Encounter.find(filter, {
        number: 1,
        status: 1,
        source: 1,
        localDate: 1,
        registeredAt: 1,
        completedAt: 1,
        facilityId: 1,
        departmentId: 1,
        providerId: 1,
        organizationId: 1,
        appointmentId: 1,
      })
        .sort({ registeredAt: -1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Encounter.countDocuments(filter),
    ]);
    const [provs, names] = await Promise.all([
      providers.names(items.map((e) => e.providerId)),
      placement.names(items),
    ]);
    return {
      items: items.map((e) => ({
        id: String(e._id),
        number: e.number,
        status: e.status,
        date: e.localDate,
        visitedAt: e.registeredAt,
        completedAt: e.completedAt ?? null,
        facility: { name: names.facilities.get(String(e.facilityId))?.name ?? null },
        department: { name: names.departments.get(String(e.departmentId))?.name ?? null },
        provider: provs.get(String(e.providerId))
          ? {
              displayName: provs.get(String(e.providerId)).displayName,
              designation: provs.get(String(e.providerId)).designation,
            }
          : null,
        type: e.source === 'appointment' ? 'appointment' : 'walk_in',
      })),
      total,
    };
  }

  /** Re-point appointments when two patient records are merged (participant of the Phase 2 merge). */
  async function repoint(session, fromId, toId) {
    const res = await Appointment.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { appointments: res.modifiedCount };
  }

  return {
    book,
    list,
    calendar,
    get,
    update,
    confirm,
    cancel,
    noShow,
    reschedule,
    selfList,
    selfGet,
    selfVisits,
    repoint,
    // shared with the visit service
    load,
    loadFor,
    transition,
    decorate,
    pushHistory,
    notStatus,
  };
}
