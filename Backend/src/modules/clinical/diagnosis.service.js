import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { allOf } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Diagnosis } from './clinical.models.js';

const primaryExists = () =>
  conflict('This visit already has a primary diagnosis — change that one first', {
    details: [
      { path: 'rank', message: 'A primary diagnosis already exists', code: 'primary_exists' },
    ],
  });

/**
 * Diagnoses (ADR-0028). Free text first with an optional `coding` pair, so a terminology service (ICD-10/11, SNOMED)
 * can be added later without migrating rows. At most one ACTIVE primary diagnosis per encounter — enforced by a partial
 * unique index, with a friendly pre-check. Only the assigned provider writes, only during the consultation; a wrong
 * entry is voided with a reason (after completion too) and stays visible as `entered_in_error`.
 */
export function createDiagnosisService({ audit, guards, ctx, providers, timeline }) {
  const dto = (d, names) => ({
    id: String(d._id),
    encounterId: String(d.encounterId),
    text: d.text,
    type: d.type,
    rank: d.rank,
    coding: d.coding?.system ? { system: d.coding.system, code: d.coding.code ?? null } : null,
    notes: d.notes ?? null,
    status: d.status,
    provider: names?.get(String(d.providerId)) ?? { id: String(d.providerId) },
    recordedAt: d.recordedAt,
    voidedAt: d.voidedAt ?? null,
    voidReason: d.voidReason ?? null,
  });

  const auditDiagnosis = (event, d, extra) =>
    audit.record({
      event,
      organizationId: d.organizationId,
      facilityId: d.facilityId,
      target: { type: 'Diagnosis', id: d._id },
      // ids, type, rank — never the diagnosis text
      metadata: {
        encounterId: String(d.encounterId),
        type: d.type,
        rank: d.rank,
        coded: Boolean(d.coding?.system),
        ...extra?.metadata,
      },
      reason: extra?.reason,
    });

  async function add(access, encounterId, body) {
    const e = await ctx.open(access, encounterId, {
      read: 'diagnosis.read',
      write: 'diagnosis.write',
      author: true,
      allow: ['in_consultation'],
    });
    if (body.rank === 'primary') {
      const has = await Diagnosis.countDocuments({
        encounterId: e._id,
        rank: 'primary',
        status: 'active',
      });
      if (has) throw primaryExists();
    }
    const doc = new Diagnosis({
      ...ctx.scopeOf(e),
      providerId: access.userId,
      text: body.text,
      type: body.type,
      rank: body.rank,
      coding: body.coding,
      notes: body.notes,
      recordedAt: new Date(),
    });
    try {
      await doc.save();
    } catch (err) {
      if (err?.code === 11000) throw primaryExists();
      throw err;
    }
    await timeline.record({
      organizationId: e.organizationId,
      patientId: e.patientId,
      facilityId: e.facilityId,
      actorUserId: access.userId,
      type: 'diagnosis.recorded',
      summary: `${doc.rank === 'primary' ? 'Primary diagnosis' : 'Diagnosis'} recorded`,
      ref: { type: 'encounter', id: String(e._id) },
    });
    await auditDiagnosis(AUDIT_EVENTS.DIAGNOSIS_RECORDED, doc);
    return dto(doc, await providers.names([access.userId]));
  }

  async function list(access, encounterId) {
    const e = await ctx.open(access, encounterId, { read: 'diagnosis.read' });
    const items = await Diagnosis.find({ encounterId: e._id })
      .sort({ recordedAt: 1, _id: 1 })
      .limit(100)
      .lean();
    const names = await providers.names(items.map((d) => d.providerId));
    return { items: items.map((d) => dto(d, names)) };
  }

  async function load(access, id, write = true) {
    const d = await Diagnosis.findOne({ _id: id });
    if (!d || !access.can('diagnosis.read', ctx.targetOf(d))) throw notFound('Diagnosis not found');
    if (write && !access.can('diagnosis.write', ctx.targetOf(d)))
      await guards.deny('diagnosis.write', ctx.targetOf(d));
    if (write && String(d.providerId) !== String(access.userId))
      await guards.deny('diagnosis.write', ctx.targetOf(d), { reason: 'not_author' });
    return d;
  }

  async function update(access, id, body) {
    const d = await load(access, id);
    if (d.status !== 'active')
      throw conflict('A voided diagnosis cannot be changed', {
        details: [{ path: 'status', message: 'Voided', code: 'voided' }],
      });
    // Only while the consultation is running; afterwards the record is frozen (void + re-enter instead).
    await ctx.open(access, d.encounterId, { read: 'diagnosis.read', allow: ['in_consultation'] });
    const fields = [];
    for (const k of ['text', 'type', 'rank', 'notes', 'coding']) {
      if (body[k] === undefined) continue;
      d.set(k, body[k] === null ? undefined : body[k]);
      fields.push(k);
    }
    if (body.rank === 'primary' && d.isModified('rank')) {
      const has = await Diagnosis.countDocuments({
        encounterId: d.encounterId,
        rank: 'primary',
        status: 'active',
      });
      if (has) throw primaryExists();
    }
    d.updatedBy = access.userId;
    try {
      await d.save();
    } catch (err) {
      if (err?.code === 11000) throw primaryExists();
      throw err;
    }
    await auditDiagnosis(AUDIT_EVENTS.DIAGNOSIS_UPDATED, d, { metadata: { fields } });
    return dto(d, await providers.names([d.providerId]));
  }

  async function voidDiagnosis(access, id, { reason }) {
    const d = await load(access, id);
    const res = await Diagnosis.findOneAndUpdate(
      { _id: d._id, status: 'active' },
      {
        $set: {
          status: 'entered_in_error',
          voidedAt: new Date(),
          voidedBy: access.userId,
          voidReason: reason,
        },
      },
      { returnDocument: 'after' },
    );
    if (!res)
      throw conflict('This diagnosis was already marked as entered in error', {
        details: [{ path: 'status', message: 'Already voided', code: 'already_voided' }],
      });
    await auditDiagnosis(AUDIT_EVENTS.DIAGNOSIS_VOIDED, res, { reason });
    return dto(res, await providers.names([res.providerId]));
  }

  /** Active diagnoses across a patient's visits (scoped by `diagnosis.read`) for the clinical summary. */
  async function recentForPatient(access, patientId, { limit }) {
    const items = await Diagnosis.find(
      allOf(scopeFilter(access, 'diagnosis.read'), { patientId, status: 'active' }),
    )
      .sort({ recordedAt: -1, _id: 1 })
      .limit(limit)
      .lean();
    const names = await providers.names(items.map((d) => d.providerId));
    return items.map((d) => dto(d, names));
  }

  /** At least one active diagnosis exists — used by the completion guard. */
  const hasActive = (encounterId, session) =>
    Diagnosis.countDocuments({ encounterId, status: 'active' }).session(session ?? null);

  async function repoint(session, fromId, toId) {
    const res = await Diagnosis.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { diagnoses: res.modifiedCount };
  }

  return { add, list, update, voidDiagnosis, recentForPatient, hasActive, repoint };
}
