import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { localDateOf } from '../../core/time/zoned.js';
import { allOf } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { nextNumber } from '../numbering/counter.model.js';
import { Facility, Organization } from '../organizations/organization.model.js';
import { loadIdentityPatients, toIdentity } from '../patients/patient-identity.js';
import { Encounter } from '../encounters/encounter.model.js';
import { Prescription } from './clinical.models.js';

/**
 * Prescription FOUNDATION (ADR-0028): what the doctor prescribed, nothing about stock or dispensing (Phase 7).
 * Items are embedded and replaced as a unit. A prescription is a DRAFT (editable, revision-checked) until ISSUED
 * (immutable); an issued one can only be CANCELLED, with a reason. A partial unique index allows one draft per encounter,
 * so a double-click can never create two. A draft that still has items blocks completing the visit unless the doctor
 * explicitly discards it.
 */
export function createPrescriptionService({ audit, guards, ctx, providers, timeline, visits, db }) {
  const itemDto = (i) => ({
    id: String(i._id),
    medicationName: i.medicationName,
    dosage: i.dosage,
    route: i.route,
    frequency: i.frequency,
    duration: i.duration?.value ? { value: i.duration.value, unit: i.duration.unit } : null,
    quantity: i.quantity ?? null,
    instructions: i.instructions ?? null,
  });

  const dto = (p, names) => ({
    id: String(p._id),
    number: p.number,
    encounterId: String(p.encounterId),
    status: p.status,
    date: p.date,
    notes: p.notes ?? null,
    revision: p.revision,
    items: (p.items ?? []).map(itemDto),
    provider: names?.get(String(p.providerId)) ?? { id: String(p.providerId) },
    issuedAt: p.issuedAt ?? null,
    cancelledAt: p.cancelledAt ?? null,
    cancelReason: p.cancelReason ?? null,
    createdAt: p.createdAt,
  });

  const auditRx = (event, p, extra) =>
    audit.record({
      event,
      organizationId: p.organizationId,
      facilityId: p.facilityId,
      target: { type: 'Prescription', id: p._id },
      reason: extra?.reason,
      // item count and numbers only — never medication names or instructions
      metadata: {
        number: p.number,
        encounterId: String(p.encounterId),
        itemCount: p.items?.length ?? 0,
        ...extra?.metadata,
      },
    });

  const draftExists = (existingId) =>
    conflict('This visit already has a draft prescription — continue that one', {
      details: [
        {
          path: 'encounterId',
          message: 'A draft already exists',
          code: 'draft_exists',
          prescriptionId: existingId ? String(existingId) : undefined,
        },
      ],
    });

  async function create(access, encounterId, body) {
    const e = await ctx.open(access, encounterId, {
      read: 'prescription.read',
      write: 'prescription.write',
      author: true,
      allow: ['in_consultation'],
    });
    const existing = await Prescription.findOne(
      { encounterId: e._id, status: 'draft' },
      { _id: 1 },
    ).lean();
    if (existing) throw draftExists(existing._id);
    const org = await Organization.findOne({ _id: e.organizationId }, { timezone: 1 }).lean();
    let doc;
    try {
      doc = await db.withTransaction(async (session) => {
        const p = new Prescription({
          ...ctx.scopeOf(e),
          providerId: access.userId,
          number: await nextNumber(e.organizationId, 'prescription.number', 'RX', { session }),
          date: localDateOf(new Date(), org?.timezone ?? 'UTC'),
          notes: body.notes,
          items: body.items ?? [],
        });
        await p.save({ session });
        return p;
      });
    } catch (err) {
      if (err?.code === 11000) throw draftExists();
      throw err;
    }
    await auditRx(AUDIT_EVENTS.PRESCRIPTION_CREATED, doc);
    return dto(doc, await providers.names([access.userId]));
  }

  async function loadOwn(access, id, { allowStatuses } = {}) {
    const p = await Prescription.findOne({ _id: id });
    if (!p || !access.can('prescription.read', ctx.targetOf(p)))
      throw notFound('Prescription not found');
    if (!access.can('prescription.write', ctx.targetOf(p)))
      await guards.deny('prescription.write', ctx.targetOf(p));
    if (String(p.providerId) !== String(access.userId))
      await guards.deny('prescription.write', ctx.targetOf(p), { reason: 'not_author' });
    if (allowStatuses && !allowStatuses.includes(p.status))
      throw conflict(`This prescription is ${p.status}`, {
        details: [{ path: 'status', message: `Prescription is ${p.status}`, code: 'not_editable' }],
      });
    return p;
  }

  async function update(access, id, body) {
    const p = await loadOwn(access, id, { allowStatuses: ['draft'] });
    await ctx.open(access, p.encounterId, {
      read: 'prescription.read',
      allow: ['in_consultation'],
    });
    const set = {};
    if (body.items !== undefined) set.items = body.items;
    if (body.notes !== undefined) set.notes = body.notes;
    const res = await Prescription.findOneAndUpdate(
      { _id: p._id, status: 'draft', revision: body.revision },
      { $set: set, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    );
    if (!res)
      throw conflict('This prescription was changed elsewhere — reload to see the latest version', {
        details: [{ path: 'revision', message: 'Stale', code: 'stale_revision' }],
      });
    await auditRx(AUDIT_EVENTS.PRESCRIPTION_UPDATED, res, {
      metadata: { fields: Object.keys(set) },
    });
    return dto(res, await providers.names([res.providerId]));
  }

  async function issue(access, id, { revision }) {
    const p = await loadOwn(access, id, { allowStatuses: ['draft'] });
    await ctx.open(access, p.encounterId, {
      read: 'prescription.read',
      allow: ['in_consultation'],
    });
    if (!p.items.length)
      throw validationError([
        { path: 'items', message: 'Add at least one medication before issuing', code: 'empty' },
      ]);
    const res = await db.withTransaction(async (session) => {
      const issued = await Prescription.findOneAndUpdate(
        { _id: p._id, status: 'draft', revision },
        { $set: { status: 'issued', issuedAt: new Date() }, $inc: { revision: 1 } },
        { returnDocument: 'after', session },
      );
      if (!issued)
        throw conflict(
          'This prescription was changed elsewhere — reload to see the latest version',
          {
            details: [{ path: 'revision', message: 'Stale', code: 'stale_revision' }],
          },
        );
      await timeline.record(
        {
          organizationId: p.organizationId,
          patientId: p.patientId,
          facilityId: p.facilityId,
          actorUserId: access.userId,
          type: 'prescription.issued',
          summary: `Prescription ${p.number} issued`,
          ref: { type: 'encounter', id: String(p.encounterId) },
        },
        { session },
      );
      return issued;
    });
    await auditRx(AUDIT_EVENTS.PRESCRIPTION_ISSUED, res);
    return dto(res, await providers.names([res.providerId]));
  }

  /** Discard a draft or cancel an issued prescription (reason required for an issued one). */
  async function cancel(access, id, { reason }) {
    const p = await loadOwn(access, id, { allowStatuses: ['draft', 'issued'] });
    if (p.status === 'issued' && !reason)
      throw validationError([
        { path: 'reason', message: 'Say why the prescription is cancelled', code: 'required' },
      ]);
    const res = await Prescription.findOneAndUpdate(
      { _id: p._id, status: p.status },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: access.userId,
          cancelReason: reason,
        },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after' },
    );
    if (!res)
      throw conflict('This prescription was changed elsewhere — reload to see the latest version', {
        details: [{ path: 'status', message: 'Changed', code: 'stale_revision' }],
      });
    await auditRx(AUDIT_EVENTS.PRESCRIPTION_CANCELLED, res, {
      reason,
      metadata: { was: p.status },
    });
    return dto(res, await providers.names([res.providerId]));
  }

  async function list(access, encounterId) {
    const e = await ctx.open(access, encounterId, { read: 'prescription.read' });
    const items = await Prescription.find({ encounterId: e._id })
      .sort({ createdAt: -1, _id: 1 })
      .limit(50)
      .lean();
    const names = await providers.names(items.map((p) => p.providerId));
    return { items: items.map((p) => dto(p, names)) };
  }

  /** Everything the printable prescription needs: the prescription, the patient identity, the place and the prescriber. */
  async function get(access, id) {
    const p = await Prescription.findOne({ _id: id }).lean();
    if (!p || !access.can('prescription.read', ctx.targetOf(p)))
      throw notFound('Prescription not found');
    const [names, identities, facility, enc] = await Promise.all([
      providers.names([p.providerId]),
      loadIdentityPatients([p.patientId]),
      Facility.findOne({ _id: p.facilityId }, { name: 1, address: 1, contact: 1 }).lean(),
      Encounter.findOne({ _id: p.encounterId }, { number: 1, localDate: 1, status: 1 }).lean(),
    ]);
    const patient = identities.get(String(p.patientId));
    return {
      ...dto(p, names),
      patient: patient ? toIdentity(patient, access) : { id: String(p.patientId) },
      facility: { name: facility?.name ?? null, phone: facility?.contact?.phone ?? null },
      encounter: enc
        ? { id: String(p.encounterId), number: enc.number, status: enc.status, date: enc.localDate }
        : null,
    };
  }

  async function recentForPatient(access, patientId, { limit }) {
    const items = await Prescription.find(
      allOf(scopeFilter(access, 'prescription.read'), { patientId, status: 'issued' }),
    )
      .sort({ createdAt: -1, _id: 1 })
      .limit(limit)
      .lean();
    const names = await providers.names(items.map((p) => p.providerId));
    return items.map((p) => dto(p, names));
  }

  /**
   * Completion guard (registered with the visit service): an unissued draft with items stops the visit from closing unless
   * the doctor chose to discard it; an empty draft is simply tidied away.
   */
  async function completionGuard({ encounter, session, options }) {
    const draft = await Prescription.findOne({
      encounterId: encounter._id,
      status: 'draft',
    }).session(session);
    if (!draft) return;
    if (draft.items.length && !options.discardDrafts)
      throw conflict(
        'There is a draft prescription with medications — issue it, or discard it to complete the visit',
        {
          details: [
            {
              path: 'prescription',
              message: 'Draft prescription pending',
              code: 'draft_prescription',
              prescriptionId: String(draft._id),
            },
          ],
        },
      );
    await Prescription.updateOne(
      { _id: draft._id, status: 'draft' },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: 'Discarded when the visit was completed',
        },
      },
      { session },
    );
  }
  visits.registerCompletionGuard(completionGuard);

  async function repoint(session, fromId, toId) {
    const res = await Prescription.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { prescriptions: res.modifiedCount };
  }

  return { create, update, issue, cancel, list, get, recentForPatient, repoint };
}
