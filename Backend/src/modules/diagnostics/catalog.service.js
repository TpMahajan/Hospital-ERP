import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { inList, size } from '../../core/db/query.js';
import { searchFilter } from '../../core/db/searchable.js';
import { conflict, forbidden, notFound, validationError } from '../../core/errors/app-error.js';
import { allOf, paginate, saveUnique, transitionStatus } from '../master-data/index.js';
import { holdsInOrganization } from '../rbac/delegation.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Department, Facility } from '../organizations/organization.model.js';
import { DiagnosticCatalogItem } from './diagnostics.models.js';

const UPDATABLE = [
  'name',
  'shortName',
  'category',
  'description',
  'specimenType',
  'preparation',
  'fastingRequired',
  'fastingHours',
  'turnaroundMinutes',
  'modality',
  'defaultBodyPart',
  'performingDepartmentId',
  'facilityIds',
  'parameters',
  'metadata',
];

const invalid = (path, message, code = 'invalid') => ({ path, message, code });

export const toCatalogDto = (c, { lookups, departments } = {}) => ({
  id: String(c._id),
  code: c.code,
  name: c.name,
  shortName: c.shortName ?? null,
  category: c.category ?? null,
  type: c.type,
  description: c.description ?? null,
  specimenType: c.specimenType ?? null,
  specimenTypeLabel: c.specimenType
    ? (lookups?.specimen_type?.get(c.specimenType) ?? c.specimenType)
    : null,
  preparation: c.preparation ?? null,
  fasting: { required: Boolean(c.fastingRequired), hours: c.fastingHours ?? null },
  turnaroundMinutes: c.turnaroundMinutes ?? null,
  modality: c.modality ?? null,
  modalityLabel: c.modality ? (lookups?.modality?.get(c.modality) ?? c.modality) : null,
  defaultBodyPart: c.defaultBodyPart ?? null,
  performingDepartment: c.performingDepartmentId
    ? {
        id: String(c.performingDepartmentId),
        name: departments?.get(String(c.performingDepartmentId))?.name ?? null,
      }
    : null,
  facilityIds: (c.facilityIds ?? []).map(String),
  parameters: (c.parameters ?? []).map((p) => ({
    key: p.key,
    label: p.label,
    valueType: p.valueType,
    unit: p.unit ?? null,
    decimals: p.decimals ?? null,
    required: p.required !== false,
    options: p.options ?? null,
    abnormalValues: p.abnormalValues ?? null,
    ranges: (p.ranges ?? []).map((r) => ({
      sex: r.sex ?? 'any',
      ageMinYears: r.ageMinYears ?? null,
      ageMaxYears: r.ageMaxYears ?? null,
      low: r.low ?? null,
      high: r.high ?? null,
      criticalLow: r.criticalLow ?? null,
      criticalHigh: r.criticalHigh ?? null,
      text: r.text ?? null,
    })),
  })),
  metadata: c.metadata ?? null,
  status: c.status,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

/**
 * The investigation catalog (ADR-0032). It is ORGANIZATION-level master data: anyone who holds `diagnostic.catalog.read`
 * anywhere in the organization may read it (a facility-scoped doctor needs it to order), but only an organization-level
 * `diagnostic.catalog.manage` holder may change it — a change affects every facility. Availability per facility is a
 * filter on the entry (`facilityIds`, empty = everywhere), not a copy of it.
 */
export function createCatalogService({ audit, guards, lookups }) {
  const toObjectOrNull = (v) => (v === undefined ? undefined : v);

  /** The organization a caller acts in: the one their grants name (platform operators must pass one). */
  function organizationOf(access, permission, requested) {
    const { all, scopes } = access.scopesFor(permission);
    if (all) {
      if (!requested)
        throw validationError([invalid('organizationId', 'Choose an organization', 'required')]);
      return String(requested);
    }
    const orgs = [...new Set(scopes.map((s) => String(s.organizationId)))];
    if (!orgs.length) throw forbidden();
    if (requested && !orgs.includes(String(requested))) throw notFound('Organization not found');
    return orgs[0];
  }

  async function validatePlacement(organizationId, body) {
    const issues = [];
    if (body.performingDepartmentId) {
      const dept = await Department.findOne(
        { _id: body.performingDepartmentId, organizationId, deletedAt: null },
        { _id: 1 },
      ).lean();
      if (!dept)
        issues.push(invalid('performingDepartmentId', 'Department not found', 'not_found'));
    }
    if (body.facilityIds?.length) {
      const found = await Facility.countDocuments({
        _id: inList(body.facilityIds),
        organizationId,
        deletedAt: null,
      });
      if (found !== new Set(body.facilityIds.map(String)).size)
        issues.push(invalid('facilityIds', 'A facility was not found', 'not_found'));
    }
    return issues;
  }

  async function validateVocabulary(organizationId, type, body, existing) {
    const issues = [];
    const specimenType = body.specimenType ?? existing?.specimenType;
    const modality = body.modality ?? existing?.modality;
    if (type === 'laboratory') {
      if (!specimenType)
        issues.push(
          invalid('specimenType', 'A laboratory investigation needs a specimen type', 'required'),
        );
      else if (
        body.specimenType &&
        !(await lookups.active(organizationId, 'specimen_type', body.specimenType))
      )
        issues.push(invalid('specimenType', 'Unknown specimen type', 'unknown_lookup'));
      if (body.modality)
        issues.push(invalid('modality', 'Only imaging has a modality', 'not_applicable'));
    } else {
      if (!modality)
        issues.push(invalid('modality', 'An imaging investigation needs a modality', 'required'));
      else if (body.modality && !(await lookups.active(organizationId, 'modality', body.modality)))
        issues.push(invalid('modality', 'Unknown modality', 'unknown_lookup'));
      if (body.specimenType)
        issues.push(invalid('specimenType', 'Imaging does not use a specimen', 'not_applicable'));
      if (body.parameters?.length)
        issues.push(
          invalid('parameters', 'Imaging is reported as findings and impression', 'not_applicable'),
        );
    }
    return issues;
  }

  async function departmentsOf(items) {
    const ids = [
      ...new Set(
        items
          .map((c) => c.performingDepartmentId)
          .filter(Boolean)
          .map(String),
      ),
    ];
    if (!ids.length) return new Map();
    const deps = await Department.find({ _id: inList(ids) }, { name: 1 }).lean();
    return new Map(deps.map((d) => [String(d._id), d]));
  }

  async function list(access, q) {
    if (!access.hasPermission('diagnostic.catalog.read')) throw forbidden();
    const parts = [
      scopeFilter(access, 'diagnostic.catalog.read', {
        facilityField: null,
        departmentField: null,
      }),
    ];
    if (q.organizationId) parts.push({ organizationId: q.organizationId });
    if (q.type) parts.push({ type: q.type });
    if (q.category) parts.push({ category: q.category });
    // Callers who cannot manage the catalog only ever see active entries (retired entries stay readable through old orders).
    const canManage = access.hasPermission('diagnostic.catalog.manage');
    if (q.status && canManage) parts.push({ status: q.status });
    else if (!canManage) parts.push({ status: 'active' });
    if (q.facilityId)
      parts.push({
        $or: [{ facilityIds: size(0) }, { facilityIds: q.facilityId }],
      });
    if (q.departmentId) parts.push({ performingDepartmentId: q.departmentId });
    parts.push(searchFilter(q.q));
    const { items, total } = await paginate(DiagnosticCatalogItem, {
      filter: allOf(...parts),
      sort: q.sort,
      page: q.page,
      limit: q.limit,
    });
    const orgId = items[0]?.organizationId;
    const [labels, deps] = await Promise.all([
      orgId ? lookups.labelMaps(orgId) : null,
      departmentsOf(items),
    ]);
    return {
      items: items.map((c) => toCatalogDto(c, { lookups: labels, departments: deps })),
      total,
    };
  }

  async function load(access, id, permission = 'diagnostic.catalog.read') {
    const c = await DiagnosticCatalogItem.findOne({ _id: id });
    if (!c || !holdsInOrganization(access, permission, c.organizationId))
      throw notFound('Investigation not found');
    return c;
  }

  async function get(access, id) {
    const c = await load(access, id);
    if (c.status !== 'active' && !access.hasPermission('diagnostic.catalog.manage'))
      throw notFound('Investigation not found');
    const [labels, deps] = await Promise.all([
      lookups.labelMaps(c.organizationId),
      departmentsOf([c]),
    ]);
    return toCatalogDto(c, { lookups: labels, departments: deps });
  }

  async function create(access, body) {
    const organizationId = organizationOf(access, 'diagnostic.catalog.manage', body.organizationId);
    await guards.requireAt(access, 'diagnostic.catalog.manage', { organizationId });
    const issues = [
      ...(await validatePlacement(organizationId, body)),
      ...(await validateVocabulary(organizationId, body.type, body)),
    ];
    if (issues.length) throw validationError(issues);
    const { organizationId: _o, ...fields } = body;
    const doc = new DiagnosticCatalogItem({
      ...fields,
      organizationId,
      performingDepartmentId: toObjectOrNull(fields.performingDepartmentId) ?? undefined,
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    await saveUnique(doc, { field: 'code', message: 'That investigation code is already used' });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_CATALOG_CREATED,
      organizationId,
      target: { type: 'DiagnosticCatalogItem', id: doc._id },
      metadata: { code: doc.code, type: doc.type, parameterCount: doc.parameters.length },
    });
    return get(access, doc._id);
  }

  async function update(access, id, patch) {
    const c = await load(access, id, 'diagnostic.catalog.manage');
    await guards.requireAt(access, 'diagnostic.catalog.manage', {
      organizationId: c.organizationId,
    });
    const issues = [
      ...(await validatePlacement(c.organizationId, patch)),
      ...(await validateVocabulary(c.organizationId, c.type, patch, c)),
    ];
    const fasting = patch.fastingRequired ?? c.fastingRequired;
    if (!fasting && (patch.fastingHours ?? c.fastingHours))
      issues.push(invalid('fastingHours', 'Fasting hours need "fasting required"'));
    if (issues.length) throw validationError(issues);
    const changed = [];
    for (const key of UPDATABLE) {
      if (patch[key] === undefined) continue;
      if (key === 'performingDepartmentId' && patch[key] === null)
        c.performingDepartmentId = undefined;
      else c.set(key, patch[key]);
      changed.push(key);
    }
    if (!fasting) c.fastingHours = undefined;
    c.updatedBy = access.userId;
    await c.save();
    if (changed.length)
      await audit.record({
        event: AUDIT_EVENTS.DIAGNOSTIC_CATALOG_UPDATED,
        organizationId: c.organizationId,
        target: { type: 'DiagnosticCatalogItem', id: c._id },
        metadata: { code: c.code, changedFields: changed },
      });
    return get(access, c._id);
  }

  async function setStatus(access, id, to, reason) {
    const c = await load(access, id, 'diagnostic.catalog.manage');
    await guards.requireAt(access, 'diagnostic.catalog.manage', {
      organizationId: c.organizationId,
    });
    let moved;
    try {
      moved = transitionStatus(c, to, { actorId: access.userId, reason });
    } catch (err) {
      throw err.code === 'CONFLICT' ? conflict(err.message, { details: err.details }) : err;
    }
    await c.save();
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_CATALOG_STATUS_CHANGED,
      organizationId: c.organizationId,
      target: { type: 'DiagnosticCatalogItem', id: c._id },
      reason,
      metadata: { code: c.code, ...moved },
    });
    return get(access, c._id);
  }

  /** Active entries for an order, in the requested order, available at `facilityId`. */
  async function resolveForOrder(organizationId, facilityId, type, ids) {
    const rows = await DiagnosticCatalogItem.find({
      _id: inList(ids),
      organizationId,
      type,
      status: 'active',
    }).lean();
    const byId = new Map(rows.map((r) => [String(r._id), r]));
    const issues = [];
    const out = [];
    ids.forEach((id, index) => {
      const r = byId.get(String(id));
      if (!r)
        return issues.push(
          invalid(
            `items.${index}.investigationId`,
            'Investigation not found or not active',
            'not_found',
          ),
        );
      if (r.facilityIds?.length && !r.facilityIds.map(String).includes(String(facilityId)))
        return issues.push(
          invalid(`items.${index}.investigationId`, 'Not offered at this facility', 'unavailable'),
        );
      out.push(r);
    });
    if (issues.length) throw validationError(issues);
    return out;
  }

  return { list, get, create, update, setStatus, resolveForOrder, organizationOf };
}
