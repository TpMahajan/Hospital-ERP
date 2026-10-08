import { AUDIT_EVENTS, DEFAULT_LOOKUPS } from '@hospital-erp/shared';
import { inList } from '../../core/db/query.js';
import { conflict } from '../../core/errors/app-error.js';
import { holdsInOrganization } from '../rbac/delegation.js';
import { DiagnosticLookup } from './diagnostics.models.js';

/**
 * Configurable vocabularies (specimen types, rejection reasons, modalities). An organization starts with the defaults in
 * `@hospital-erp/shared`, seeded lazily and idempotently on first use (an upsert per default — safe under concurrency),
 * and may then add, rename, reorder or retire entries. Retiring an entry never breaks records that already use it: lookups
 * are resolved by code and a retired code still has its label.
 */
export function createLookupService({ audit, guards }) {
  const ensured = new Set(); // organizations whose defaults are known to exist (per process)

  async function ensureDefaults(organizationId) {
    const key = String(organizationId);
    if (ensured.has(key)) return;
    const ops = [];
    for (const [kind, entries] of Object.entries(DEFAULT_LOOKUPS)) {
      entries.forEach((e, index) =>
        ops.push({
          updateOne: {
            filter: { organizationId, kind, code: e.code },
            update: {
              $setOnInsert: {
                label: e.label,
                sortOrder: (index + 1) * 10,
                active: true,
              },
            },
            upsert: true,
          },
        }),
      );
    }
    await DiagnosticLookup.bulkWrite(ops, { ordered: false });
    ensured.add(key);
  }

  const dto = (l) => ({
    kind: l.kind,
    code: l.code,
    label: l.label,
    sortOrder: l.sortOrder,
    active: l.active,
  });

  async function list(access, organizationId, { kind, includeInactive = false } = {}) {
    if (!holdsInOrganization(access, 'diagnostic.catalog.read', organizationId)) return [];
    await ensureDefaults(organizationId);
    const rows = await DiagnosticLookup.find({
      organizationId,
      ...(kind ? { kind } : {}),
      ...(includeInactive ? {} : { active: true }),
    })
      .sort({ kind: 1, sortOrder: 1, label: 1 })
      .limit(500)
      .lean();
    return rows.map(dto);
  }

  /** label maps by kind for DTO decoration (includes retired entries so old records keep their labels). */
  async function labelMaps(organizationId, kinds = ['specimen_type', 'modality']) {
    await ensureDefaults(organizationId);
    const rows = await DiagnosticLookup.find({ organizationId, kind: inList(kinds) }).lean();
    const out = {};
    for (const k of kinds) out[k] = new Map();
    for (const r of rows) out[r.kind].set(r.code, r.label);
    return out;
  }

  /** An ACTIVE entry (for validating input), or null. */
  async function active(organizationId, kind, code) {
    await ensureDefaults(organizationId);
    const row = await DiagnosticLookup.findOne({ organizationId, kind, code, active: true }).lean();
    return row ? dto(row) : null;
  }

  async function upsert(access, organizationId, kind, code, body) {
    await guards.requireAt(access, 'diagnostic.catalog.manage', { organizationId });
    await ensureDefaults(organizationId);
    let doc = await DiagnosticLookup.findOne({ organizationId, kind, code });
    const created = !doc;
    if (!doc) {
      if (!body.label)
        throw conflict('A new entry needs a label', {
          details: [{ path: 'label', message: 'Required', code: 'required' }],
        });
      doc = new DiagnosticLookup({ organizationId, kind, code, label: body.label });
    }
    for (const f of ['label', 'sortOrder', 'active'])
      if (body[f] !== undefined) doc.set(f, body[f]);
    await doc.save();
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_LOOKUP_CHANGED,
      organizationId,
      target: { type: 'DiagnosticLookup', id: doc._id },
      metadata: { kind, code, created, active: doc.active },
    });
    return dto(doc);
  }

  return { ensureDefaults, list, labelMaps, active, upsert };
}
