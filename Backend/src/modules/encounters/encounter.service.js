import { AUDIT_EVENTS, CONSULTATION_SECTION_KEYS } from '@hospital-erp/shared';
import { between, inList } from '../../core/db/query.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { searchFilter } from '../../core/db/searchable.js';
import { allOf, paginate } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Patient } from '../patients/patient.model.js';
import { loadIdentityPatients } from '../patients/patient-identity.js';
import { Appointment } from '../appointments/appointment.model.js';
import { QueueEntry } from '../opd/queue.model.js';
import { Encounter } from './encounter.model.js';
import { toEncounterDto } from './encounter.dto.js';

const invalid = (path, message, code = 'invalid') => ({ path, message, code });

/**
 * Encounters (ADR-0028): reading, the operational edit, and the consultation document. Lifecycle moves (check-in, start,
 * complete, cancel) belong to the visit service because they change the queue entry and the appointment in the same
 * transaction; this service never changes `status`.
 *
 * Clinical content is gated by permission AT THE ENCOUNTER'S PLACE, separately from `encounter.read`: a caller who may
 * see that a visit exists but lacks `clinical.read` gets 404 for the consultation (it does not exist for them).
 */
export function createEncounterService({ audit, guards, placement, providers, events }) {
  const targetOf = (e) => ({
    organizationId: e.organizationId,
    facilityId: e.facilityId,
    departmentId: e.departmentId,
  });

  async function load(access, id, { read = 'encounter.read', session } = {}) {
    const e = await Encounter.findOne({ _id: id }).session(session ?? null);
    if (!e || !access.can(read, targetOf(e))) throw notFound('Encounter not found');
    return e;
  }

  async function loadFor(access, id, { read = 'encounter.read', write, session } = {}) {
    const e = await load(access, id, { read, session });
    if (write && !access.can(write, targetOf(e))) await guards.deny(write, targetOf(e));
    return e;
  }

  /** The assigned provider is the only author of clinical content for an encounter (ADR-0028). */
  async function assertAuthor(access, e) {
    if (!e.providerId || String(e.providerId) !== String(access.userId))
      await guards.deny('clinical.write', targetOf(e), { reason: 'not_assigned_provider' });
  }

  async function decorate(access, items) {
    const [identities, provs, names, appts, queues] = await Promise.all([
      loadIdentityPatients(items.map((e) => e.patientId)),
      providers.names(items.map((e) => e.providerId)),
      placement.names(items),
      Appointment.find(
        { _id: inList(items.map((e) => e.appointmentId).filter(Boolean)) },
        { number: 1, startTime: 1, localDate: 1 },
      ).lean(),
      QueueEntry.find(
        { _id: inList(items.map((e) => e.queueEntryId).filter(Boolean)) },
        { tokenLabel: 1, status: 1 },
      ).lean(),
    ]);
    const apptById = new Map(appts.map((a) => [String(a._id), a]));
    const queueById = new Map(queues.map((q) => [String(q._id), q]));
    const now = new Date();
    return items.map((e) =>
      toEncounterDto(e, {
        patient: identities.get(String(e.patientId)),
        provider: provs.get(String(e.providerId)),
        facility: names.facilities.get(String(e.facilityId)),
        department: names.departments.get(String(e.departmentId)),
        appointment: apptById.get(String(e.appointmentId)),
        queue: queueById.get(String(e.queueEntryId)),
        access,
        now,
      }),
    );
  }

  async function list(access, q) {
    const parts = [scopeFilter(access, 'encounter.read')];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ departmentId: q.departmentId });
    if (q.providerId) parts.push({ providerId: q.providerId });
    if (q.patientId) parts.push({ patientId: q.patientId });
    if (q.status) parts.push({ status: inList(q.status) });
    if (q.from || q.to) parts.push({ localDate: between(q.from, q.to) });
    if (q.q) {
      const t = q.q.trim();
      const textFilter = /^[A-Za-z]{2,10}-\d{3,}$/.test(t)
        ? { mrn: t.toUpperCase() }
        : searchFilter(t);
      // Patient visibility is the Phase 2 rule; encounters are further narrowed by the encounter scope above.
      const ids = await Patient.find(allOf({ deletedAt: null }, textFilter), { _id: 1 })
        .limit(200)
        .lean();
      parts.push({ patientId: inList(ids.map((p) => p._id)) });
    }
    const sort = [[q.sort.replace('-', ''), q.sort.startsWith('-') ? -1 : 1]];
    const { items, total } = await paginate(Encounter, {
      filter: allOf(...parts),
      sort,
      page: q.page,
      limit: q.limit,
    });
    return { items: await decorate(access, items), total };
  }

  async function get(access, id) {
    const e = await load(access, id);
    await audit.record({
      event: AUDIT_EVENTS.ENCOUNTER_VIEWED,
      organizationId: e.organizationId,
      facilityId: e.facilityId,
      target: { type: 'Encounter', id: e._id },
      metadata: { number: e.number, departmentId: String(e.departmentId) },
    });
    return (await decorate(access, [e]))[0];
  }

  /** Operational edit: reason for visit and payer metadata. Status, provider and priority have their own actions. */
  async function update(access, id, body) {
    const e = await loadFor(access, id, { write: 'encounter.update' });
    if (!['waiting', 'in_consultation', 'registered'].includes(e.status))
      throw conflict('A closed visit can no longer be changed', {
        details: [invalid('status', `Visit is ${e.status}`, 'closed')],
      });
    const fields = [];
    if (body.reason !== undefined) {
      e.reason = body.reason ?? undefined;
      fields.push('reason');
    }
    if (body.payer !== undefined) {
      e.payer = { kind: body.payer.kind, reference: body.payer.reference };
      fields.push('payer');
    }
    e.updatedBy = access.userId;
    await e.save();
    await audit.record({
      event: AUDIT_EVENTS.ENCOUNTER_UPDATED,
      organizationId: e.organizationId,
      facilityId: e.facilityId,
      target: { type: 'Encounter', id: e._id },
      metadata: { number: e.number, fields },
    });
    events.encounter(e);
    return (await decorate(access, [e]))[0];
  }

  // ------------------------------------------------------------------------------------------ consultation
  const consultationDto = (e, access) => {
    const c = e.consultation ?? {};
    return {
      encounterId: String(e._id),
      status: e.status,
      revision: c.revision ?? 0,
      sections: Object.fromEntries(CONSULTATION_SECTION_KEYS.map((k) => [k, c[k] ?? ''])),
      followUp: { date: c.followUp?.date ?? null, instructions: c.followUp?.instructions ?? '' },
      savedAt: c.savedAt ?? null,
      savedBy: c.savedBy ? String(c.savedBy) : null,
      // editable only by the assigned provider while the consultation is running
      editable:
        e.status === 'in_consultation' &&
        access.can('clinical.write', targetOf(e)) &&
        String(e.providerId) === String(access.userId),
    };
  };

  async function getConsultation(access, id) {
    const e = await load(access, id, { read: 'clinical.read' });
    return consultationDto(e, access);
  }

  /**
   * Save (or autosave) the consultation. Every save states the revision it was based on; the write is a compare-and-set
   * on that revision, so two browser tabs — or a doctor and a colleague — can never overwrite each other silently.
   * Sections not mentioned are untouched; an empty string clears a section.
   */
  async function saveConsultation(access, id, body) {
    const e = await loadFor(access, id, { read: 'clinical.read', write: 'clinical.write' });
    await assertAuthor(access, e);
    if (e.status !== 'in_consultation')
      throw conflict('The consultation can only be edited while it is in progress', {
        details: [invalid('status', `Visit is ${e.status}`, 'not_in_consultation')],
      });
    const set = { 'consultation.savedAt': new Date(), 'consultation.savedBy': access.userId };
    const unset = {};
    const changed = [];
    for (const k of CONSULTATION_SECTION_KEYS) {
      if (body.sections?.[k] === undefined) continue;
      changed.push(k);
      if (body.sections[k] === '') unset[`consultation.${k}`] = '';
      else set[`consultation.${k}`] = body.sections[k];
    }
    if (body.followUp) {
      changed.push('followUp');
      for (const k of ['date', 'instructions']) {
        if (body.followUp[k] === undefined) continue;
        if (body.followUp[k] === null || body.followUp[k] === '')
          unset[`consultation.followUp.${k}`] = '';
        else set[`consultation.followUp.${k}`] = body.followUp[k];
      }
    }
    const res = await Encounter.findOneAndUpdate(
      { _id: e._id, status: 'in_consultation', 'consultation.revision': body.revision },
      {
        $set: { ...set, updatedBy: access.userId },
        $inc: { 'consultation.revision': 1 },
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { returnDocument: 'after' },
    );
    if (!res) {
      const now = await Encounter.findOne(
        { _id: e._id },
        { 'consultation.revision': 1, status: 1 },
      ).lean();
      throw conflict(
        now?.status !== 'in_consultation'
          ? 'The consultation is no longer in progress'
          : 'This consultation was changed elsewhere — reload to see the latest version before saving',
        {
          details: [
            invalid(
              'revision',
              'Stale revision',
              now?.status !== 'in_consultation' ? 'not_in_consultation' : 'stale_revision',
            ),
          ],
        },
      );
    }
    await audit.record({
      event: AUDIT_EVENTS.CONSULTATION_SAVED,
      organizationId: e.organizationId,
      facilityId: e.facilityId,
      target: { type: 'Encounter', id: e._id },
      // Section NAMES only — consultation text is clinical content and never enters the audit trail.
      metadata: { number: e.number, sections: changed, autosave: Boolean(body.autosave) },
    });
    return consultationDto(res, access);
  }

  return {
    list,
    get,
    update,
    getConsultation,
    saveConsultation,
    // shared helpers
    load,
    loadFor,
    assertAuthor,
    decorate,
    targetOf,
  };
}
