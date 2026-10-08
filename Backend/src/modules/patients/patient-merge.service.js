import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { uncovered } from '../rbac/delegation.js';
import { PatientMergeRecord } from './patient-merge.model.js';
import { PatientDocument } from './patient-document.model.js';
import { PatientTimelineEvent } from './patient-timeline.model.js';
import { User } from '../users/user.model.js';
import { toPatientListItem } from './patient.dto.js';
import { isoDate, nameKey, normalizePhone, patientElements } from './patient.rules.js';

const MERGEABLE = new Set(['active', 'inactive']);
/** Fields of the duplicate that may be copied into gaps of the survivor — the reviewer chooses. */
export const FILLABLE_FIELDS = Object.freeze([
  'name.middle',
  'name.preferred',
  'bloodGroup',
  'contact.alternatePhone',
  'contact.email',
  'contact.address',
]);

const getPath = (doc, path) => path.split('.').reduce((o, k) => o?.[k], doc);
const isEmpty = (v) =>
  v === undefined ||
  v === null ||
  v === '' ||
  (typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.keys(v.toObject?.() ?? v).length === 0);

/**
 * Patient merge (ADR-0024). A merge never deletes: the duplicate becomes `merged`, pointing at the survivor, with a
 * permanent merge record; the survivor absorbs what the reviewer chose plus every reference.
 *
 *  - Authority: `patient.merge` covering EVERY association of BOTH patients (whole footprint), same organization.
 *  - Review first: `preview` shows both records, conflicts, fields that could be filled, and what will move.
 *  - Confirm: the caller must type the duplicate's MRN — a wrong id cannot be merged by accident.
 *  - One transaction: identifiers, contacts, associations, portal login, and — through registered MERGE PARTICIPANTS —
 *    documents, timeline and every later module's patient references are re-pointed together or not at all.
 *  - Only `active`/`inactive` patients merge; deceased/archived records must be restored deliberately first.
 *
 * Later modules (appointments, encounters, lab, billing …) call `registerParticipant` once and are included in every
 * subsequent merge; nothing else in the merge code changes.
 */
export function createPatientMergeService({ guards, patients, timeline, db }) {
  const participants = [];

  /** `repoint(session, fromPatientId, toPatientId) → { <label>: count }` — runs inside the merge transaction. */
  function registerParticipant(name, repoint) {
    if (participants.some((p) => p.name === name))
      throw new Error(`Merge participant "${name}" already registered`);
    const entry = { name, repoint };
    participants.push(entry);
    return () => participants.splice(participants.indexOf(entry), 1); // unregister (used by tests)
  }

  registerParticipant('timeline', async (session, fromId, toId) => {
    // Driver-level on purpose: the timeline model forbids mutation; re-pointing is the one sanctioned exception.
    const res = await PatientTimelineEvent.collection.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId, viaMergedPatientId: fromId } },
      { session },
    );
    return { timelineEvents: res.modifiedCount };
  });

  async function loadPair(access, survivorId, duplicateId, { session } = {}) {
    if (String(survivorId) === String(duplicateId))
      throw validationError([
        {
          path: 'duplicatePatientId',
          message: 'A patient cannot be merged into themself',
          code: 'self_merge',
        },
      ]);
    const survivor = await patients.load(survivorId, { session });
    patients.assertVisible(access, survivor);
    // The duplicate must be visible too — and in the SAME organization.
    const duplicate = await patients.load(duplicateId, { session }).catch((e) => {
      if (e.status === 404) throw notFound('Duplicate patient not found');
      throw e;
    });
    patients.assertVisible(access, duplicate);
    if (String(survivor.organizationId) !== String(duplicate.organizationId))
      throw validationError([
        {
          path: 'duplicatePatientId',
          message: 'Patients of different organizations cannot be merged',
          code: 'different_organization',
        },
      ]);
    for (const p of [survivor, duplicate]) {
      const missing = uncovered(access, 'patient.merge', patientElements(p));
      if (missing.length)
        await guards.deny(
          'patient.merge',
          { organizationId: p.organizationId, facilityId: patients.facilityOf(p) },
          { reason: 'merge_outside_scope', patientId: String(p._id) },
        );
    }
    for (const [label, p] of [
      ['survivor', survivor],
      ['duplicate', duplicate],
    ]) {
      if (!MERGEABLE.has(p.status))
        throw conflict(
          `The ${label} record is ${p.status}; only active or inactive records can be merged`,
          {
            details: [
              {
                path: label === 'survivor' ? 'id' : 'duplicatePatientId',
                message: `Patient is ${p.status}`,
                code: 'not_mergeable',
              },
            ],
          },
        );
    }
    if (survivor.userId && duplicate.userId)
      throw conflict('Both records have a patient login; resolve one of them first', {
        details: [
          {
            path: 'duplicatePatientId',
            message: 'Both patients have a login',
            code: 'both_have_accounts',
          },
        ],
      });
    return { survivor, duplicate };
  }

  const contactSig = (c) => `${nameKey(c.name)}|${normalizePhone(c.phone)?.key ?? ''}`;

  function plan(survivor, duplicate) {
    const survivorKeys = new Set(
      survivor.identifiers.filter((i) => i.status === 'active').map((i) => i.key),
    );
    const identifiers = duplicate.identifiers.filter(
      (i) => i.status === 'active' && !survivorKeys.has(i.key),
    );
    const sig = new Set(survivor.contacts.map(contactSig));
    const contacts = duplicate.contacts.filter((c) => !sig.has(contactSig(c)));
    const facilities = duplicate.associations.filter(
      (a) =>
        !survivor.associations.some(
          (s) =>
            String(s.facilityId) === String(a.facilityId) &&
            String(s.departmentId ?? '') === String(a.departmentId ?? ''),
        ),
    );
    const conflicts = [];
    const fieldRows = [
      ['name.first', 'First name'],
      ['name.last', 'Last name'],
      ['gender', 'Gender'],
      ['dateOfBirth', 'Date of birth'],
      ['contact.mobile', 'Mobile'],
    ];
    for (const [path, label] of fieldRows) {
      const a = getPath(survivor, path);
      const b = getPath(duplicate, path);
      const norm = (v) => (v instanceof Date ? isoDate(v) : String(v ?? ''));
      if (!isEmpty(a) && !isEmpty(b) && norm(a) !== norm(b)) conflicts.push({ path, label });
    }
    const fillable = FILLABLE_FIELDS.filter(
      (path) => isEmpty(getPath(survivor, path)) && !isEmpty(getPath(duplicate, path)),
    );
    return { identifiers, contacts, facilities, conflicts, fillable };
  }

  const summary = (p) => ({
    ...toPatientListItem(p),
    dateOfBirth: isoDate(p.dateOfBirth),
    identifierTypes: p.identifiers.filter((i) => i.status === 'active').map((i) => i.type),
    contactCount: p.contacts.length,
    hasPortalLogin: Boolean(p.userId),
  });

  async function preview(access, survivorId, { duplicatePatientId }) {
    const { survivor, duplicate } = await loadPair(access, survivorId, duplicatePatientId);
    const moves = plan(survivor, duplicate);
    await patients.auditPatient(AUDIT_EVENTS.PATIENT_MERGE_STARTED, survivor, {
      metadata: { duplicatePatientId: String(duplicate._id), duplicateMrn: duplicate.mrn },
    });
    const [documents, events] = await Promise.all([
      PatientDocument.countDocuments({ patientId: duplicate._id, status: 'active' }),
      PatientTimelineEvent.countDocuments({ patientId: duplicate._id }),
    ]);
    return {
      survivor: summary(survivor),
      duplicate: summary(duplicate),
      conflicts: moves.conflicts,
      fillable: moves.fillable,
      willMove: {
        identifiers: moves.identifiers.length,
        contacts: moves.contacts.length,
        facilityAssociations: moves.facilities.length,
        documents,
        timelineEvents: events,
        portalLogin: Boolean(duplicate.userId),
      },
      rules: [
        'The surviving record keeps its own details; the duplicate is kept, marked merged, and can no longer be changed.',
        'Nothing is deleted. Documents, timeline and other references move to the surviving record.',
        `To confirm you must type the duplicate's MRN (${duplicate.mrn}).`,
      ],
    };
  }

  async function merge(
    access,
    survivorId,
    { duplicatePatientId, reason, confirmMrn, fillFields = [] },
  ) {
    const bad = fillFields.filter((f) => !FILLABLE_FIELDS.includes(f));
    if (bad.length)
      throw validationError(
        bad.map((f) => ({
          path: 'fillFields',
          message: `"${f}" cannot be filled`,
          code: 'invalid',
        })),
      );
    // Authorize and validate against a fresh read; the transaction below re-checks on the locked documents.
    const pre = await loadPair(access, survivorId, duplicatePatientId);
    if (
      String(confirmMrn ?? '')
        .trim()
        .toUpperCase() !== pre.duplicate.mrn.toUpperCase()
    )
      throw validationError([
        {
          path: 'confirmMrn',
          message: "Type the duplicate record's MRN to confirm",
          code: 'confirmation_mismatch',
        },
      ]);

    const result = await db.withTransaction(async (session) => {
      const { survivor, duplicate } = await loadPair(access, survivorId, duplicatePatientId, {
        session,
      });
      const moves = plan(survivor, duplicate);
      const filled = fillFields.filter((f) => moves.fillable.includes(f));
      for (const f of filled) survivor.set(f, getPath(duplicate, f));

      // 1. free the duplicate's unique identifier values (it must be saved first so the survivor can hold them)
      const movedIdentifiers = moves.identifiers.map((i) => ({
        type: i.type,
        value: i.value,
        unique: i.unique,
        sensitive: i.sensitive,
        issuer: i.issuer,
        status: 'active',
        movedFromPatientId: duplicate._id,
      }));
      for (const i of duplicate.identifiers) i.status = 'inactive';

      const mergedAt = new Date();
      const portalUserId = duplicate.userId;
      duplicate.status = 'merged';
      duplicate.mergedIntoPatientId = survivor._id;
      duplicate.mergedAt = mergedAt;
      duplicate.mergedBy = access.userId;
      duplicate.mergeReason = reason.trim();
      duplicate.statusChangedAt = mergedAt;
      duplicate.statusChangedBy = access.userId;
      duplicate.statusReason = 'merged';
      duplicate.userId = undefined;
      duplicate.updatedBy = access.userId;
      await duplicate.save({ session });

      // 2. the survivor absorbs identifiers, contacts, facility associations and the portal login
      for (const i of movedIdentifiers) survivor.identifiers.push({ ...i, addedBy: access.userId });
      for (const c of moves.contacts) {
        const { _id, createdAt: _c, updatedAt: _u, ...fields } = c.toObject();
        survivor.contacts.push({
          ...fields,
          movedFromPatientId: duplicate._id,
          updatedBy: access.userId,
        });
      }
      for (const a of moves.facilities)
        survivor.associations.push({
          facilityId: a.facilityId,
          departmentId: a.departmentId,
          since: a.since,
          by: access.userId,
        });
      if (portalUserId) {
        survivor.userId = portalUserId;
        await User.updateOne(
          { _id: portalUserId },
          { $set: { patientId: survivor._id } },
          { session },
        );
      }
      survivor.mergedFromPatientIds.push(duplicate._id);
      survivor.updatedBy = access.userId;
      survivor.lastActivityAt = mergedAt;
      await survivor.save({ session });

      // 3. every participant re-points its references (documents, timeline, later modules)
      const repointed = {};
      for (const p of participants)
        Object.assign(repointed, await p.repoint(session, duplicate._id, survivor._id));

      await PatientMergeRecord.create(
        [
          {
            organizationId: survivor.organizationId,
            survivorPatientId: survivor._id,
            mergedPatientId: duplicate._id,
            survivorMrn: survivor.mrn,
            mergedMrn: duplicate.mrn,
            reason: reason.trim(),
            mergedBy: access.userId,
            mergedAt,
            filledFields: filled,
            moved: {
              identifiers: movedIdentifiers.length,
              contacts: moves.contacts.length,
              facilityAssociations: moves.facilities.length,
              portalLogin: Boolean(portalUserId),
              ...repointed,
            },
          },
        ],
        { session },
      );
      await timeline.record(
        {
          organizationId: survivor.organizationId,
          patientId: survivor._id,
          type: 'patient.merged_in',
          summary: `Duplicate record ${duplicate.mrn} merged in`,
          facilityId: patients.facilityOf(survivor),
          actorUserId: access.userId,
          ref: { type: 'Patient', id: String(duplicate._id) },
        },
        { session },
      );
      await timeline.record(
        {
          organizationId: duplicate.organizationId,
          patientId: duplicate._id,
          type: 'patient.merged_into',
          summary: `Merged into ${survivor.mrn}`,
          facilityId: patients.facilityOf(duplicate),
          actorUserId: access.userId,
          ref: { type: 'Patient', id: String(survivor._id) },
        },
        { session },
      );
      await patients.auditPatient(
        AUDIT_EVENTS.PATIENT_MERGED,
        survivor,
        {
          metadata: {
            duplicatePatientId: String(duplicate._id),
            duplicateMrn: duplicate.mrn,
            filledFields: filled,
            moved: {
              identifiers: movedIdentifiers.length,
              contacts: moves.contacts.length,
              ...repointed,
            },
          },
          reason,
          session,
        },
        { strict: true },
      );
      return { survivor, duplicate, moved: repointed };
    });
    return {
      survivorId: String(result.survivor._id),
      survivorMrn: result.survivor.mrn,
      mergedPatientId: String(result.duplicate._id),
      mergedMrn: result.duplicate.mrn,
      moved: result.moved,
    };
  }

  return { preview, merge, registerParticipant, FILLABLE_FIELDS };
}
