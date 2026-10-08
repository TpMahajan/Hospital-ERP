import { AUDIT_EVENTS, VITAL_FIELDS, computeBmi } from '@hospital-erp/shared';
import { inList } from '../../core/db/query.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { allOf } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Vitals } from './clinical.models.js';

/**
 * Vitals (ADR-0028). A set is immutable: a wrong entry is voided (`entered_in_error`, with a reason) and a new set is
 * recorded — the history is never rewritten. The system stores measurements; it never labels them normal/abnormal.
 * Nurses record during triage (`waiting`) and during the consultation; nothing is added after the visit closes.
 */
export function createVitalsService({ audit, guards, ctx, providers, timeline }) {
  const dto = (v, names) => ({
    id: String(v._id),
    encounterId: String(v.encounterId),
    recordedAt: v.recordedAt,
    recordedBy: names?.get(String(v.recordedBy)) ?? { id: String(v.recordedBy) },
    ...Object.fromEntries(VITAL_FIELDS.map((k) => [k, v[k] ?? null])),
    bmi: v.bmi ?? null,
    note: v.note ?? null,
    status: v.status,
    voidedAt: v.voidedAt ?? null,
    voidReason: v.voidReason ?? null,
  });

  async function record(access, encounterId, body) {
    const e = await ctx.open(access, encounterId, {
      read: 'vitals.read',
      write: 'vitals.write',
      allow: ['waiting', 'in_consultation'],
    });
    const doc = new Vitals({
      ...ctx.scopeOf(e),
      recordedAt: new Date(),
      recordedBy: access.userId,
      ...Object.fromEntries(
        VITAL_FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]),
      ),
      bmi: computeBmi(body.heightCm, body.weightKg) ?? undefined,
      note: body.note,
    });
    await doc.save();
    await timeline.record({
      organizationId: e.organizationId,
      patientId: e.patientId,
      facilityId: e.facilityId,
      actorUserId: access.userId,
      type: 'vitals.recorded',
      summary: 'Vitals recorded',
      ref: { type: 'encounter', id: String(e._id) },
    });
    // The audit row names which measurements were taken, never their values.
    await audit.record({
      event: AUDIT_EVENTS.VITALS_RECORDED,
      organizationId: e.organizationId,
      facilityId: e.facilityId,
      target: { type: 'Vitals', id: doc._id },
      metadata: {
        encounterId: String(e._id),
        departmentId: String(e.departmentId),
        fields: VITAL_FIELDS.filter((k) => body[k] !== undefined),
      },
    });
    const names = await providers.names([access.userId]);
    return dto(doc, names);
  }

  async function list(access, encounterId) {
    const e = await ctx.open(access, encounterId, { read: 'vitals.read' });
    const items = await Vitals.find({ encounterId: e._id })
      .sort({ recordedAt: -1, _id: 1 })
      .limit(100)
      .lean();
    const names = await providers.names(items.map((v) => v.recordedBy));
    return { items: items.map((v) => dto(v, names)) };
  }

  async function voidSet(access, id, { reason }) {
    const v = await Vitals.findOne({ _id: id });
    if (!v || !access.can('vitals.read', ctx.targetOf(v))) throw notFound('Vitals not found');
    if (!access.can('vitals.write', ctx.targetOf(v)))
      await guards.deny('vitals.write', ctx.targetOf(v));
    // The person who recorded it, or the treating provider, may retract it.
    const isRecorder = String(v.recordedBy) === String(access.userId);
    if (!isRecorder && !access.can('clinical.write', ctx.targetOf(v)))
      await guards.deny('vitals.write', ctx.targetOf(v), { reason: 'not_recorder' });
    const res = await Vitals.findOneAndUpdate(
      { _id: v._id, status: 'active' },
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
      throw conflict('These vitals were already marked as entered in error', {
        details: [{ path: 'status', message: 'Already voided', code: 'already_voided' }],
      });
    await audit.record({
      event: AUDIT_EVENTS.VITALS_VOIDED,
      organizationId: v.organizationId,
      facilityId: v.facilityId,
      target: { type: 'Vitals', id: v._id },
      reason,
      metadata: { encounterId: String(v.encounterId) },
    });
    const names = await providers.names([res.recordedBy]);
    return dto(res, names);
  }

  /** A patient's recent vitals across visits, for the trend chart — bounded and scoped by `vitals.read`. */
  async function trend(access, patientId, { limit }) {
    const items = await Vitals.find(
      allOf(scopeFilter(access, 'vitals.read'), { patientId, status: 'active' }),
    )
      .sort({ recordedAt: -1, _id: 1 })
      .limit(limit)
      .lean();
    const names = await providers.names(items.map((v) => v.recordedBy));
    return { items: items.map((v) => dto(v, names)).reverse() };
  }

  async function repoint(session, fromId, toId) {
    const res = await Vitals.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { vitals: res.modifiedCount };
  }

  return { record, list, voidSet, trend, repoint, inList };
}
