import { TIMELINE_EVENT_TYPES } from '@hospital-erp/shared';
import { inList } from '../../core/db/query.js';
import { coversAny } from '../rbac/delegation.js';
import { PatientTimelineEvent } from './patient-timeline.model.js';
import { patientElements } from './patient.rules.js';

/**
 * The patient timeline: an append-only event stream (ADR-0023).
 *
 *   record()   called by the module that owns the event — only types registered in
 *              `TIMELINE_EVENT_TYPES` are accepted, so nothing can invent (or pre-announce) events for modules
 *              that do not exist yet. Pass `{ session }` to write inside the caller's transaction.
 *   list()     newest first, paginated, filtered to the event types the caller may see: a type may demand an extra
 *              permission (`requires`), evaluated against the patient's scope elements.
 *
 * Summaries are short, human-readable and carry no demographic or clinical content; the full story lives in the
 * source module, referenced by `ref`.
 */
export function createPatientTimelineService() {
  async function record(
    { organizationId, patientId, type, summary, facilityId, actorUserId, ref, occurredAt },
    { session } = {},
  ) {
    if (!TIMELINE_EVENT_TYPES[type]) throw new Error(`Unregistered timeline event type "${type}"`);
    const [doc] = await PatientTimelineEvent.create(
      [
        {
          organizationId,
          patientId,
          type,
          summary: String(summary).slice(0, 200),
          facilityId,
          actorUserId,
          ref,
          occurredAt: occurredAt ?? new Date(),
        },
      ],
      session ? { session } : undefined,
    );
    return doc;
  }

  function visibleTypes(access, patient) {
    const elements = patientElements(patient);
    return Object.entries(TIMELINE_EVENT_TYPES)
      .filter(([, def]) => !def.requires || coversAny(access, def.requires, elements))
      .map(([type]) => type);
  }

  async function list(access, patient, { page, limit, type }) {
    let types = visibleTypes(access, patient);
    if (type) types = types.filter((t) => t === type);
    const filter = { patientId: patient._id, type: inList(types) };
    const [items, total] = await Promise.all([
      PatientTimelineEvent.find(filter)
        .sort({ occurredAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      PatientTimelineEvent.countDocuments(filter),
    ]);
    return {
      items: items.map((e) => ({
        id: String(e._id),
        type: e.type,
        label: TIMELINE_EVENT_TYPES[e.type].label,
        source: TIMELINE_EVENT_TYPES[e.type].source,
        occurredAt: e.occurredAt,
        summary: e.summary,
        facilityId: e.facilityId ? String(e.facilityId) : null,
        actorUserId: e.actorUserId ? String(e.actorUserId) : null,
        ref: e.ref?.type ? { type: e.ref.type, id: e.ref.id } : null,
        viaMergedPatientId: e.viaMergedPatientId ? String(e.viaMergedPatientId) : null,
      })),
      total,
    };
  }

  return { record, list, visibleTypes };
}
