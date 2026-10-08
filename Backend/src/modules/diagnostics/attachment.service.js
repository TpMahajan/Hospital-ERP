import { createHash } from 'node:crypto';
import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { sanitizeFilename } from '../../core/storage/file-validation.js';
import { orderingTarget, performingTarget, toAttachmentDto } from './diagnostics.dto.js';
import {
  DiagnosticAttachment,
  DiagnosticOrder,
  DiagnosticOrderItem,
} from './diagnostics.models.js';

const MAX_ACTIVE = 50;

/**
 * Diagnostic attachments (ADR-0036): metadata in MongoDB, bytes in S3 behind the storage abstraction — private objects,
 * short-lived signed URLs, server-generated tenant-prefixed keys, an audited access event. The object key carries only
 * opaque ids and a GENERIC file name (`attachment.pdf`): the original file name — which may contain a patient's name —
 * lives only in the database record.
 *
 *   upload   the people who produce the content (lab result entry / radiology reporting) at the PERFORMING department
 *   read     those people, or a clinician holding `diagnostic.result.read` at the ORDERING department
 *   release  `patientVisible` may only be set by a verifier (lab.result.verify / radiology.report.verify)
 */
export function createAttachmentService({ audit, guards, core, storage }) {
  const writePermission = (o) =>
    o.type === 'laboratory' ? 'lab.result.write' : 'radiology.report.write';
  const verifyPermission = (o) =>
    o.type === 'laboratory' ? 'lab.result.verify' : 'radiology.report.verify';

  /**
   * Who may read an order's attachments: the people who produce the content (at the PERFORMING department) at any time;
   * an ordering clinician only once something on the order is COMPLETED — instrument printouts and working documents of
   * unfinished work are not theirs to see.
   */
  async function canRead(access, o) {
    const perf = performingTarget(o);
    if (access.can(writePermission(o), perf) || access.can(verifyPermission(o), perf)) return true;
    if (!access.can('diagnostic.result.read', orderingTarget(o))) return false;
    return Boolean(await DiagnosticOrderItem.exists({ orderId: o._id, status: 'completed' }));
  }

  async function loadReadable(access, orderId) {
    const o = await core.loadOrder(access, orderId);
    if (!(await canRead(access, o))) throw notFound('Order not found');
    return o;
  }

  async function list(access, orderId) {
    const o = await loadReadable(access, orderId);
    const docs = await DiagnosticAttachment.find({ orderId: o._id, status: 'active' })
      .sort({ createdAt: -1 })
      .limit(MAX_ACTIVE)
      .lean();
    return docs.map(toAttachmentDto);
  }

  async function upload(
    access,
    orderId,
    { buffer, filename, contentType, itemId, title, patientVisible },
  ) {
    const o = await core.loadForPerforming(
      access,
      orderId,
      writePermission(await orderType(orderId)),
    );
    if (['cancelled', 'rejected'].includes(o.status))
      throw conflict('This order is closed — nothing can be attached', {
        details: [{ path: 'status', message: `Order is ${o.status}`, code: 'invalid_transition' }],
      });
    if (patientVisible && !access.can(verifyPermission(o), performingTarget(o)))
      await guards.deny(verifyPermission(o), performingTarget(o), {
        reason: 'release_needs_verifier',
      });
    if (itemId) {
      const item = await DiagnosticOrderItem.findOne(
        { _id: itemId, orderId: o._id },
        { _id: 1 },
      ).lean();
      if (!item)
        throw validationError([
          { path: 'itemId', message: 'Investigation not found', code: 'not_found' },
        ]);
    }
    if (
      (await DiagnosticAttachment.countDocuments({ orderId: o._id, status: 'active' })) >=
      MAX_ACTIVE
    )
      throw conflict('This order has reached the attachment limit', {
        details: [{ path: 'file', message: 'Limit reached', code: 'limit' }],
      });
    const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(filename)?.[1] ?? 'bin').toLowerCase();
    // Throws 415 / 413 / 422 for type, size, extension, magic-byte or scanner failures — nothing is stored then.
    const stored = await storage.upload({
      organizationId: o.organizationId,
      kind: 'diagnostic-attachment',
      refs: { patientId: o.patientId, orderId: o._id },
      file: { buffer, filename: `attachment.${ext}`, contentType },
    });
    let doc;
    try {
      doc = await DiagnosticAttachment.create({
        organizationId: o.organizationId,
        facilityId: o.facilityId,
        departmentId: o.departmentId,
        performingDepartmentId: o.performingDepartmentId,
        patientId: o.patientId,
        orderId: o._id,
        itemId,
        objectKey: stored.key,
        filename: sanitizeFilename(filename),
        title: title?.trim() || undefined,
        mimeType: stored.contentType,
        size: stored.size,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        patientVisible: Boolean(patientVisible),
        uploadedBy: access.userId,
      });
    } catch (err) {
      await storage.remove({ organizationId: o.organizationId, key: stored.key }).catch(() => {});
      throw err;
    }
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ATTACHMENT_UPLOADED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticAttachment', id: doc._id },
      metadata: {
        orderNumber: o.number,
        size: doc.size,
        mimeType: doc.mimeType,
        patientVisible: doc.patientVisible,
      },
    });
    return toAttachmentDto(doc);
  }

  async function orderType(orderId) {
    const o = await DiagnosticOrder.findById(orderId, { type: 1 }).lean();
    if (!o) throw notFound('Order not found');
    return o;
  }

  async function accessUrl(access, orderId, attachmentId) {
    const o = await loadReadable(access, orderId);
    const doc = await DiagnosticAttachment.findOne({
      _id: attachmentId,
      orderId: o._id,
      status: 'active',
    });
    if (!doc) throw notFound('Document not found');
    const signed = await storage.createDownloadUrl({
      organizationId: o.organizationId,
      key: doc.objectKey,
      filename: doc.filename,
    });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ATTACHMENT_ACCESSED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticAttachment', id: doc._id },
      metadata: { orderNumber: o.number, via: 'staff' },
    });
    return {
      url: signed.url,
      method: signed.method,
      expiresAt: signed.expiresAt,
      filename: doc.filename,
      mimeType: doc.mimeType,
    };
  }

  async function remove(access, orderId, attachmentId, reason) {
    const o = await core.loadOrder(access, orderId);
    const doc = await DiagnosticAttachment.findOne({
      _id: attachmentId,
      orderId: o._id,
      status: 'active',
    });
    if (!doc || !(await canRead(access, o))) throw notFound('Document not found');
    const mine = String(doc.uploadedBy) === String(access.userId);
    if (!mine && !access.can(verifyPermission(o), performingTarget(o)))
      await guards.deny(verifyPermission(o), performingTarget(o), { reason: 'not_uploader' });
    if (
      !access.can(writePermission(o), performingTarget(o)) &&
      !access.can(verifyPermission(o), performingTarget(o))
    )
      await guards.deny(writePermission(o), performingTarget(o));
    doc.status = 'deleted';
    doc.deletedAt = new Date();
    doc.deletedBy = access.userId;
    doc.deleteReason = reason;
    await doc.save();
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ATTACHMENT_DELETED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticAttachment', id: doc._id },
      reason,
      metadata: { orderNumber: o.number },
    });
  }

  return { list, upload, accessUrl, remove };
}
