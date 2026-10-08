import { ABNORMAL_FLAGS, CRITICAL_FLAGS } from '@hospital-erp/shared';

/**
 * Response shapes for diagnostics. Staff shapes and the patient shape are SEPARATE functions on purpose: the patient DTO is
 * built from an allow-list and can never pick up an internal field (technician notes, rejection workflow, accession
 * numbers, audit data) by accident when a staff field is added.
 */

export const PRIORITY_RANK = Object.freeze({ routine: 0, urgent: 1, stat: 2 });

export const orderingTarget = (r) => ({
  organizationId: r.organizationId,
  facilityId: r.facilityId,
  departmentId: r.departmentId,
});

/** Where the work happens; a record without a performing department is covered only by facility-level grants. */
export const performingTarget = (r) => ({
  organizationId: r.organizationId,
  facilityId: r.facilityId,
  ...(r.performingDepartmentId ? { departmentId: r.performingDepartmentId } : {}),
});

const id = (v) => (v ? String(v) : null);

export function toItemDto(i, { specimen, labels } = {}) {
  return {
    id: id(i._id),
    orderId: id(i.orderId),
    seq: i.seq,
    investigationId: id(i.investigationId),
    code: i.code,
    name: i.name,
    shortName: i.shortName ?? null,
    category: i.category ?? null,
    type: i.type,
    status: i.status,
    priority: i.priority,
    specimenType: i.specimenType ?? null,
    specimenTypeLabel: i.specimenType
      ? (labels?.specimen_type?.get(i.specimenType) ?? i.specimenType)
      : null,
    modality: i.modality ?? null,
    modalityLabel: i.modality ? (labels?.modality?.get(i.modality) ?? i.modality) : null,
    fasting: { required: Boolean(i.fastingRequired), hours: i.fastingHours ?? null },
    preparation: i.preparation ?? null,
    turnaroundMinutes: i.turnaroundMinutes ?? null,
    recollectionRequired: Boolean(i.recollectionRequired),
    lastRejection: i.lastRejection?.code
      ? { code: i.lastRejection.code, label: i.lastRejection.label }
      : null,
    specimen: specimen
      ? { id: id(specimen._id), accessionNumber: specimen.accessionNumber, status: specimen.status }
      : null,
    resultId: id(i.resultId),
    studyId: id(i.studyId),
    abnormal: Boolean(i.abnormal),
    critical: Boolean(i.critical),
    reviewStatus: i.reviewStatus ?? 'none',
    contentVersion: i.contentVersion ?? 0,
    verifiedAt: i.verifiedAt ?? null,
    completedAt: i.completedAt ?? null,
  };
}

export function toOrderDto(o, { items = [], patient, names, place, actions = [] } = {}) {
  return {
    id: id(o._id),
    number: o.number,
    type: o.type,
    status: o.status,
    priority: o.priority,
    clinicalIndication: o.clinicalIndication ?? null,
    encounterId: id(o.encounterId),
    patient: patient ?? { id: id(o.patientId) },
    facility: place?.facility
      ? { id: id(o.facilityId), name: place.facility.name }
      : { id: id(o.facilityId) },
    department: place?.department
      ? { id: id(o.departmentId), name: place.department.name }
      : { id: id(o.departmentId) },
    performingDepartmentId: id(o.performingDepartmentId),
    orderedBy: names?.get(String(o.orderedBy)) ?? { id: id(o.orderedBy) },
    placedAt: o.placedAt,
    acceptedAt: o.acceptedAt ?? null,
    completedAt: o.completedAt ?? null,
    cancelledAt: o.cancelledAt ?? null,
    cancelReason: o.cancelReason ?? null,
    rejectedAt: o.rejectedAt ?? null,
    rejectReason: o.rejectReason ?? null,
    progress: {
      total: items.filter((i) => i.status !== 'cancelled').length,
      completed: items.filter((i) => i.status === 'completed').length,
    },
    items,
    actions,
  };
}

export function toSpecimenDto(s, { names, patient, items } = {}) {
  return {
    id: id(s._id),
    orderId: id(s.orderId),
    specimenNumber: s.specimenNumber,
    accessionNumber: s.accessionNumber,
    specimenType: s.specimenType,
    specimenTypeLabel: s.specimenTypeLabel ?? s.specimenType,
    container: s.container ?? null,
    status: s.status,
    patient: patient ?? { id: id(s.patientId) },
    collectedAt: s.collectedAt,
    collectedBy: names?.get(String(s.collectedBy)) ?? { id: id(s.collectedBy) },
    collectionLocation: s.collectionLocation ?? null,
    note: s.note ?? null,
    receivedAt: s.receivedAt ?? null,
    receivedBy: s.receivedBy
      ? (names?.get(String(s.receivedBy)) ?? { id: id(s.receivedBy) })
      : null,
    processingAt: s.processingAt ?? null,
    completedAt: s.completedAt ?? null,
    rejectedAt: s.rejectedAt ?? null,
    rejection: s.rejectionCode
      ? {
          code: s.rejectionCode,
          label: s.rejectionLabel ?? s.rejectionCode,
          note: s.rejectionNote ?? null,
        }
      : null,
    investigations: (items ?? []).map((i) => ({
      id: id(i._id),
      name: i.name,
      shortName: i.shortName ?? null,
      status: i.status,
    })),
  };
}

export function toResultDto(r, { names, includeEntryTrail = true } = {}) {
  const who = (v) => (v ? (names?.get(String(v)) ?? { id: id(v) }) : null);
  return {
    id: id(r._id),
    orderId: id(r.orderId),
    itemId: id(r.itemId),
    status: r.status,
    revision: r.revision,
    contentVersion: r.contentVersion,
    amended: r.amendmentCount > 0,
    amendmentCount: r.amendmentCount,
    rows: r.rows.map((row) => ({
      key: row.key,
      label: row.label,
      valueType: row.valueType,
      value: row.value ?? '',
      unit: row.unit ?? null,
      referenceText: row.referenceText ?? '',
      flag: row.flag,
      abnormal: ABNORMAL_FLAGS.includes(row.flag),
      critical: CRITICAL_FLAGS.includes(row.flag),
      note: row.note ?? null,
      required: row.required !== false,
    })),
    interpretation: r.interpretation ?? null,
    verifiedBy: who(r.verifiedBy),
    verifiedAt: r.verifiedAt ?? null,
    amendedBy: who(r.amendedBy),
    amendedAt: r.amendedAt ?? null,
    ...(includeEntryTrail
      ? {
          enteredBy: who(r.enteredBy),
          enteredAt: r.enteredAt ?? null,
          submittedBy: who(r.submittedBy),
          submittedAt: r.submittedAt ?? null,
          returnReason: r.returnReason ?? null,
          returnedAt: r.returnedAt ?? null,
        }
      : {}),
  };
}

export function toStudyDto(s, { names, patient, item, report, labels } = {}) {
  return {
    id: id(s._id),
    orderId: id(s.orderId),
    itemId: id(s.itemId),
    accessionNumber: s.accessionNumber,
    investigation: item
      ? { name: item.name, shortName: item.shortName ?? null, code: item.code }
      : null,
    patient: patient ?? { id: id(s.patientId) },
    modality: s.modality,
    modalityLabel: s.modalityLabel ?? labels?.modality?.get(s.modality) ?? s.modality,
    bodyPart: s.bodyPart ?? null,
    laterality: s.laterality,
    scheduledStart: s.scheduledStart,
    scheduledEnd: s.scheduledEnd,
    durationMinutes: s.durationMinutes ?? null,
    room: s.room ?? null,
    studyDate: s.studyDate,
    status: s.status,
    technician: s.technicianId
      ? (names?.get(String(s.technicianId)) ?? { id: id(s.technicianId) })
      : null,
    startedAt: s.startedAt ?? null,
    completedAt: s.completedAt ?? null,
    notes: s.notes ?? null,
    cancelledAt: s.cancelledAt ?? null,
    cancelReason: s.cancelReason ?? null,
    reportStatus: report?.status ?? s.reportStatus ?? 'none',
    reportId: id(s.reportId),
    external: {
      studyInstanceUid: s.studyInstanceUid ?? null,
      externalStudyId: s.externalStudyId ?? null,
      pacsRef: s.pacsRef ?? null,
      dicomMetadataRef: s.dicomMetadataRef ?? null,
    },
  };
}

export function toReportDto(r, { names } = {}) {
  const who = (v) => (v ? (names?.get(String(v)) ?? { id: id(v) }) : null);
  return {
    id: id(r._id),
    studyId: id(r.studyId),
    orderId: id(r.orderId),
    itemId: id(r.itemId),
    status: r.status,
    revision: r.revision,
    contentVersion: r.contentVersion,
    amended: r.amendmentCount > 0,
    amendmentCount: r.amendmentCount,
    technique: r.technique ?? '',
    findings: r.findings ?? '',
    impression: r.impression ?? '',
    author: who(r.authorId),
    savedAt: r.savedAt ?? null,
    submittedBy: who(r.submittedBy),
    submittedAt: r.submittedAt ?? null,
    verifiedBy: who(r.verifiedBy),
    verifiedAt: r.verifiedAt ?? null,
    amendedBy: who(r.amendedBy),
    amendedAt: r.amendedAt ?? null,
    returnReason: r.returnReason ?? null,
    returnedAt: r.returnedAt ?? null,
  };
}

export const toAttachmentDto = (a) => ({
  id: id(a._id),
  orderId: id(a.orderId),
  itemId: id(a.itemId),
  filename: a.filename,
  title: a.title ?? null,
  mimeType: a.mimeType,
  size: a.size,
  patientVisible: Boolean(a.patientVisible),
  uploadedBy: id(a.uploadedBy),
  createdAt: a.createdAt,
});
