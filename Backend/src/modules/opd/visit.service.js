import mongoose from 'mongoose';
import {
  ACTIVE_QUEUE_STATUSES,
  AUDIT_EVENTS,
  ENCOUNTER_TRANSITIONS,
  PRIORITY_RANK,
  QUEUE_TRANSITIONS,
  canTransition,
} from '@hospital-erp/shared';
import { gt, inList, lte, ne } from '../../core/db/query.js';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { localDateOf } from '../../core/time/zoned.js';
import { allOf } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Patient } from '../patients/patient.model.js';
import { loadIdentityPatients, toIdentity } from '../patients/patient-identity.js';
import { acquireLock, nextNumber, nextSequence } from '../numbering/counter.model.js';
import { Appointment } from '../appointments/appointment.model.js';
import { Encounter } from '../encounters/encounter.model.js';
import { ScheduleBlock } from '../scheduling/schedule.model.js';
import { QueueEntry } from './queue.model.js';

const invalid = (path, message, code = 'invalid', extra = {}) => ({
  path,
  message,
  code,
  ...extra,
});
const ACTIVE_PLANNED = ['scheduled', 'confirmed'];
const pad = (n, w = 3) => String(n).padStart(w, '0');
const rankOf = (priority) => PRIORITY_RANK[priority] ?? 0;
/** Statuses from which `to` is a legal queue move — derived from the shared table so rules cannot drift. */
const queueFrom = (to) =>
  Object.keys(QUEUE_TRANSITIONS).filter((s) => canTransition(QUEUE_TRANSITIONS, s, to));
const encounterFrom = (to) =>
  Object.keys(ENCOUNTER_TRANSITIONS).filter((s) => canTransition(ENCOUNTER_TRANSITIONS, s, to));

/**
 * The OPD visit lifecycle (ADR-0027, ADR-0028): check-in, walk-in registration, the queue actions, starting and finishing
 * a consultation, and cancellation. These change the queue entry, the encounter and (when there is one) the appointment
 * TOGETHER, so they live in one service and one transaction each — the three documents can never disagree.
 *
 * Concurrency: every status change is a compare-and-set on the status the caller saw (`findOneAndUpdate` with a status
 * filter), so of two simultaneous actors exactly one wins and the other receives a clean 409. Things an index cannot
 * express ("a provider has at most one patient in the room", "next patient goes to exactly one caller") additionally take a
 * transactional lock (`acquireLock`). Token numbers come from an atomic per-department-per-day counter and are never reused.
 */
export function createVisitService({
  audit,
  guards,
  placement,
  providers,
  patients,
  appointments,
  encounters,
  timeline,
  events,
  settings,
  db,
}) {
  // A module that owns clinical content (prescriptions, diagnoses) registers a completion guard here (ADR-0028).
  const completionGuards = [];
  /** `guard({ encounter, access, session, options }) → void` — throws to refuse completion; may tidy drafts. */
  function registerCompletionGuard(guard) {
    completionGuards.push(guard);
  }

  const targetOf = (r) => ({
    organizationId: r.organizationId,
    facilityId: r.facilityId,
    departmentId: r.departmentId,
  });

  // ------------------------------------------------------------------------------------------ audit & timeline
  const auditEntry = (event, entry, { metadata, reason } = {}) =>
    audit.record({
      event,
      organizationId: entry.organizationId,
      facilityId: entry.facilityId,
      target: { type: 'QueueEntry', id: entry._id },
      reason,
      metadata: {
        token: entry.tokenLabel,
        departmentId: String(entry.departmentId),
        encounterId: String(entry.encounterId),
        ...metadata,
      },
    });

  const auditEncounter = (event, e, { metadata, reason } = {}) =>
    audit.record({
      event,
      organizationId: e.organizationId,
      facilityId: e.facilityId,
      target: { type: 'Encounter', id: e._id },
      reason,
      metadata: {
        number: e.number,
        departmentId: String(e.departmentId),
        ...(e.providerId ? { providerId: String(e.providerId) } : {}),
        ...metadata,
      },
    });

  const timelineEvent = (e, type, summary, actor, session) =>
    timeline.record(
      {
        organizationId: e.organizationId,
        patientId: e.patientId,
        facilityId: e.facilityId,
        actorUserId: actor,
        type,
        summary,
        ref: { type: 'encounter', id: String(e._id) },
      },
      { session },
    );

  // ------------------------------------------------------------------------------------------ guarded transitions
  function stateConflict(what, current, to) {
    return conflict(
      `This ${what} is ${String(current).replace('_', ' ')} and cannot be ${to} now — it may have just changed`,
      { details: [invalid('status', `${what} is ${current}`, 'invalid_transition')] },
    );
  }

  async function moveEntry(
    entryId,
    from,
    set,
    { session, filter = {}, inc, label = 'updated' } = {},
  ) {
    const res = await QueueEntry.findOneAndUpdate(
      { _id: entryId, status: inList(from), ...filter },
      { $set: set, ...(inc ? { $inc: inc } : {}) },
      { returnDocument: 'after', session },
    );
    if (!res) {
      const now = await QueueEntry.findOne({ _id: entryId }, { status: 1 })
        .session(session ?? null)
        .lean();
      throw stateConflict('queue entry', now?.status ?? 'unknown', label);
    }
    return res;
  }

  async function moveEncounter(encounterId, from, to, set, { session, filter = {} } = {}) {
    const res = await Encounter.findOneAndUpdate(
      { _id: encounterId, status: inList(from), ...filter },
      { $set: { status: to, isOpen: !['completed', 'cancelled'].includes(to), ...set } },
      { returnDocument: 'after', session },
    );
    if (!res) {
      const now = await Encounter.findOne({ _id: encounterId }, { status: 1 })
        .session(session ?? null)
        .lean();
      throw stateConflict('visit', now?.status ?? 'unknown', to.replace('_', ' '));
    }
    return res;
  }

  async function moveAppointment(encounter, from, to, access, { session, extra } = {}) {
    if (!encounter.appointmentId) return null;
    const a = await Appointment.findOne({ _id: encounter.appointmentId }).session(session ?? null);
    if (!a || !from.includes(a.status)) return a; // already settled elsewhere: nothing to move
    return appointments.transition(a, from, to, { by: access.userId, session, extra });
  }

  // ------------------------------------------------------------------------------------------ opening a visit
  async function assertProviderFree(place, providerId) {
    if (!providerId) return;
    const blocked = await ScheduleBlock.countDocuments({
      providerId,
      facilityId: place.facility._id,
      status: 'active',
      startAt: lte(new Date()),
      endAt: gt(new Date()),
    });
    if (blocked)
      throw validationError([
        invalid('providerId', 'This provider is unavailable right now', 'provider_unavailable'),
      ]);
  }

  /**
   * Creates the encounter and queue entry (and, for an appointment, checks it in) in ONE transaction. `startNow` is the
   * clinician-initiated visit: the same records, already in consultation.
   */
  async function openVisit({
    access,
    place,
    patient,
    appointment,
    source,
    providerId,
    reason,
    priority = 'routine',
    payer,
    startNow = false,
  }) {
    const now = new Date();
    const date = localDateOf(now, place.timezone);
    const orgId = place.organizationId;
    let departmentCode = place.department.code;
    departmentCode = (departmentCode ?? 'Q').toString().toUpperCase().slice(0, 6);

    const result = await db.withTransaction(async (session) => {
      if (startNow) await acquireLock(orgId, `provider.${providerId}`, { session });
      if (startNow) {
        const busy = await Encounter.findOne(
          { providerId, status: 'in_consultation' },
          { number: 1 },
        ).session(session);
        if (busy)
          throw conflict(`You already have a consultation in progress (${busy.number})`, {
            details: [
              invalid('providerId', 'Finish the current consultation first', 'provider_busy'),
            ],
          });
      }
      const encounterId = new mongoose.Types.ObjectId();
      const queueId = new mongoose.Types.ObjectId();
      let checkedIn = null;
      if (appointment) {
        checkedIn = await appointments.transition(appointment, ACTIVE_PLANNED, 'checked_in', {
          by: access.userId,
          extra: { checkedInAt: now, encounterId },
          session,
        });
      }
      const number = await nextNumber(orgId, 'encounter.number', 'ENC', { session });
      const token = await nextSequence(orgId, `queue.${place.department._id}.${date}`, { session });
      const status = startNow ? 'in_consultation' : 'waiting';
      const encounter = new Encounter({
        _id: encounterId,
        organizationId: orgId,
        facilityId: place.facility._id,
        departmentId: place.department._id,
        patientId: patient._id,
        providerId: providerId ?? undefined,
        number,
        source,
        status,
        appointmentId: appointment?._id,
        queueEntryId: queueId,
        reason,
        priority,
        payer,
        localDate: date,
        registeredAt: now,
        waitingAt: now,
        ...(startNow ? { startedAt: now, startedBy: access.userId } : {}),
        createdBy: access.userId,
        updatedBy: access.userId,
      });
      try {
        await encounter.save({ session });
      } catch (err) {
        if (err?.code === 11000)
          throw conflict('This patient already has an open visit in this department', {
            details: [invalid('patientId', 'An open visit already exists', 'visit_open')],
          });
        throw err;
      }
      const entry = new QueueEntry({
        _id: queueId,
        organizationId: orgId,
        facilityId: place.facility._id,
        departmentId: place.department._id,
        providerId: providerId ?? undefined,
        patientId: patient._id,
        encounterId,
        appointmentId: appointment?._id,
        queueDate: date,
        tokenNumber: token,
        tokenLabel: `${departmentCode}-${pad(token)}`,
        priority,
        priorityRank: rankOf(priority),
        status: startNow ? 'in_consultation' : 'waiting',
        checkedInAt: now,
        orderAt: now,
        ...(startNow ? { consultationStartedAt: now } : {}),
        createdBy: access.userId,
      });
      await entry.save({ session });

      const label = entry.tokenLabel;
      if (appointment)
        await timelineEvent(
          encounter,
          'opd.checked_in',
          `Checked in for appointment ${appointment.number}`,
          access.userId,
          session,
        );
      else if (source === 'walk_in')
        await timelineEvent(
          encounter,
          'opd.walk_in',
          'Walk-in registered at the OPD',
          access.userId,
          session,
        );
      await timelineEvent(
        encounter,
        'queue.token_issued',
        `Queue token ${label} issued`,
        access.userId,
        session,
      );
      await timelineEvent(
        encounter,
        'encounter.opened',
        `Visit ${number} opened`,
        access.userId,
        session,
      );
      if (startNow)
        await timelineEvent(
          encounter,
          'encounter.started',
          'Consultation started',
          access.userId,
          session,
        );
      return { encounter, entry, appointment: checkedIn };
    });

    await associate(patient._id, place, access.userId);
    return result;
  }

  async function associate(patientId, place, actorUserId) {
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

  async function loadActivePatient(access, patientId, organizationId) {
    const patient = await patients.load(patientId);
    patients.assertVisible(access, patient);
    if (String(patient.organizationId) !== String(organizationId))
      throw notFound('Patient not found');
    if (patient.status !== 'active')
      throw conflict('Only active patients can be registered for a visit', {
        details: [invalid('patientId', `Patient is ${patient.status}`, 'patient_not_active')],
      });
    return patient;
  }

  async function respond(access, { encounter, entry, appointment }) {
    const [dto] = await encounters.decorate(access, [encounter]);
    return {
      encounter: dto,
      queue: (await decorateQueue(access, [entry]))[0],
      appointmentId: appointment ? String(appointment._id) : null,
    };
  }

  /** Appointment → encounter + queue token, on the day of the appointment. */
  async function checkIn(access, appointmentId, body = {}) {
    const a = await appointments.load(access, appointmentId);
    if (!access.can('opd.checkin', targetOf(a))) await guards.deny('opd.checkin', targetOf(a));
    const place = await placement.resolve(access, 'opd.checkin', {
      facilityId: a.facilityId,
      departmentId: a.departmentId,
    });
    if (!ACTIVE_PLANNED.includes(a.status)) throw appointments.notStatus(a, 'checked in');
    const today = localDateOf(new Date(), place.timezone);
    if (a.localDate !== today)
      throw validationError([
        invalid(
          'appointment',
          a.localDate > today
            ? 'Check-in opens on the day of the appointment'
            : 'This appointment is from an earlier day — mark it as a no-show or rebook',
          'not_today',
        ),
      ]);
    const patient = await loadActivePatient(access, a.patientId, a.organizationId);
    const out = await openVisit({
      access,
      place,
      patient,
      appointment: a,
      source: 'appointment',
      providerId: a.providerId,
      reason: body.reason ?? a.reason,
      priority: body.priority,
      payer: body.payer,
    });
    await audit.record({
      event: AUDIT_EVENTS.OPD_CHECKED_IN,
      organizationId: a.organizationId,
      facilityId: a.facilityId,
      target: { type: 'Appointment', id: a._id },
      metadata: {
        number: a.number,
        token: out.entry.tokenLabel,
        encounterId: String(out.encounter._id),
      },
    });
    await auditEntry(AUDIT_EVENTS.QUEUE_ENTRY_CREATED, out.entry, {
      metadata: { source: 'appointment' },
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_CREATED, out.encounter, {
      metadata: { source: 'appointment' },
    });
    events.appointment(out.appointment);
    events.queue(out.entry, 'created');
    events.encounter(out.encounter);
    return respond(access, out);
  }

  /** Patient arrives without an appointment: department (+ optional provider) → encounter → queue. */
  async function registerWalkIn(access, body) {
    const place = await placement.resolve(access, 'opd.register', body);
    const patient = await loadActivePatient(access, body.patientId, place.organizationId);
    if (body.providerId) {
      await providers.assertProvider(place.organizationId, body.providerId, place.target);
      await assertProviderFree(place, body.providerId);
    }
    // A booked appointment today in this department is the better path: it keeps the plan and the visit linked.
    const today = localDateOf(new Date(), place.timezone);
    const planned = await Appointment.findOne(
      {
        patientId: patient._id,
        departmentId: place.department._id,
        localDate: today,
        status: inList(ACTIVE_PLANNED),
      },
      { number: 1 },
    ).lean();
    if (planned)
      throw conflict(`This patient has appointment ${planned.number} today — check it in instead`, {
        details: [
          invalid('patientId', 'Has an appointment today', 'has_appointment', {
            appointmentId: String(planned._id),
          }),
        ],
      });
    const out = await openVisit({
      access,
      place,
      patient,
      source: 'walk_in',
      providerId: body.providerId,
      reason: body.reason,
      priority: body.priority,
      payer: body.payer,
    });
    await audit.record({
      event: AUDIT_EVENTS.OPD_WALK_IN_REGISTERED,
      organizationId: place.organizationId,
      facilityId: place.facility._id,
      target: { type: 'Encounter', id: out.encounter._id },
      metadata: {
        number: out.encounter.number,
        token: out.entry.tokenLabel,
        departmentId: String(place.department._id),
        priority: out.entry.priority,
      },
    });
    await auditEntry(AUDIT_EVENTS.QUEUE_ENTRY_CREATED, out.entry, {
      metadata: { source: 'walk_in' },
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_CREATED, out.encounter, {
      metadata: { source: 'walk_in' },
    });
    events.queue(out.entry, 'created');
    events.encounter(out.encounter);
    return respond(access, out);
  }

  /** A clinician opens a visit for the patient in front of them: registered and already in consultation. */
  async function openDirect(access, body) {
    const place = await placement.resolve(access, 'encounter.create', body);
    const patient = await loadActivePatient(access, body.patientId, place.organizationId);
    await providers.assertProvider(place.organizationId, access.userId, place.target);
    const out = await openVisit({
      access,
      place,
      patient,
      source: 'direct',
      providerId: access.userId,
      reason: body.reason,
      priority: body.priority,
      payer: body.payer,
      startNow: true,
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_CREATED, out.encounter, {
      metadata: { source: 'direct' },
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_STARTED, out.encounter);
    await auditEntry(AUDIT_EVENTS.QUEUE_ENTRY_CREATED, out.entry, {
      metadata: { source: 'direct' },
    });
    events.queue(out.entry, 'created');
    events.encounter(out.encounter);
    return respond(access, out);
  }

  // ------------------------------------------------------------------------------------------ the board
  async function delayThreshold(place) {
    return settings.resolve(place.organizationId, 'opd.queue_delay_minutes', place.facility._id);
  }

  async function decorateQueue(access, entries, { delayMinutes, positions } = {}) {
    if (!entries.length) return [];
    const [identities, provs, encs, appts] = await Promise.all([
      loadIdentityPatients(entries.map((e) => e.patientId)),
      providers.names(entries.map((e) => e.providerId)),
      Encounter.find(
        { _id: inList(entries.map((e) => e.encounterId)) },
        { number: 1, reason: 1, source: 1, status: 1 },
      ).lean(),
      Appointment.find(
        { _id: inList(entries.map((e) => e.appointmentId).filter(Boolean)) },
        { number: 1, startTime: 1 },
      ).lean(),
    ]);
    const encById = new Map(encs.map((e) => [String(e._id), e]));
    const apptById = new Map(appts.map((a) => [String(a._id), a]));
    const now = Date.now();
    const pos = positions ?? new Map();
    return entries.map((q) => {
      const target = targetOf(q);
      const can = (p) => access.can(p, target);
      const active = ['waiting', 'called'].includes(q.status);
      const waitedMs = now - new Date(q.checkedInAt).getTime();
      const waitMinutes = active ? Math.max(0, Math.floor(waitedMs / 60000)) : null;
      const threshold = delayMinutes
        ? q.priorityRank >= 2
          ? Math.max(5, Math.floor(delayMinutes / 4))
          : delayMinutes
        : null;
      const encounter = encById.get(String(q.encounterId));
      const appt = q.appointmentId ? apptById.get(String(q.appointmentId)) : null;
      const actions = [];
      if (can('queue.manage')) {
        if (active) actions.push('call', 'priority', 'reassign');
        if (['waiting', 'called'].includes(q.status)) actions.push('cancel');
        if (q.status === 'called') actions.push('skip');
        if (['called', 'skipped'].includes(q.status)) actions.push('requeue');
        if (q.status === 'skipped') actions.push('cancel');
      }
      if (
        ['waiting', 'called'].includes(q.status) &&
        can('encounter.update') &&
        can('clinical.write')
      )
        actions.push('start');
      return {
        id: String(q._id),
        tokenNumber: q.tokenNumber,
        tokenLabel: q.tokenLabel,
        status: q.status,
        priority: q.priority,
        priorityReason: q.priorityReason ?? null,
        patient: identities.get(String(q.patientId))
          ? toIdentity(identities.get(String(q.patientId)), access)
          : { id: String(q.patientId) },
        provider: provs.get(String(q.providerId)) ?? null,
        providerId: q.providerId ? String(q.providerId) : null,
        facilityId: String(q.facilityId),
        departmentId: String(q.departmentId),
        encounter: encounter
          ? { id: String(encounter._id), number: encounter.number, source: encounter.source }
          : { id: String(q.encounterId) },
        appointment: appt
          ? { id: String(appt._id), number: appt.number, startTime: appt.startTime }
          : null,
        reason: encounter?.reason ?? null,
        checkedInAt: q.checkedInAt,
        calledAt: q.calledAt ?? null,
        consultationStartedAt: q.consultationStartedAt ?? null,
        completedAt: q.completedAt ?? null,
        callCount: q.callCount ?? 0,
        position: pos.get(String(q._id)) ?? null,
        waitMinutes,
        delayed: Boolean(active && threshold && waitMinutes >= threshold),
        actions: [...new Set(actions)],
      };
    });
  }

  /** The board for one facility (optionally one department / provider) on one day, in server-computed service order. */
  async function board(access, q) {
    const place = await placement.facilityContext(access, 'queue.read', q.facilityId);
    const date = q.date ?? localDateOf(new Date(), place.timezone);
    const parts = [
      scopeFilter(access, 'queue.read'),
      { facilityId: place.facility._id, queueDate: date },
    ];
    if (q.departmentId) parts.push({ departmentId: q.departmentId });
    if (q.providerId)
      parts.push({ providerId: q.includePool ? inList([q.providerId, null]) : q.providerId });
    const base = allOf(...parts);
    const wanted = q.status ?? ACTIVE_QUEUE_STATUSES;
    const terminalOnly = wanted.every((s) => !ACTIVE_QUEUE_STATUSES.includes(s));
    const [items, countsEntries, delayMinutes] = await Promise.all([
      QueueEntry.find(allOf(base, { status: inList(wanted) }))
        .sort(
          terminalOnly
            ? { updatedAt: -1, _id: 1 }
            : { priorityRank: -1, orderAt: 1, tokenNumber: 1, _id: 1 },
        )
        .limit(300)
        .lean(),
      Promise.all(
        ['waiting', 'called', 'in_consultation', 'completed', 'skipped', 'cancelled'].map(
          async (s) => [s, await QueueEntry.countDocuments(allOf(base, { status: s }))],
        ),
      ),
      delayThreshold(place),
    ]);
    // position among WAITING patients, in the same order the server serves them
    const positions = new Map();
    items
      .filter((i) => i.status === 'waiting')
      .forEach((i, idx) => positions.set(String(i._id), idx + 1));
    const counts = Object.fromEntries(countsEntries);
    return {
      date,
      timezone: place.timezone,
      delayMinutes,
      counts,
      items: await decorateQueue(access, items, { delayMinutes, positions }),
    };
  }

  async function summary(access, q) {
    const place = await placement.facilityContext(access, 'queue.read', q.facilityId);
    const date = q.date ?? localDateOf(new Date(), place.timezone);
    const scopeQ = (perm) => scopeFilter(access, perm);
    const common = (perm, extra) =>
      allOf(scopeQ(perm), { facilityId: place.facility._id }, extra, {
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
        ...(q.providerId ? { providerId: q.providerId } : {}),
      });
    const statuses = [
      'scheduled',
      'confirmed',
      'checked_in',
      'in_progress',
      'completed',
      'cancelled',
      'no_show',
      'rescheduled',
    ];
    const queueStatuses = [
      'waiting',
      'called',
      'in_consultation',
      'completed',
      'skipped',
      'cancelled',
    ];
    const canAppt = access.hasPermission('appointment.read');
    // The appointment counts and the queue counts are independent: one round of parallel queries, not two in sequence.
    const [apptCounts, queueCounts] = await Promise.all([
      canAppt
        ? Promise.all(
            statuses.map(async (s) => [
              s,
              await Appointment.countDocuments(
                common('appointment.read', { localDate: date, status: s }),
              ),
            ]),
          )
        : [],
      Promise.all(
        queueStatuses.map(async (s) => [
          s,
          await QueueEntry.countDocuments(
            allOf(
              scopeQ('queue.read'),
              { facilityId: place.facility._id, queueDate: date, status: s },
              {
                ...(q.departmentId ? { departmentId: q.departmentId } : {}),
                ...(q.providerId ? { providerId: q.providerId } : {}),
              },
            ),
          ),
        ]),
      ),
    ]);
    return {
      date,
      appointments: Object.fromEntries(apptCounts),
      queue: Object.fromEntries(queueCounts),
    };
  }

  // ------------------------------------------------------------------------------------------ queue actions
  async function loadEntry(access, id, { permission = 'queue.manage', session } = {}) {
    const q = await QueueEntry.findOne({ _id: id }).session(session ?? null);
    if (!q || !access.can('queue.read', targetOf(q))) throw notFound('Queue entry not found');
    if (permission && !access.can(permission, targetOf(q)))
      await guards.deny(permission, targetOf(q));
    return q;
  }

  const entryResult = async (access, entry) => (await decorateQueue(access, [entry]))[0];

  /** Atomically hand the next waiting patient to ONE caller. */
  async function callNext(access, body) {
    const place = await placement.resolve(access, 'queue.manage', body);
    let providerId = body.providerId;
    if (!providerId) {
      if (!access.can('clinical.write', place.target))
        throw validationError([
          invalid('providerId', 'Choose which provider the patient is called for', 'required'),
        ]);
      providerId = access.userId;
    } else {
      await providers.assertProvider(place.organizationId, providerId, place.target);
    }
    const date = localDateOf(new Date(), place.timezone);
    const entry = await db.withTransaction(async (session) => {
      await acquireLock(place.organizationId, `provider.${providerId}`, { session });
      const holding = await QueueEntry.findOne(
        { providerId, queueDate: date, status: inList(['called', 'in_consultation']) },
        { tokenLabel: 1, status: 1 },
      ).session(session);
      if (holding)
        throw conflict(
          `${holding.tokenLabel} is still ${holding.status === 'called' ? 'called' : 'in consultation'} for this provider — start, skip or finish that patient first`,
          { details: [invalid('providerId', 'Provider is occupied', 'provider_occupied')] },
        );
      return QueueEntry.findOneAndUpdate(
        {
          organizationId: place.organizationId,
          facilityId: place.facility._id,
          departmentId: place.department._id,
          queueDate: date,
          status: 'waiting',
          providerId: inList([providerId, null]),
        },
        {
          // calling a pool patient for a provider assigns them to that provider
          $set: {
            status: 'called',
            calledAt: new Date(),
            calledBy: access.userId,
            providerId,
          },
          $inc: { callCount: 1 },
        },
        {
          sort: { priorityRank: -1, orderAt: 1, tokenNumber: 1 },
          returnDocument: 'after',
          session,
        },
      );
    });
    if (!entry) return { entry: null };
    await auditEntry(AUDIT_EVENTS.QUEUE_CALLED, entry, {
      metadata: { providerId: String(providerId), via: 'next' },
    });
    events.queue(entry, 'called');
    return { entry: await entryResult(access, entry) };
  }

  /** Call (or call again) a specific patient. */
  async function call(access, id) {
    const q = await loadEntry(access, id);
    const entry = await moveEntry(
      q._id,
      ['waiting', 'called'],
      { status: 'called', calledAt: new Date(), calledBy: access.userId },
      { inc: { callCount: 1 }, label: 'called' },
    );
    await auditEntry(AUDIT_EVENTS.QUEUE_CALLED, entry, {
      metadata: { via: 'specific', callCount: entry.callCount },
    });
    events.queue(entry, 'called');
    return entryResult(access, entry);
  }

  async function skip(access, id, { reason }) {
    const q = await loadEntry(access, id);
    const entry = await moveEntry(
      q._id,
      queueFrom('skipped'),
      { status: 'skipped', skippedAt: new Date() },
      { label: 'skipped' },
    );
    await auditEntry(AUDIT_EVENTS.QUEUE_SKIPPED, entry, { reason });
    events.queue(entry, 'skipped');
    return entryResult(access, entry);
  }

  /** Put a skipped (or just-called) patient back in line: they re-join at the BACK of their priority band. */
  async function requeue(access, id) {
    const q = await loadEntry(access, id);
    const entry = await moveEntry(
      q._id,
      ['called', 'skipped'],
      { status: 'waiting', orderAt: new Date() },
      { label: 'put back in the queue' },
    );
    await auditEntry(AUDIT_EVENTS.QUEUE_REQUEUED, entry);
    events.queue(entry, 'requeued');
    return entryResult(access, entry);
  }

  async function setPriority(access, id, { priority, reason }) {
    const q = await loadEntry(access, id);
    const before = q.priority;
    if (before === priority)
      throw conflict(`Priority is already ${priority}`, {
        details: [invalid('priority', 'No change', 'no_change')],
      });
    const entry = await db.withTransaction(async (session) => {
      const moved = await moveEntry(
        q._id,
        ['waiting', 'called'],
        { priority, priorityRank: rankOf(priority), priorityReason: reason },
        { session, label: 'reprioritised' },
      );
      await Encounter.updateOne({ _id: q.encounterId }, { $set: { priority } }, { session });
      return moved;
    });
    await auditEntry(AUDIT_EVENTS.QUEUE_PRIORITY_CHANGED, entry, {
      reason,
      metadata: { from: before, to: priority },
    });
    events.queue(entry, 'priority');
    return entryResult(access, entry);
  }

  /** Move a waiting patient to another provider of the department (or back to the pool with `providerId: null`). */
  async function reassign(access, id, { providerId }) {
    const q = await loadEntry(access, id);
    const place = await placement.resolve(access, 'queue.manage', {
      facilityId: q.facilityId,
      departmentId: q.departmentId,
    });
    if (providerId) {
      await providers.assertProvider(place.organizationId, providerId, place.target);
      await assertProviderFree(place, providerId);
    }
    const entry = await db.withTransaction(async (session) => {
      const set = providerId ? { providerId } : {};
      const moved = providerId
        ? await moveEntry(q._id, ['waiting', 'called'], set, { session, label: 'reassigned' })
        : await QueueEntry.findOneAndUpdate(
            { _id: q._id, status: inList(['waiting', 'called']) },
            { $unset: { providerId: '' } },
            { returnDocument: 'after', session },
          );
      if (!moved) throw stateConflict('queue entry', 'no longer waiting', 'reassigned');
      await Encounter.updateOne(
        { _id: q.encounterId, status: 'waiting' },
        providerId ? { $set: { providerId } } : { $unset: { providerId: '' } },
        { session },
      );
      return moved;
    });
    await auditEntry(AUDIT_EVENTS.QUEUE_REASSIGNED, entry, {
      metadata: { to: providerId ? String(providerId) : 'pool' },
    });
    events.queue(entry, 'reassigned');
    return entryResult(access, entry);
  }

  // ------------------------------------------------------------------------------------------ start / complete / cancel
  /** Doctor takes the patient: queue → in consultation, encounter → in consultation, appointment → in progress. */
  async function start(access, encounterId) {
    const e = await encounters.loadFor(access, encounterId, { write: 'encounter.update' });
    if (!access.can('clinical.write', targetOf(e)))
      await guards.deny('clinical.write', targetOf(e));
    if (e.providerId && String(e.providerId) !== String(access.userId))
      throw conflict('This patient is assigned to another provider', {
        details: [invalid('providerId', 'Assigned elsewhere', 'assigned_elsewhere')],
      });
    const now = new Date();
    const out = await db.withTransaction(async (session) => {
      await acquireLock(e.organizationId, `provider.${access.userId}`, { session });
      const busy = await Encounter.findOne(
        { providerId: access.userId, status: 'in_consultation', _id: ne(e._id) },
        { number: 1 },
      ).session(session);
      if (busy)
        throw conflict(`You already have a consultation in progress (${busy.number})`, {
          details: [
            invalid('providerId', 'Finish the current consultation first', 'provider_busy'),
          ],
        });
      const entry = await moveEntry(
        e.queueEntryId,
        ['waiting', 'called'],
        {
          status: 'in_consultation',
          consultationStartedAt: now,
          providerId: access.userId,
        },
        {
          session,
          filter: { providerId: inList([access.userId, null]) },
          label: 'started',
        },
      );
      const enc = await moveEncounter(
        e._id,
        encounterFrom('in_consultation'),
        'in_consultation',
        {
          startedAt: now,
          startedBy: access.userId,
          providerId: access.userId,
          updatedBy: access.userId,
        },
        { session, filter: { status: 'waiting' } },
      );
      const appt = await moveAppointment(enc, ['checked_in'], 'in_progress', access, { session });
      await timelineEvent(enc, 'encounter.started', 'Consultation started', access.userId, session);
      return { encounter: enc, entry, appointment: appt };
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_STARTED, out.encounter);
    events.queue(out.entry, 'started');
    events.encounter(out.encounter);
    if (out.appointment) events.appointment(out.appointment);
    return respond(access, out);
  }

  /** Finish the consultation. Documentation must exist; completion guards (e.g. an unissued prescription) may refuse. */
  async function complete(access, encounterId, options = {}) {
    const e = await encounters.loadFor(access, encounterId, { write: 'encounter.complete' });
    await encounters.assertAuthor(access, e);
    const now = new Date();
    const out = await db.withTransaction(async (session) => {
      const current = await Encounter.findOne({ _id: e._id }).session(session);
      if (current.status !== 'in_consultation')
        throw stateConflict('visit', current.status, 'completed');
      for (const g of completionGuards) await g({ encounter: current, access, session, options });
      const enc = await moveEncounter(
        e._id,
        encounterFrom('completed'),
        'completed',
        { completedAt: now, completedBy: access.userId, updatedBy: access.userId },
        { session },
      );
      const entry = await moveEntry(
        e.queueEntryId,
        queueFrom('completed'),
        { status: 'completed', completedAt: now },
        { session, label: 'completed' },
      );
      const appt = await moveAppointment(enc, ['in_progress'], 'completed', access, { session });
      await timelineEvent(
        enc,
        'encounter.completed',
        `Visit ${enc.number} completed`,
        access.userId,
        session,
      );
      return { encounter: enc, entry, appointment: appt };
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_COMPLETED, out.encounter);
    events.queue(out.entry, 'completed');
    events.encounter(out.encounter);
    if (out.appointment) events.appointment(out.appointment);
    return respond(access, out);
  }

  /**
   * Cancel a visit (everything it created moves together). `via` decides who may: reception cancels from the queue
   * (`queue.manage`, only before the consultation starts); a clinician cancels the encounter (`encounter.update`).
   */
  async function cancelVisit(access, encounterId, { reason, via }) {
    const e = await encounters.load(access, encounterId);
    const permission = via === 'queue' ? 'queue.manage' : 'encounter.update';
    if (!access.can(permission, targetOf(e))) await guards.deny(permission, targetOf(e));
    const from = via === 'queue' ? ['waiting'] : ['waiting', 'in_consultation'];
    const now = new Date();
    const out = await db.withTransaction(async (session) => {
      const enc = await moveEncounter(
        e._id,
        from,
        'cancelled',
        {
          cancelledAt: now,
          cancelledBy: access.userId,
          cancelReason: reason,
          updatedBy: access.userId,
        },
        { session },
      );
      const entry = await moveEntry(
        e.queueEntryId,
        via === 'queue' ? ['waiting', 'called', 'skipped'] : queueFrom('cancelled'),
        { status: 'cancelled', cancelledAt: now, cancelledBy: access.userId, cancelReason: reason },
        { session, label: 'cancelled' },
      );
      const appt = await moveAppointment(enc, ['checked_in', 'in_progress'], 'cancelled', access, {
        session,
        extra: { cancellation: { at: now, by: access.userId, reason } },
      });
      await timelineEvent(
        enc,
        'encounter.cancelled',
        `Visit ${enc.number} cancelled`,
        access.userId,
        session,
      );
      return { encounter: enc, entry, appointment: appt };
    });
    await auditEncounter(AUDIT_EVENTS.ENCOUNTER_CANCELLED, out.encounter, { reason });
    await auditEntry(AUDIT_EVENTS.QUEUE_CANCELLED, out.entry, { reason });
    events.queue(out.entry, 'cancelled');
    events.encounter(out.encounter);
    if (out.appointment) events.appointment(out.appointment);
    return respond(access, out);
  }

  const cancelFromQueue = async (access, queueId, { reason }) => {
    const q = await loadEntry(access, queueId, { permission: 'queue.manage' });
    return cancelVisit(access, q.encounterId, { reason, via: 'queue' });
  };

  /** Re-point queue entries on a patient merge (participant of the Phase 2 merge). */
  async function repoint(session, fromId, toId) {
    const q = await QueueEntry.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    const e = await Encounter.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { queueEntries: q.modifiedCount, encounters: e.modifiedCount };
  }

  return {
    checkIn,
    registerWalkIn,
    openDirect,
    board,
    summary,
    callNext,
    call,
    skip,
    requeue,
    setPriority,
    reassign,
    start,
    complete,
    cancelVisit,
    cancelFromQueue,
    registerCompletionGuard,
    repoint,
  };
}
