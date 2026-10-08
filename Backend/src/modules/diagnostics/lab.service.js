import {
  ABNORMAL_FLAGS,
  AUDIT_EVENTS,
  CRITICAL_FLAGS,
  evaluateFlag,
  formatReferenceRange,
  pickReferenceRange,
} from '@hospital-erp/shared';
import { between, inList } from '../../core/db/query.js';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { allOf, paginate } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { nextNumber } from '../numbering/counter.model.js';
import { Patient } from '../patients/patient.model.js';
import { toIdentity } from '../patients/patient-identity.js';
import { describeAge } from '../patients/patient.rules.js';
import { orderingTarget, performingTarget, toItemDto, toResultDto } from './diagnostics.dto.js';
import {
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticVersion,
  LabResult,
  Specimen,
} from './diagnostics.models.js';

const invalid = (path, message, code = 'invalid') => ({ path, message, code });
const FALLBACK_PARAMETER = Object.freeze({
  key: 'result',
  label: 'Result',
  valueType: 'text',
  required: true,
});
const NUMERIC = /^-?\d{1,12}(\.\d{1,6})?$/;
const SPECIMEN_ACTIVE = ['collected', 'received', 'processing'];

/**
 * Laboratory (ADR-0033, ADR-0034): specimens, result entry, verification, amendment, the report and the dashboard.
 *
 * Every state change is ONE atomic update with a status precondition inside a transaction, so two people can never both
 * collect a tube or both verify a result; the loser gets a 409 (`invalid_transition` / `stale_revision`). Entering a result,
 * verifying it and amending it are three separate permissions, and after verification nothing is edited in place: an
 * amendment appends an immutable version and keeps every earlier one.
 */
export function createLabService({ audit, guards, core, events, db, lookups, settings }) {
  // ------------------------------------------------------------------------------------------ loading

  const asLab = (o) => {
    if (o.type !== 'laboratory') throw notFound('Order not found');
    return o;
  };

  async function loadSpecimen(access, id, permission, { session } = {}) {
    const sp = await Specimen.findOne({ _id: id }).session(session ?? null);
    if (!sp || !access.can('lab.read', performingTarget(sp))) throw notFound('Specimen not found');
    if (permission && !access.can(permission, performingTarget(sp)))
      await guards.deny(permission, performingTarget(sp));
    return sp;
  }

  const orderLike = (sp) => ({
    orderId: sp.orderId,
    status: sp.status,
    organizationId: sp.organizationId,
    facilityId: sp.facilityId,
    performingDepartmentId: sp.performingDepartmentId,
  });

  // ------------------------------------------------------------------------------------------ collection

  async function collect(access, orderId, body) {
    const o = asLab(await core.loadForPerforming(access, orderId, 'lab.collect'));
    const type = await lookups.active(o.organizationId, 'specimen_type', body.specimenType);
    if (!type)
      throw validationError([
        invalid('specimenType', 'Unknown or retired specimen type', 'unknown_lookup'),
      ]);
    const now = new Date();
    const collectedAt = body.collectedAt ? new Date(body.collectedAt) : now;
    if (collectedAt.getTime() > now.getTime() + 5 * 60_000)
      throw validationError([
        invalid('collectedAt', 'The collection time cannot be in the future', 'future'),
      ]);
    if (collectedAt.getTime() < new Date(o.placedAt).getTime() - 60_000)
      throw validationError([
        invalid(
          'collectedAt',
          'The collection time is before the order was placed',
          'before_order',
        ),
      ]);
    const itemIds = [...new Set(body.itemIds.map(String))];
    const { facility, timezone } = await core.facilityInfo(o);

    const specimen = await db.withTransaction(async (session) => {
      const items = await DiagnosticOrderItem.find({
        _id: inList(itemIds),
        orderId: o._id,
      }).session(session);
      if (items.length !== itemIds.length)
        throw validationError([
          invalid('itemIds', 'An investigation does not belong to this order', 'not_found'),
        ]);
      core.assertItemsIn(
        items,
        ['placed'],
        'A specimen has already been collected for one of these investigations',
      );
      const mismatch = items.find((i) => i.specimenType && i.specimenType !== body.specimenType);
      if (mismatch)
        throw validationError([
          invalid(
            'specimenType',
            `"${mismatch.shortName ?? mismatch.name}" needs a different specimen type`,
            'specimen_mismatch',
          ),
        ]);
      const moved = await DiagnosticOrderItem.updateMany(
        { _id: inList(itemIds), orderId: o._id, status: 'placed' },
        { $set: { status: 'collected', recollectionRequired: false } },
        { session },
      );
      if (moved.modifiedCount !== items.length)
        throw conflict('Someone else has just collected a specimen for these investigations', {
          details: [{ path: 'itemIds', message: 'Already collected', code: 'invalid_transition' }],
        });
      const accessionNumber = await core.nextAccession(session, {
        organizationId: o.organizationId,
        facility,
        type: 'laboratory',
        timezone,
      });
      const [sp] = await Specimen.create(
        [
          {
            organizationId: o.organizationId,
            facilityId: o.facilityId,
            departmentId: o.departmentId,
            performingDepartmentId: o.performingDepartmentId,
            patientId: o.patientId,
            encounterId: o.encounterId,
            orderId: o._id,
            itemIds: items.map((i) => i._id),
            specimenNumber: await nextNumber(o.organizationId, 'specimen.number', 'SP', {
              session,
            }),
            accessionNumber,
            specimenType: type.code,
            specimenTypeLabel: type.label,
            container: body.container,
            collectedAt,
            collectedBy: access.userId,
            collectionLocation: body.location,
            note: body.note,
          },
        ],
        { session },
      );
      await DiagnosticOrderItem.updateMany(
        { _id: inList(itemIds) },
        { $set: { specimenId: sp._id }, $unset: { lastRejection: '' } },
        { session },
      );
      await DiagnosticOrder.updateOne(
        { _id: o._id, acceptedAt: null },
        { $set: { acceptedAt: now, acceptedBy: access.userId } },
        { session },
      );
      await core.recompute(session, o._id);
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'specimen.collected',
        summary: `Specimen collected for laboratory order ${o.number}`,
        ref: { type: 'Specimen', id: String(sp._id) },
      });
      return sp;
    });

    await audit.record({
      event: AUDIT_EVENTS.SPECIMEN_COLLECTED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'Specimen', id: specimen._id },
      metadata: {
        orderNumber: o.number,
        accessionNumber: specimen.accessionNumber,
        specimenType: specimen.specimenType,
        itemCount: itemIds.length,
      },
    });
    events.lab(orderLike(specimen), 'specimen_collected', { specimenId: String(specimen._id) });
    return (await core.decorateSpecimens(access, [specimen]))[0];
  }

  /** received / processing: one guarded transition for the specimen and its items. */
  async function advance(
    access,
    id,
    { from, to, itemFrom, itemTo, stamp, audit: auditEvent, change, timelineType, timelineText },
  ) {
    const sp = await loadSpecimen(access, id, 'lab.manage');
    const order = await DiagnosticOrder.findById(sp.orderId);
    await db.withTransaction(async (session) => {
      const res = await Specimen.findOneAndUpdate(
        { _id: sp._id, status: from },
        { $set: { status: to, ...stamp(access) } },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict(`This specimen is no longer ${from}`, {
          details: [
            { path: 'status', message: `Specimen is not ${from}`, code: 'invalid_transition' },
          ],
        });
      const moved = await DiagnosticOrderItem.updateMany(
        { _id: inList(sp.itemIds), status: itemFrom },
        { $set: { status: itemTo } },
        { session },
      );
      if (moved.modifiedCount !== sp.itemIds.length)
        throw conflict('The investigations of this specimen changed — reload and try again');
      await core.recompute(session, sp.orderId);
      if (timelineType)
        await core.timelineEvent(session, {
          order,
          actorUserId: access.userId,
          type: timelineType,
          summary: timelineText(order),
          ref: { type: 'Specimen', id: String(sp._id) },
        });
    });
    await audit.record({
      event: auditEvent,
      organizationId: sp.organizationId,
      facilityId: sp.facilityId,
      target: { type: 'Specimen', id: sp._id },
      metadata: { orderNumber: order.number, accessionNumber: sp.accessionNumber },
    });
    events.lab(orderLike({ ...sp.toObject(), status: to }), change, { specimenId: String(sp._id) });
    return (await core.decorateSpecimens(access, [await Specimen.findById(sp._id)]))[0];
  }

  const receive = (access, id) =>
    advance(access, id, {
      from: 'collected',
      to: 'received',
      itemFrom: 'collected',
      itemTo: 'received',
      stamp: (a) => ({ receivedAt: new Date(), receivedBy: a.userId }),
      audit: AUDIT_EVENTS.SPECIMEN_RECEIVED,
      change: 'specimen_received',
      timelineType: 'specimen.received',
      timelineText: (o) => `Specimen received in the laboratory (order ${o.number})`,
    });

  const startProcessing = (access, id) =>
    advance(access, id, {
      from: 'received',
      to: 'processing',
      itemFrom: 'received',
      itemTo: 'processing',
      stamp: (a) => ({ processingAt: new Date(), processingBy: a.userId }),
      audit: AUDIT_EVENTS.SPECIMEN_PROCESSING_STARTED,
      change: 'specimen_processing',
    });

  async function rejectSpecimen(access, id, { reasonCode, note }) {
    const sp = await loadSpecimen(access, id, 'lab.manage');
    const reason = await lookups.active(sp.organizationId, 'rejection_reason', reasonCode);
    if (!reason)
      throw validationError([
        invalid('reasonCode', 'Unknown or retired rejection reason', 'unknown_lookup'),
      ]);
    if (reasonCode === 'other' && !note?.trim())
      throw validationError([invalid('note', 'Explain the reason', 'required')]);
    const order = await DiagnosticOrder.findById(sp.orderId);
    await db.withTransaction(async (session) => {
      const res = await Specimen.findOneAndUpdate(
        { _id: sp._id, status: inList(SPECIMEN_ACTIVE) },
        {
          $set: {
            status: 'rejected',
            rejectedAt: new Date(),
            rejectedBy: access.userId,
            rejectionCode: reason.code,
            rejectionLabel: reason.label,
            rejectionNote: note,
          },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('This specimen can no longer be rejected', {
          details: [{ path: 'status', message: 'Specimen is closed', code: 'invalid_transition' }],
        });
      // Items go back to "waiting for collection", flagged; an unverified draft result of the rejected specimen is discarded.
      const moved = await DiagnosticOrderItem.updateMany(
        { _id: inList(sp.itemIds), status: inList(['collected', 'received', 'processing']) },
        {
          $set: {
            status: 'placed',
            recollectionRequired: true,
            lastRejection: { code: reason.code, label: reason.label },
          },
          $unset: { specimenId: '', resultId: '' },
        },
        { session },
      );
      if (moved.modifiedCount !== sp.itemIds.length)
        throw conflict(
          'Results have already been submitted for this specimen — it cannot be rejected',
        );
      await LabResult.deleteMany({ itemId: inList(sp.itemIds), status: 'draft' }, { session });
      await core.recompute(session, sp.orderId);
      await core.timelineEvent(session, {
        order,
        actorUserId: access.userId,
        type: 'specimen.rejected',
        summary: `Specimen rejected — recollection needed (order ${order.number})`,
        ref: { type: 'Specimen', id: String(sp._id) },
      });
    });
    await audit.record({
      event: AUDIT_EVENTS.SPECIMEN_REJECTED,
      organizationId: sp.organizationId,
      facilityId: sp.facilityId,
      target: { type: 'Specimen', id: sp._id },
      metadata: {
        orderNumber: order.number,
        accessionNumber: sp.accessionNumber,
        reasonCode: reason.code,
      },
    });
    events.lab(orderLike({ ...sp.toObject(), status: 'rejected' }), 'specimen_rejected', {
      specimenId: String(sp._id),
    });
    return (await core.decorateSpecimens(access, [await Specimen.findById(sp._id)]))[0];
  }

  async function getSpecimen(access, id) {
    const sp = await loadSpecimen(access, id);
    return (await core.decorateSpecimens(access, [sp]))[0];
  }

  /** Printable label data (no special hardware): identity of the tube, never clinical content. */
  async function label(access, id) {
    const sp = await loadSpecimen(access, id);
    const [patient, items, info] = await Promise.all([
      Patient.findOne({ _id: sp.patientId }, { mrn: 1 }).lean(),
      DiagnosticOrderItem.find({ _id: inList(sp.itemIds) }, { name: 1, shortName: 1 }).lean(),
      core.facilityInfo(sp),
    ]);
    return {
      specimenNumber: sp.specimenNumber,
      accessionNumber: sp.accessionNumber,
      mrn: patient?.mrn ?? null,
      investigations: items.map((i) => i.shortName ?? i.name),
      specimenType: sp.specimenTypeLabel ?? sp.specimenType,
      collectedAt: sp.collectedAt,
      facility: info.facility?.name ?? null,
      barcode: { format: 'code128', value: sp.accessionNumber },
    };
  }

  async function listSpecimens(access, q) {
    const parts = [scopeFilter(access, 'lab.read', { departmentField: 'performingDepartmentId' })];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ performingDepartmentId: q.departmentId });
    if (q.status?.length) parts.push({ status: inList(q.status) });
    if (q.patientId) parts.push({ patientId: q.patientId });
    if (q.from || q.to)
      parts.push({
        collectedAt: between(
          q.from ? new Date(`${q.from}T00:00:00.000Z`) : undefined,
          q.to ? new Date(`${q.to}T23:59:59.999Z`) : undefined,
        ),
      });
    if (q.q) {
      const t = q.q.trim();
      if (/^[L]-[A-Za-z0-9]+-\d{6}-\d{4}$/i.test(t))
        parts.push({ accessionNumber: t.toUpperCase() });
      else if (/^SP-\d{3,}$/i.test(t)) parts.push({ specimenNumber: t.toUpperCase() });
      else parts.push(await core.patientSearch(t));
    }
    const { items, total } = await paginate(Specimen, {
      filter: allOf(...parts),
      sort: q.sort,
      page: q.page,
      limit: q.limit,
    });
    return { items: await core.decorateSpecimens(access, items), total };
  }

  // ------------------------------------------------------------------------------------------ results

  async function patientFactors(patientId) {
    const p = await Patient.findOne(
      { _id: patientId },
      { gender: 1, dateOfBirth: 1, dobPrecision: 1 },
    ).lean();
    return { sex: p?.gender, ageYears: p ? (describeAge(p)?.years ?? undefined) : undefined };
  }

  const parametersOf = (item) => (item.parameters?.length ? item.parameters : [FALLBACK_PARAMETER]);

  /** An empty row set for an investigation (what the entry form shows before anything is typed). */
  function templateRows(item, factors) {
    return parametersOf(item).map((p) => {
      const range = pickReferenceRange(p.ranges, factors);
      return {
        key: p.key,
        label: p.label,
        valueType: p.valueType,
        value: '',
        unit: p.unit ?? null,
        referenceText: formatReferenceRange(range, p.unit),
        flag: 'none',
        note: null,
        required: p.required !== false,
        options: p.options ?? null,
        decimals: p.decimals ?? null,
      };
    });
  }

  /**
   * Build the stored rows from the parameter definitions and the typed values: validate each value against its parameter,
   * pick the reference range for THIS patient, compute the flag. Unknown keys are refused (the structure belongs to the
   * catalog, not to the person typing). `complete: true` additionally requires every required parameter.
   */
  function buildRows(item, factors, input, { complete }) {
    const params = parametersOf(item);
    const byKey = new Map(params.map((p) => [p.key, p]));
    const issues = [];
    for (const r of input)
      if (!byKey.has(r.key))
        issues.push(invalid(`rows.${r.key}`, 'Unknown parameter', 'unknown_parameter'));
    const typed = new Map(input.map((r) => [r.key, r]));
    const rows = params.map((p) => {
      const given = typed.get(p.key);
      const value = (given?.value ?? '').trim();
      if (value) {
        if (p.valueType === 'numeric' && !NUMERIC.test(value))
          issues.push(invalid(`rows.${p.key}`, `${p.label} must be a number`, 'not_numeric'));
        if (p.valueType === 'qualitative' && !(p.options ?? []).includes(value))
          issues.push(
            invalid(
              `rows.${p.key}`,
              `${p.label} must be one of: ${(p.options ?? []).join(', ')}`,
              'not_allowed',
            ),
          );
      } else if (complete && p.required !== false) {
        issues.push(invalid(`rows.${p.key}`, `${p.label} is required`, 'required'));
      }
      const range = pickReferenceRange(p.ranges, factors);
      return {
        key: p.key,
        label: p.label,
        valueType: p.valueType,
        value,
        unit: p.unit,
        referenceText: formatReferenceRange(range, p.unit),
        flag: evaluateFlag(p, value, range),
        note: given?.note?.trim() || undefined,
        required: p.required !== false,
      };
    });
    if (issues.length) throw validationError(issues);
    return rows;
  }

  const rollups = (rows) => ({
    abnormal: rows.some((r) => ABNORMAL_FLAGS.includes(r.flag)),
    critical: rows.some((r) => CRITICAL_FLAGS.includes(r.flag)),
  });

  const contentOf = (r) => ({
    rows: r.rows.map((x) => ({ ...(x.toObject?.() ?? x) })),
    interpretation: r.interpretation ?? null,
    enteredBy: r.enteredBy ? String(r.enteredBy) : null,
    submittedBy: r.submittedBy ? String(r.submittedBy) : null,
    verifiedBy: r.verifiedBy ? String(r.verifiedBy) : null,
  });

  /** Load order + item for a RESULT action: visible via the performing side, then the action permission. */
  async function loadResultTarget(access, orderId, itemId, permission, { session } = {}) {
    const o = asLab(await core.loadForPerforming(access, orderId, permission, { session }));
    const item = await core.loadItem(access, o._id, itemId, { session });
    return { o, item };
  }

  async function getResult(access, orderId, itemId) {
    const o = asLab(await core.loadOrder(access, orderId, { via: 'performing' }));
    const target = performingTarget(o);
    if (
      !['lab.result.write', 'lab.result.verify', 'lab.result.amend'].some((p) =>
        access.can(p, target),
      )
    )
      await guards.deny('lab.result.write', target);
    const item = await core.loadItem(access, o._id, itemId);
    const [result, factors, labels] = await Promise.all([
      LabResult.findOne({ itemId: item._id }).lean(),
      patientFactors(o.patientId),
      lookups.labelMaps(o.organizationId),
    ]);
    const names = result
      ? await core.names([
          result.enteredBy,
          result.submittedBy,
          result.verifiedBy,
          result.amendedBy,
        ])
      : new Map();
    return {
      item: toItemDto(item, { labels }),
      template: templateRows(item, factors),
      result: result ? toResultDto(result, { names }) : null,
    };
  }

  async function saveResult(access, orderId, itemId, body) {
    const { o } = await loadResultTarget(access, orderId, itemId, 'lab.result.write');
    const factors = await patientFactors(o.patientId);
    const saved = await db.withTransaction(async (session) => {
      const item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId }).session(session);
      if (!['received', 'processing'].includes(item.status))
        throw conflict(
          item.status === 'result_pending'
            ? 'This result is awaiting verification and is locked'
            : 'Results can be entered once the specimen has been received',
          {
            details: [
              {
                path: 'status',
                message: `Investigation is ${item.status}`,
                code: 'invalid_transition',
              },
            ],
          },
        );
      const existing = await LabResult.findOne({ itemId: item._id }).session(session);
      const expected = existing?.revision ?? 0;
      if (body.revision !== expected)
        throw conflict('This result was changed by someone else — reload to see the latest', {
          details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
        });
      if (existing && existing.status !== 'draft')
        throw conflict('This result is no longer a draft', {
          details: [
            { path: 'status', message: `Result is ${existing.status}`, code: 'invalid_transition' },
          ],
        });
      const rows = buildRows(item, factors, body.rows, { complete: false });
      if (item.status === 'received') {
        await DiagnosticOrderItem.updateOne(
          { _id: item._id, status: 'received' },
          { $set: { status: 'processing' } },
          { session },
        );
        await Specimen.updateOne(
          { _id: item.specimenId, status: 'received' },
          { $set: { status: 'processing', processingAt: new Date(), processingBy: access.userId } },
          { session },
        );
        await core.recompute(session, o._id);
      }
      let doc = existing;
      if (!doc) {
        [doc] = await LabResult.create(
          [
            {
              organizationId: o.organizationId,
              facilityId: o.facilityId,
              departmentId: o.departmentId,
              performingDepartmentId: o.performingDepartmentId,
              patientId: o.patientId,
              encounterId: o.encounterId,
              orderId: o._id,
              itemId: item._id,
              specimenIds: item.specimenId ? [item.specimenId] : [],
              rows,
              interpretation: body.interpretation,
              revision: 1,
              enteredBy: access.userId,
              enteredAt: new Date(),
            },
          ],
          { session },
        );
        await DiagnosticOrderItem.updateOne(
          { _id: item._id },
          { $set: { resultId: doc._id } },
          { session },
        );
      } else {
        doc.rows = rows;
        doc.interpretation = body.interpretation;
        doc.revision += 1;
        await doc.save({ session });
      }
      return doc;
    });
    await audit.record({
      event: AUDIT_EVENTS.LAB_RESULT_SAVED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'LabResult', id: saved._id },
      metadata: { orderNumber: o.number, itemId: String(itemId), revision: saved.revision },
    });
    const names = await core.names([saved.enteredBy]);
    return toResultDto(saved, { names });
  }

  async function submitResult(access, orderId, itemId, { revision } = {}) {
    const { o } = await loadResultTarget(access, orderId, itemId, 'lab.result.write');
    const factors = await patientFactors(o.patientId);
    const doc = await db.withTransaction(async (session) => {
      const item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId }).session(session);
      const existing = await LabResult.findOne({ itemId: item._id }).session(session);
      if (!existing || existing.status !== 'draft' || item.status !== 'processing')
        throw conflict('There is no draft result to submit', {
          details: [{ path: 'status', message: 'No draft', code: 'invalid_transition' }],
        });
      if (revision !== undefined && revision !== existing.revision)
        throw conflict('This result was changed by someone else — reload to see the latest', {
          details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
        });
      // The stored values are re-validated as a COMPLETE set (every required parameter present).
      const rows = buildRows(
        item,
        factors,
        existing.rows.map((r) => ({ key: r.key, value: r.value, note: r.note })),
        {
          complete: true,
        },
      );
      const res = await LabResult.findOneAndUpdate(
        { _id: existing._id, status: 'draft', revision: existing.revision },
        {
          $set: { rows, status: 'submitted', submittedBy: access.userId, submittedAt: new Date() },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('This result changed while you were submitting it — reload and try again');
      const moved = await DiagnosticOrderItem.updateOne(
        { _id: item._id, status: 'processing' },
        { $set: { status: 'result_pending' } },
        { session },
      );
      if (moved.modifiedCount !== 1)
        throw conflict('The investigation changed — reload and try again');
      await core.recompute(session, o._id);
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.result.entered',
        summary: `Result entered (order ${o.number})`,
        ref: { type: 'LabResult', id: String(res._id) },
      });
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.LAB_RESULT_SUBMITTED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'LabResult', id: doc._id },
      metadata: { orderNumber: o.number, itemId: String(itemId) },
    });
    events.lab({ ...o.toObject(), itemId, status: 'result_pending' }, 'result_submitted');
    return toResultDto(doc, { names: await core.names([doc.enteredBy, doc.submittedBy]) });
  }

  async function returnResult(access, orderId, itemId, { reason }) {
    const { o } = await loadResultTarget(access, orderId, itemId, 'lab.result.verify');
    const doc = await db.withTransaction(async (session) => {
      const item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId }).session(session);
      const res = await LabResult.findOneAndUpdate(
        { itemId: item._id, status: 'submitted' },
        {
          $set: {
            status: 'draft',
            returnedBy: access.userId,
            returnedAt: new Date(),
            returnReason: reason,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('There is no submitted result to send back', {
          details: [{ path: 'status', message: 'Not submitted', code: 'invalid_transition' }],
        });
      const moved = await DiagnosticOrderItem.updateOne(
        { _id: item._id, status: 'result_pending' },
        { $set: { status: 'processing' } },
        { session },
      );
      if (moved.modifiedCount !== 1)
        throw conflict('The investigation changed — reload and try again');
      await core.recompute(session, o._id);
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.LAB_RESULT_RETURNED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'LabResult', id: doc._id },
      reason,
      metadata: { orderNumber: o.number, itemId: String(itemId) },
    });
    events.lab({ ...o.toObject(), itemId, status: 'processing' }, 'result_returned');
    return toResultDto(doc, { names: await core.names([doc.enteredBy]) });
  }

  async function verifyResult(access, orderId, itemId, { revision } = {}) {
    const { o } = await loadResultTarget(access, orderId, itemId, 'lab.result.verify');
    const separate = await settings.resolve(
      o.organizationId,
      'diagnostics.separate_verifier',
      o.facilityId,
    );
    let item;
    const doc = await db.withTransaction(async (session) => {
      item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId }).session(session);
      const existing = await LabResult.findOne({ itemId: item._id }).session(session);
      if (!existing || existing.status !== 'submitted' || item.status !== 'result_pending')
        throw conflict('There is no submitted result to verify', {
          details: [{ path: 'status', message: 'Nothing to verify', code: 'invalid_transition' }],
        });
      if (
        separate &&
        [existing.enteredBy, existing.submittedBy].some(
          (u) => u && String(u) === String(access.userId),
        )
      )
        await core.denySamePerson(access, 'lab.result.verify', performingTarget(o));
      const now = new Date();
      const res = await LabResult.findOneAndUpdate(
        { _id: existing._id, status: 'submitted', revision: revision ?? existing.revision },
        {
          $set: {
            status: 'verified',
            verifiedBy: access.userId,
            verifiedAt: now,
            contentVersion: 1,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict(
          'This result changed or was verified by someone else — reload to see the latest',
          {
            details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
          },
        );
      await DiagnosticVersion.create(
        [
          {
            organizationId: o.organizationId,
            facilityId: o.facilityId,
            departmentId: o.departmentId,
            performingDepartmentId: o.performingDepartmentId,
            patientId: o.patientId,
            subjectType: 'lab_result',
            subjectId: res._id,
            version: 1,
            kind: 'verified',
            content: contentOf(res),
            actorId: access.userId,
            at: now,
          },
        ],
        { session },
      );
      const flags = rollups(res.rows);
      const moved = await DiagnosticOrderItem.updateOne(
        { _id: item._id, status: 'result_pending' },
        {
          $set: {
            status: 'completed',
            completedAt: now,
            verifiedAt: now,
            contentVersion: 1,
            reviewStatus: 'pending',
            ...flags,
          },
        },
        { session },
      );
      if (moved.modifiedCount !== 1)
        throw conflict('The investigation changed — reload and try again');
      for (const spId of res.specimenIds) {
        const open = await DiagnosticOrderItem.countDocuments({
          specimenId: spId,
          status: inList(['collected', 'received', 'processing', 'result_pending']),
        }).session(session);
        if (!open)
          await Specimen.updateOne(
            { _id: spId, status: 'processing' },
            { $set: { status: 'completed', completedAt: now } },
            { session },
          );
      }
      const rolled = await core.recompute(session, o._id);
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.result.verified',
        summary: `Result verified (order ${o.number})`,
        ref: { type: 'LabResult', id: String(res._id) },
      });
      if (rolled.changed && rolled.order.status === 'completed')
        await core.timelineEvent(session, {
          order: o,
          actorUserId: access.userId,
          type: 'diagnostic.report.completed',
          summary: `Laboratory report completed (order ${o.number})`,
        });
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.LAB_RESULT_VERIFIED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'LabResult', id: doc._id },
      metadata: {
        orderNumber: o.number,
        itemId: String(itemId),
        separateVerifier: Boolean(separate),
      },
    });
    await core.notifyOrderer(o, 'Laboratory results are ready');
    events.lab({ ...o.toObject(), itemId, status: 'completed' }, 'result_verified');
    events.resultReady(
      item.toObject ? { ...item.toObject(), status: 'completed' } : item,
      'verified',
    );
    return toResultDto(doc, {
      names: await core.names([doc.enteredBy, doc.submittedBy, doc.verifiedBy]),
    });
  }

  async function amendResult(access, orderId, itemId, body) {
    const { o } = await loadResultTarget(access, orderId, itemId, 'lab.result.amend');
    const factors = await patientFactors(o.patientId);
    let item;
    const doc = await db.withTransaction(async (session) => {
      item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId }).session(session);
      const existing = await LabResult.findOne({ itemId: item._id }).session(session);
      if (!existing || existing.status !== 'verified')
        throw conflict('Only a verified result can be amended', {
          details: [{ path: 'status', message: 'Not verified', code: 'invalid_transition' }],
        });
      if (existing.contentVersion !== body.contentVersion)
        throw conflict('This result was amended by someone else — reload to see the latest', {
          details: [{ path: 'contentVersion', message: 'Stale version', code: 'stale_revision' }],
        });
      const rows = buildRows(item, factors, body.rows, { complete: true });
      const same =
        JSON.stringify(rows.map((r) => [r.key, r.value, r.note ?? null])) ===
          JSON.stringify(existing.rows.map((r) => [r.key, r.value, r.note ?? null])) &&
        (body.interpretation ?? null) === (existing.interpretation ?? null);
      if (same) throw validationError([invalid('rows', 'Nothing was changed', 'no_change')]);
      const now = new Date();
      const version = existing.contentVersion + 1;
      const res = await LabResult.findOneAndUpdate(
        { _id: existing._id, status: 'verified', contentVersion: existing.contentVersion },
        {
          $set: {
            rows,
            interpretation: body.interpretation,
            amendedBy: access.userId,
            amendedAt: now,
            contentVersion: version,
          },
          $inc: { amendmentCount: 1, revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('This result was amended by someone else — reload to see the latest', {
          details: [{ path: 'contentVersion', message: 'Stale version', code: 'stale_revision' }],
        });
      await DiagnosticVersion.create(
        [
          {
            organizationId: o.organizationId,
            facilityId: o.facilityId,
            departmentId: o.departmentId,
            performingDepartmentId: o.performingDepartmentId,
            patientId: o.patientId,
            subjectType: 'lab_result',
            subjectId: res._id,
            version,
            kind: 'amended',
            content: contentOf(res),
            reason: body.reason,
            actorId: access.userId,
            at: now,
          },
        ],
        { session },
      );
      await DiagnosticOrderItem.updateOne(
        { _id: item._id },
        {
          $set: {
            contentVersion: version,
            reviewStatus: 'pending',
            verifiedAt: now,
            ...rollups(rows),
          },
        },
        { session },
      );
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.result.amended',
        summary: `Result amended (order ${o.number})`,
        ref: { type: 'LabResult', id: String(res._id) },
      });
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.report.amended',
        summary: `Laboratory report amended (order ${o.number})`,
      });
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.LAB_RESULT_AMENDED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'LabResult', id: doc._id },
      reason: body.reason,
      metadata: { orderNumber: o.number, itemId: String(itemId), version: doc.contentVersion },
    });
    await core.notifyOrderer(o, 'A laboratory result was amended');
    events.resultReady({ ...item.toObject(), status: 'completed' }, 'amended');
    events.lab({ ...o.toObject(), itemId, status: 'completed' }, 'result_amended');
    return toResultDto(doc, {
      names: await core.names([doc.enteredBy, doc.verifiedBy, doc.amendedBy]),
    });
  }

  /** Every verified version of a result, newest first, with who changed what when and why. Visible to whoever may read results. */
  async function resultHistory(access, orderId, itemId, { visibility }) {
    const o = asLab(await core.loadOrder(access, orderId));
    if (visibility(o) === 'none') await guards.deny('diagnostic.result.read', orderingTarget(o));
    const item = await core.loadItem(access, o._id, itemId);
    const result = await LabResult.findOne(
      { itemId: item._id, status: 'verified' },
      { _id: 1 },
    ).lean();
    if (!result) return { versions: [] };
    const versions = await DiagnosticVersion.find({
      subjectType: 'lab_result',
      subjectId: result._id,
    })
      .sort({ version: -1 })
      .limit(50)
      .lean();
    const names = await core.names(versions.map((v) => v.actorId));
    return {
      versions: versions.map((v) => ({
        version: v.version,
        kind: v.kind,
        at: v.at,
        by: names.get(String(v.actorId)) ?? { id: String(v.actorId) },
        reason: v.reason ?? null,
        rows: v.content.rows.map((r) => ({
          key: r.key,
          label: r.label,
          value: r.value,
          unit: r.unit ?? null,
          referenceText: r.referenceText ?? '',
          flag: r.flag,
        })),
        interpretation: v.content.interpretation ?? null,
      })),
    };
  }

  // ------------------------------------------------------------------------------------------ queues & dashboard

  const itemScope = (access) =>
    scopeFilter(access, 'lab.read', { departmentField: 'performingDepartmentId' });

  /** Items by stage for the Results page: waiting for entry, waiting for verification, or recently completed. */
  async function resultQueue(access, q) {
    const stageStatus = {
      entry: ['received', 'processing'],
      verification: ['result_pending'],
      completed: ['completed'],
    }[q.stage];
    const parts = [itemScope(access), { type: 'laboratory', status: inList(stageStatus) }];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ performingDepartmentId: q.departmentId });
    const sort =
      q.stage === 'completed'
        ? { completedAt: -1, _id: 1 }
        : q.stage === 'verification'
          ? { priorityRank: -1, updatedAt: 1, _id: 1 }
          : { priorityRank: -1, createdAt: 1, _id: 1 };
    const filter = allOf(...parts);
    const [items, total] = await Promise.all([
      DiagnosticOrderItem.find(filter)
        .sort(sort)
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      DiagnosticOrderItem.countDocuments(filter),
    ]);
    const rows = await core.queueRows(access, items);
    const specIds = items.map((i) => i.specimenId).filter(Boolean);
    const specimens = specIds.length
      ? await Specimen.find({ _id: inList(specIds) }, { accessionNumber: 1 }).lean()
      : [];
    const accession = new Map(specimens.map((s) => [String(s._id), s.accessionNumber]));
    return {
      items: rows.map((r, i) => ({
        ...r,
        accessionNumber: items[i].specimenId
          ? (accession.get(String(items[i].specimenId)) ?? null)
          : null,
        abnormal: Boolean(items[i].abnormal),
        critical: Boolean(items[i].critical),
        completedAt: items[i].completedAt ?? null,
      })),
      total,
    };
  }

  async function dashboard(access, facilityId) {
    const place = await core.facilityContext(access, 'lab.read', facilityId);
    const day = core.localDay(place.timezone);
    const base = allOf(itemScope(access), { facilityId });
    const specimens = (extra) => Specimen.countDocuments(allOf(base, extra));
    const items = (extra) =>
      DiagnosticOrderItem.countDocuments(allOf(base, { type: 'laboratory' }, extra));
    const [
      pendingOrders,
      awaitingCollection,
      recollection,
      collected,
      received,
      processing,
      pendingVerification,
      completedToday,
      rejectedToday,
    ] = await Promise.all([
      DiagnosticOrder.countDocuments(allOf(base, { type: 'laboratory', status: 'placed' })),
      items({ status: 'placed' }),
      items({ status: 'placed', recollectionRequired: true }),
      specimens({ status: 'collected' }),
      specimens({ status: 'received' }),
      specimens({ status: 'processing' }),
      LabResult.countDocuments(allOf(base, { status: 'submitted' })),
      items({ status: 'completed', completedAt: between(day.start, day.end) }),
      specimens({ status: 'rejected', rejectedAt: between(day.start, day.end) }),
    ]);
    const [collectQueue, verifyQueue] = await Promise.all([
      DiagnosticOrderItem.find(allOf(base, { type: 'laboratory', status: 'placed' }))
        .sort({ priorityRank: -1, createdAt: 1 })
        .limit(8)
        .lean(),
      DiagnosticOrderItem.find(allOf(base, { type: 'laboratory', status: 'result_pending' }))
        .sort({ priorityRank: -1, updatedAt: 1 })
        .limit(8)
        .lean(),
    ]);
    return {
      date: day.date,
      counts: {
        pendingOrders,
        awaitingCollection,
        recollection,
        collected,
        received,
        processing,
        pendingVerification,
        completedToday,
        rejectedToday,
      },
      queues: {
        collection: await core.queueRows(access, collectQueue),
        verification: await core.queueRows(access, verifyQueue),
      },
    };
  }

  // ------------------------------------------------------------------------------------------ report

  /**
   * The laboratory report of an order, composed from VERIFIED results only (never stored separately, so it can never
   * disagree with the results). Carries an amendment indicator; contains no audit or workflow data.
   */
  async function report(access, orderId) {
    const o = asLab(await core.loadOrder(access, orderId));
    const allowed =
      access.can('lab.report.read', performingTarget(o)) ||
      access.can('diagnostic.result.read', orderingTarget(o));
    if (!allowed) await guards.deny('lab.report.read', performingTarget(o));
    const [items, results, patient, info, names, specimens] = await Promise.all([
      DiagnosticOrderItem.find({ orderId: o._id }).sort({ seq: 1 }).lean(),
      LabResult.find({ orderId: o._id, status: 'verified' }).lean(),
      Patient.findOne({ _id: o.patientId }),
      core.facilityInfo(o),
      core.names([o.orderedBy]),
      Specimen.find({
        orderId: o._id,
        status: inList(['collected', 'received', 'processing', 'completed']),
      }).lean(),
    ]);
    const verifierNames = await core.names(results.flatMap((r) => [r.verifiedBy, r.amendedBy]));
    const byItem = new Map(results.map((r) => [String(r.itemId), r]));
    const specById = new Map(specimens.map((s) => [String(s._id), s]));
    const sections = items
      .filter((i) => i.status !== 'cancelled' && i.status !== 'rejected')
      .map((i) => {
        const r = byItem.get(String(i._id));
        const sp = i.specimenId ? specById.get(String(i.specimenId)) : null;
        return {
          investigation: { code: i.code, name: i.name, category: i.category ?? null },
          status: r ? 'verified' : i.status,
          specimen: sp
            ? {
                type: sp.specimenTypeLabel ?? sp.specimenType,
                collectedAt: sp.collectedAt,
                accessionNumber: sp.accessionNumber,
              }
            : null,
          rows: r
            ? r.rows.map((x) => ({
                label: x.label,
                value: x.value,
                unit: x.unit ?? null,
                referenceText: x.referenceText ?? '',
                flag: x.flag,
                abnormal: ABNORMAL_FLAGS.includes(x.flag),
                note: x.note ?? null,
              }))
            : [],
          interpretation: r?.interpretation ?? null,
          verifiedBy: r ? (verifierNames.get(String(r.verifiedBy)) ?? null) : null,
          verifiedAt: r?.verifiedAt ?? null,
          amended: Boolean(r && r.amendmentCount > 0),
          amendedAt: r?.amendedAt ?? null,
        };
      });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_REPORT_VIEWED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticOrder', id: o._id },
      metadata: { orderNumber: o.number, type: 'laboratory' },
    });
    return {
      order: {
        id: String(o._id),
        number: o.number,
        placedAt: o.placedAt,
        priority: o.priority,
        status: o.status,
      },
      facility: {
        name: info.facility?.name ?? null,
        phone: info.facility?.contact?.phone ?? null,
        email: info.facility?.contact?.email ?? null,
        address: info.facility?.address ?? null,
      },
      organization: { name: info.organization?.name ?? null },
      patient: patient ? toIdentity(patient, access) : null,
      orderedBy: names.get(String(o.orderedBy)) ?? null,
      complete: sections.length > 0 && sections.every((s) => s.status === 'verified'),
      amended: sections.some((s) => s.amended),
      sections,
      generatedAt: new Date(),
    };
  }

  return {
    collect,
    receive,
    startProcessing,
    rejectSpecimen,
    getSpecimen,
    label,
    listSpecimens,
    getResult,
    saveResult,
    submitResult,
    returnResult,
    verifyResult,
    amendResult,
    resultHistory,
    resultQueue,
    dashboard,
    report,
  };
}
