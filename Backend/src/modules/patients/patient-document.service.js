import { createHash } from 'node:crypto';
import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { PatientDocument } from './patient-document.model.js';

const MAX_ACTIVE_DOCUMENTS = 500;
const PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

export const toDocumentDto = (d) => ({
  id: String(d._id),
  patientId: String(d.patientId),
  filename: d.filename,
  title: d.title ?? null,
  mimeType: d.mimeType,
  size: d.size,
  classification: d.classification,
  status: d.status,
  uploadedBy: String(d.uploadedBy),
  createdAt: d.createdAt,
});

/**
 * Patient documents (ADR-0022). Bytes go through the Phase 0 storage framework (type allow-list, magic-byte sniffing,
 * extension consistency, size bound, safe names, server-generated tenant-prefixed keys, scan hook); this service adds
 * ownership and authorization:
 *
 *   authenticated → RBAC (`file.*` + `patient.read`) → organization/facility scope of THE PATIENT → patient ↔ document
 *   ownership → short-lived signed URL
 *
 * The object key and bucket details are never returned. A document id is only ever resolved together with the patient
 * id it must belong to, so a manipulated `documentId` can never reach another patient's file.
 */
export function createPatientDocumentService({ patients, timeline, storage }) {
  async function target(access, patientId, permission, { forWrite = false } = {}) {
    const patient = await patients.loadVisible(access, patientId);
    // Documents need the file permission AND at least read access to the patient (checked above).
    await patients.assertCan(access, patient, permission, {
      reason: 'file_permission_outside_scope',
    });
    if (forWrite) patients.assertEditable(patient);
    return patient;
  }

  async function list(access, patientId) {
    const patient = await target(access, patientId, 'file.read');
    const docs = await PatientDocument.find({ patientId: patient._id, status: 'active' })
      .sort({ createdAt: -1 })
      .limit(MAX_ACTIVE_DOCUMENTS)
      .lean();
    return docs.map(toDocumentDto);
  }

  async function upload(
    access,
    patientId,
    { buffer, filename, contentType, classification, title },
  ) {
    const patient = await target(access, patientId, 'file.upload', { forWrite: true });
    if (classification === 'profile_photo') {
      const mime = String(contentType ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!PHOTO_MIME.has(mime))
        throw validationError([
          {
            path: 'file',
            message: 'A profile photo must be a JPEG, PNG or WebP image',
            code: 'invalid_file',
          },
        ]);
      if (buffer.length > PHOTO_MAX_BYTES)
        throw validationError([
          { path: 'file', message: 'A profile photo can be at most 2 MB', code: 'invalid_file' },
        ]);
    }
    if (
      (await PatientDocument.countDocuments({ patientId: patient._id, status: 'active' })) >=
      MAX_ACTIVE_DOCUMENTS
    ) {
      throw conflict('This patient has reached the document limit', {
        details: [{ path: 'file', message: 'Limit reached', code: 'limit' }],
      });
    }
    // Throws 415 / 413 / 422 for type, size, extension, magic-byte or scanner failures — nothing is stored then.
    const stored = await storage.upload({
      organizationId: patient.organizationId,
      kind: 'patient-document',
      refs: { patientId: patient._id },
      file: { buffer, filename, contentType },
    });
    let doc;
    try {
      doc = await PatientDocument.create({
        organizationId: patient.organizationId,
        patientId: patient._id,
        originalPatientId: patient._id,
        facilityId: patients.facilityOf(patient),
        objectKey: stored.key,
        filename: stored.originalFilename,
        title: title?.trim() || undefined,
        mimeType: stored.contentType,
        size: stored.size,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        classification,
        uploadedBy: access.userId,
      });
    } catch (err) {
      // No orphan objects: if the metadata could not be saved, remove what was just stored.
      await storage
        .remove({ organizationId: patient.organizationId, key: stored.key })
        .catch(() => {});
      throw err;
    }
    if (classification === 'profile_photo') {
      if (patient.photoDocumentId) {
        await PatientDocument.updateOne(
          { _id: patient.photoDocumentId },
          {
            $set: {
              status: 'deleted',
              deletedAt: new Date(),
              deletedBy: access.userId,
              deleteReason: 'replaced',
            },
          },
        );
      }
      patient.photoDocumentId = doc._id;
      await patient.save();
    }
    await patients.touch(patient._id);
    await patients.auditPatient(AUDIT_EVENTS.PATIENT_DOCUMENT_UPLOADED, patient, {
      metadata: {
        documentId: String(doc._id),
        classification,
        size: doc.size,
        mimeType: doc.mimeType,
      },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.document_uploaded',
      summary:
        classification === 'profile_photo'
          ? 'Profile photo updated'
          : `Document uploaded (${classification.replace('_', ' ')})`,
      facilityId: patients.facilityOf(patient),
      actorUserId: access.userId,
      ref: { type: 'PatientDocument', id: String(doc._id) },
    });
    return toDocumentDto(doc);
  }

  /** Always resolve the document THROUGH the patient it must belong to. */
  async function loadOwned(patient, documentId) {
    const doc = await PatientDocument.findOne({ _id: documentId, patientId: patient._id });
    if (!doc || doc.status !== 'active') throw notFound('Document not found');
    return doc;
  }

  async function accessUrl(access, patientId, documentId) {
    const patient = await target(access, patientId, 'file.read');
    const doc = await loadOwned(patient, documentId);
    const signed = await storage.createDownloadUrl({
      organizationId: patient.organizationId,
      key: doc.objectKey,
      filename: doc.filename,
    });
    await patients.auditPatient(AUDIT_EVENTS.PATIENT_DOCUMENT_ACCESSED, patient, {
      metadata: { documentId: String(doc._id), classification: doc.classification, via: 'staff' },
    });
    return {
      url: signed.url,
      method: signed.method,
      expiresAt: signed.expiresAt,
      filename: doc.filename,
      mimeType: doc.mimeType,
    };
  }

  async function remove(access, patientId, documentId, reason) {
    const patient = await target(access, patientId, 'file.delete', { forWrite: true });
    const doc = await loadOwned(patient, documentId);
    doc.status = 'deleted';
    doc.deletedAt = new Date();
    doc.deletedBy = access.userId;
    doc.deleteReason = reason?.trim();
    await doc.save();
    if (patient.photoDocumentId && String(patient.photoDocumentId) === String(doc._id)) {
      patient.photoDocumentId = undefined;
      await patient.save();
    }
    await patients.touch(patient._id);
    await patients.auditPatient(AUDIT_EVENTS.PATIENT_DOCUMENT_DELETED, patient, {
      metadata: { documentId: String(doc._id), classification: doc.classification },
      reason,
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.document_removed',
      summary: 'Document removed',
      facilityId: patients.facilityOf(patient),
      actorUserId: access.userId,
      ref: { type: 'PatientDocument', id: String(doc._id) },
    });
  }

  /** Profile photo: signed URL for the patient's current photo, or 404 when none. Same authorization as any document. */
  async function photoUrl(access, patientId) {
    const patient = await target(access, patientId, 'file.read');
    if (!patient.photoDocumentId) throw notFound('No profile photo');
    return accessUrl(access, patientId, patient.photoDocumentId);
  }

  // ---- self-service (the patient's OWN documents; the patient record comes from the authenticated login)

  async function selfList(patient) {
    const docs = await PatientDocument.find({ patientId: patient._id, status: 'active' })
      .sort({ createdAt: -1 })
      .limit(MAX_ACTIVE_DOCUMENTS)
      .lean();
    return docs.map(toDocumentDto);
  }

  async function selfUrl(patient, documentId) {
    const doc = await loadOwned(patient, documentId);
    const signed = await storage.createDownloadUrl({
      organizationId: patient.organizationId,
      key: doc.objectKey,
      filename: doc.filename,
    });
    await patients.auditPatient(AUDIT_EVENTS.PATIENT_DOCUMENT_ACCESSED, patient, {
      metadata: { documentId: String(doc._id), classification: doc.classification, via: 'self' },
    });
    return {
      url: signed.url,
      method: signed.method,
      expiresAt: signed.expiresAt,
      filename: doc.filename,
      mimeType: doc.mimeType,
    };
  }

  /** Merge participant: re-point every document of the duplicate to the survivor. */
  async function repoint(session, fromId, toId) {
    const res = await PatientDocument.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { documents: res.modifiedCount };
  }

  return { list, upload, accessUrl, remove, photoUrl, selfList, selfUrl, repoint };
}
