import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import {
  buildPatientWorld,
  API,
  distinct,
  register,
  uploadDocument,
} from '../helpers/patient-world.js';
import { auditRows } from '../helpers/world.js';
import { Patient } from '../../src/modules/patients/patient.model.js';
import { PatientDocument } from '../../src/modules/patients/patient-document.model.js';
import { PatientMergeRecord } from '../../src/modules/patients/patient-merge.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import { User } from '../../src/modules/users/user.model.js';

let app;
let w;
let c;
let ids;

before(async () => {
  app = await startTestApp();
  w = await buildPatientWorld(app);
  c = w.clients;
  ids = w.ids;
});
after(() => app.stop());

const codes = (res) => (res.body?.error?.details ?? []).map((d) => d.code);

/** A survivor and a duplicate of the same person, both at MAIN, with distinguishing data on each. */
async function pair(overrides = {}) {
  const base = distinct();
  const survivor = await register(c.recordsMain, {
    ...base,
    facilityId: ids.mainA,
    identifiers: [
      { type: 'hospital_id', value: `HID-S-${Math.random().toString(36).slice(2, 8)}` },
    ],
    ...overrides.survivor,
  });
  const dupBody = {
    ...base,
    name: { ...base.name, middle: 'Dup Middle' },
    facilityId: ids.mainA,
    contact: { ...base.contact, mobile: '+91 90000 77777', email: 'dup@merge.example' },
    identifiers: [
      { type: 'government_id', value: `GOV-D-${Math.random().toString(36).slice(2, 8)}` },
      { type: 'insurance_id', value: 'POL-DUP' },
    ],
    contacts: [
      { kind: 'emergency', name: 'Dup Contact', relationship: 'friend', phone: '9000088888' },
    ],
    duplicateReview: {
      acknowledged: true,
      reason: 'test setup: deliberately create the duplicate',
    },
    ...overrides.duplicate,
  };
  const duplicate = await register(c.recordsMain, dupBody);
  return { survivor, duplicate };
}

const mergeBody = (s, d, extra = {}) => ({
  duplicatePatientId: d.id,
  reason: 'Same person registered twice at the front desk',
  confirmMrn: d.mrn,
  ...extra,
});

describe('preview', () => {
  test('shows both records, conflicts, fillable fields and what will move — read-only, and audited as "started"', async () => {
    const { survivor, duplicate } = await pair();
    await uploadDocument(c.recordsMain, duplicate.id, { filename: 'dup.pdf' });
    const res = await c.recordsMain.post(`${API}/patients/${survivor.id}/merge/preview`, {
      duplicatePatientId: duplicate.id,
    });
    assert.equal(res.status, 200, res.text);
    const d = res.body.data;
    assert.equal(d.survivor.id, survivor.id);
    assert.equal(d.duplicate.id, duplicate.id);
    assert.deepEqual(
      d.conflicts.map((x) => x.path),
      ['contact.mobile'],
    );
    assert.ok(d.fillable.includes('name.middle') && d.fillable.includes('contact.email'));
    assert.equal(d.willMove.identifiers, 2);
    assert.equal(d.willMove.contacts, 1);
    assert.equal(d.willMove.documents, 1);
    assert.ok(d.willMove.timelineEvents >= 1);
    assert.match(d.rules.join(' '), new RegExp(duplicate.mrn));
    assert.equal(
      JSON.stringify(res.body).includes('GOV-D-'),
      false,
      'identifier values are not echoed',
    );
    assert.equal((await auditRows('PATIENT_MERGE_STARTED', survivor.id)).length, 1);
    assert.equal(
      (await Patient.findById(duplicate.id)).status,
      'active',
      'a preview changes nothing',
    );
  });
});

describe('merge', () => {
  test('moves identifiers, contacts, documents, timeline, associations and the login; keeps the duplicate; writes a merge record and audit', async () => {
    const { survivor, duplicate } = await pair();
    await c.recordsA.post(`${API}/patients/${duplicate.id}/facilities`, {
      facilityId: ids.mainA,
      departmentId: ids.genA,
    });
    const doc = (await uploadDocument(c.recordsMain, duplicate.id, { filename: 'moved.pdf' })).body
      .data;
    await w.linkPatient(duplicate.id);
    const dupEventsBefore = await PatientTimelineEvent.countDocuments({ patientId: duplicate.id });

    const res = await c.recordsMain.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, duplicate, { fillFields: ['name.middle', 'contact.email'] }),
    );
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.survivorId, survivor.id);
    assert.equal(res.body.data.mergedPatientId, duplicate.id);
    assert.equal(res.body.data.moved.documents, 1);

    const s = await Patient.findById(survivor.id);
    const d = await Patient.findById(duplicate.id);
    // duplicate: kept, marked merged, pointing at the survivor — never deleted
    assert.equal(d.status, 'merged');
    assert.equal(String(d.mergedIntoPatientId), survivor.id);
    assert.equal(String(d.mergedBy), String(w.users.recordsMain._id));
    assert.equal(d.mergeReason, 'Same person registered twice at the front desk');
    assert.ok(d.mergedAt);
    assert.equal(d.deletedAt, null);
    assert.ok(d.identifiers.every((i) => i.status === 'inactive'));
    assert.equal(d.userId, undefined);
    // survivor: absorbed what moved, kept its own identity
    assert.equal(s.mrn, survivor.mrn);
    assert.equal(s.status, 'active');
    assert.deepEqual(s.mergedFromPatientIds.map(String), [duplicate.id]);
    assert.equal(s.name.middle, 'Dup Middle');
    assert.equal(s.contact.email, 'dup@merge.example');
    assert.notEqual(s.contact.mobile, '+919000077777', 'conflicting values stay with the survivor');
    assert.equal(s.identifiers.filter((i) => i.status === 'active').length, 3);
    assert.equal(
      s.contacts.some(
        (x) => x.name === 'Dup Contact' && String(x.movedFromPatientId) === duplicate.id,
      ),
      true,
    );
    assert.ok(s.associations.some((a) => String(a.departmentId) === ids.genA));
    assert.equal(String(s.userId), String(w.users.patientUser._id));
    assert.equal(String((await User.findById(w.users.patientUser._id)).patientId), survivor.id);
    // references follow the survivor
    const moved = await PatientDocument.findById(doc.id).lean();
    assert.equal(String(moved.patientId), survivor.id);
    assert.equal(String(moved.originalPatientId), duplicate.id);
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${survivor.id}/documents/${doc.id}/url`)).status,
      200,
    );
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${duplicate.id}/documents/${doc.id}/url`)).status,
      404,
    );
    const movedEvents = await PatientTimelineEvent.countDocuments({
      patientId: survivor.id,
      viaMergedPatientId: duplicate.id,
    });
    assert.equal(movedEvents, dupEventsBefore);
    const dupTimeline = await c.recordsMain.get(`${API}/patients/${duplicate.id}/timeline`);
    assert.deepEqual(
      dupTimeline.body.data.map((e) => e.type),
      ['patient.merged_into'],
    );
    const survTimeline = await c.recordsMain.get(`${API}/patients/${survivor.id}/timeline`);
    assert.ok(survTimeline.body.data.some((e) => e.type === 'patient.merged_in'));
    // permanent record + audit
    const rec = await PatientMergeRecord.findOne({ mergedPatientId: duplicate.id }).lean();
    assert.equal(rec.survivorMrn, survivor.mrn);
    assert.equal(rec.mergedMrn, duplicate.mrn);
    assert.deepEqual(rec.filledFields.sort(), ['contact.email', 'name.middle']);
    assert.equal(rec.moved.documents, 1);
    const audit = (await auditRows('PATIENT_MERGED', survivor.id))[0];
    assert.equal(audit.reason, 'Same person registered twice at the front desk');
    assert.equal(audit.metadata.duplicateMrn, duplicate.mrn);
    assert.equal(
      JSON.stringify(audit).includes('Dup Middle'),
      false,
      'no demographic values in the audit trail',
    );
    // the merged record is visible, explained, and immutable
    const view = await c.recordsMain.get(`${API}/patients/${duplicate.id}`);
    assert.equal(view.body.data.status, 'merged');
    assert.deepEqual(view.body.data.mergedInto, { id: survivor.id, mrn: survivor.mrn });
    assert.equal(view.body.data.capabilities.canUpdate, false);
    assert.equal(view.body.data.capabilities.canMerge, false);
    assert.equal(
      (await c.recordsMain.patch(`${API}/patients/${duplicate.id}`, { bloodGroup: 'A+' })).status,
      409,
    );
    assert.equal(
      (await c.recordsMain.post(`${API}/patients/${duplicate.id}/status`, { status: 'active' }))
        .status,
      409,
    );
    assert.equal(
      (
        await c.recordsMain.post(`${API}/patients/${duplicate.id}/status`, {
          status: 'archived',
          reason: 'cannot do this',
        })
      ).status,
      409,
    );
    // it leaves the default list but is still reachable by status; its identifiers now resolve to the survivor
    const def = await c.recordsMain.get(
      `${API}/patients?q=${encodeURIComponent(duplicate.name.last)}&limit=100`,
    );
    assert.deepEqual(
      def.body.data.map((p) => p.id),
      [survivor.id],
    );
    const merged = await c.recordsMain.get(`${API}/patients?status=merged&limit=100`);
    assert.ok(merged.body.data.some((p) => p.id === duplicate.id));
    const gov = d.identifiers.find((i) => i.type === 'government_id').value;
    const byId = await c.recordsMain.get(
      `${API}/patients?identifier=${gov}&identifierType=government_id`,
    );
    assert.deepEqual(
      byId.body.data.map((p) => p.id),
      [survivor.id],
    );
    // the freed unique identifier cannot be taken by a third patient: the survivor holds it
    const clash = await c.recordsMain.post(`${API}/patients`, {
      ...distinct(),
      facilityId: ids.mainA,
      identifiers: [{ type: 'government_id', value: gov }],
    });
    assert.equal(clash.status, 409);
    // the login now belongs to the survivor
    const me = await c.patientUser.get(`${API}/auth/me`);
    assert.equal(me.body.data.patient.id, survivor.id);
  });

  test('typing the duplicate’s MRN is required; fields that may not be filled are refused', async () => {
    const { survivor, duplicate } = await pair();
    const url = `${API}/patients/${survivor.id}/merge`;
    const wrong = await c.recordsMain.post(
      url,
      mergeBody(survivor, duplicate, { confirmMrn: survivor.mrn }),
    );
    assert.equal(wrong.status, 422);
    assert.deepEqual(codes(wrong), ['confirmation_mismatch']);
    assert.equal(
      (await c.recordsMain.post(url, mergeBody(survivor, duplicate, { confirmMrn: undefined })))
        .status,
      422,
    );
    assert.equal(
      (await c.recordsMain.post(url, mergeBody(survivor, duplicate, { reason: 'short' }))).status,
      422,
    );
    const bad = await c.recordsMain.post(
      url,
      mergeBody(survivor, duplicate, { fillFields: ['gender'] }),
    );
    assert.equal(bad.status, 422);
    assert.equal(
      (await c.recordsMain.post(url, mergeBody(survivor, duplicate, { status: 'active' }))).status,
      422,
      'no extra fields',
    );
    assert.equal((await Patient.findById(duplicate.id)).status, 'active', 'nothing merged');
    assert.equal(await PatientMergeRecord.countDocuments({ mergedPatientId: duplicate.id }), 0);
    // lower-case MRN is accepted as the confirmation
    const ok = await c.recordsMain.post(
      url,
      mergeBody(survivor, duplicate, { confirmMrn: duplicate.mrn.toLowerCase() }),
    );
    assert.equal(ok.status, 200, ok.text);
  });

  test('a merge is all-or-nothing: if any participant fails, nothing changes', async () => {
    const { survivor, duplicate } = await pair();
    await uploadDocument(c.recordsMain, duplicate.id, { filename: 'atomic.pdf' });
    const unregister = app.container.patientMerges.registerParticipant(
      'failing-module',
      async () => {
        throw new Error('a later module could not re-point its references');
      },
    );
    const res = await c.recordsMain.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, duplicate),
    );
    unregister();
    assert.equal(res.status, 500);
    const d = await Patient.findById(duplicate.id);
    assert.equal(d.status, 'active');
    assert.equal(d.mergedIntoPatientId, undefined);
    assert.ok(d.identifiers.every((i) => i.status === 'active'));
    const s = await Patient.findById(survivor.id);
    assert.deepEqual(s.mergedFromPatientIds, []);
    assert.equal(await PatientMergeRecord.countDocuments({ mergedPatientId: duplicate.id }), 0);
    assert.equal(
      await PatientDocument.countDocuments({ patientId: survivor.id }),
      0,
      'documents were not re-pointed',
    );
    assert.equal((await auditRows('PATIENT_MERGED', survivor.id)).length, 0);
    // and once the failing module is fixed, the same merge succeeds
    const retry = await c.recordsMain.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, duplicate),
    );
    assert.equal(retry.status, 200, retry.text);
    assert.equal(await PatientDocument.countDocuments({ patientId: survivor.id }), 1);
  });

  test('a later module can join every merge by registering a participant', async () => {
    const { survivor, duplicate } = await pair();
    const calls = [];
    const unregister = app.container.patientMerges.registerParticipant(
      'future_module',
      async (_s, from, to) => {
        calls.push([String(from), String(to)]);
        return { futureRecords: 3 };
      },
    );
    const res = await c.recordsMain.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, duplicate),
    );
    unregister();
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(calls, [[duplicate.id, survivor.id]]);
    assert.equal(res.body.data.moved.futureRecords, 3);
    assert.equal(
      (await PatientMergeRecord.findOne({ mergedPatientId: duplicate.id })).moved.futureRecords,
      3,
    );
  });
});

describe('rules and safety', () => {
  test('self-merge, repeated merge and non-mergeable statuses are refused', async () => {
    const { survivor, duplicate } = await pair();
    const url = `${API}/patients/${survivor.id}/merge`;
    const self = await c.recordsMain.post(url, {
      duplicatePatientId: survivor.id,
      reason: 'merge myself away',
      confirmMrn: survivor.mrn,
    });
    assert.equal(self.status, 422);
    assert.deepEqual(codes(self), ['self_merge']);
    assert.equal(
      (await c.recordsMain.post(`${url}/preview`, { duplicatePatientId: survivor.id })).status,
      422,
    );
    assert.equal((await c.recordsMain.post(url, mergeBody(survivor, duplicate))).status, 200);
    const again = await c.recordsMain.post(url, mergeBody(survivor, duplicate));
    assert.equal(again.status, 409, 'the duplicate is already merged');
    assert.deepEqual(codes(again), ['not_mergeable']);
    const third = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    const intoMerged = await c.recordsMain.post(
      `${API}/patients/${duplicate.id}/merge`,
      mergeBody(duplicate, third),
    );
    assert.equal(intoMerged.status, 409, 'a merged record cannot be a survivor');
    const archived = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    await c.recordsMain.post(`${API}/patients/${archived.id}/status`, {
      status: 'archived',
      reason: 'Created in error',
    });
    assert.equal(
      (
        await c.recordsMain.post(
          `${API}/patients/${survivor.id}/merge`,
          mergeBody(survivor, archived),
        )
      ).status,
      409,
    );
    const dead = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    await c.recordsMain.post(`${API}/patients/${dead.id}/status`, {
      status: 'deceased',
      deceasedAt: '2026-09-01',
    });
    assert.equal(
      (await c.recordsMain.post(`${API}/patients/${survivor.id}/merge`, mergeBody(survivor, dead)))
        .status,
      409,
    );
  });

  test('two patients that both have a login cannot be merged', async () => {
    const { survivor, duplicate } = await pair();
    const u1 = await w.custom('portalA', 'portal.a@a.example', ['self.profile.read'], {
      organizationId: ids.orgA,
    });
    const u2 = await w.custom('portalB', 'portal.b@a.example', ['self.profile.read'], {
      organizationId: ids.orgA,
    });
    await Patient.updateOne({ _id: survivor.id }, { $set: { userId: u1._id } });
    await Patient.updateOne({ _id: duplicate.id }, { $set: { userId: u2._id } });
    const res = await c.recordsMain.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, duplicate),
    );
    assert.equal(res.status, 409);
    assert.deepEqual(codes(res), ['both_have_accounts']);
  });

  test('concurrent merges of the same duplicate: exactly one succeeds', async () => {
    const { survivor, duplicate } = await pair();
    const other = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    const results = await Promise.all([
      c.recordsMain.post(`${API}/patients/${survivor.id}/merge`, mergeBody(survivor, duplicate)),
      c.recordsMain.post(`${API}/patients/${other.id}/merge`, mergeBody(other, duplicate)),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.equal(statuses.filter((s) => s === 200).length, 1, statuses.join());
    assert.equal(await PatientMergeRecord.countDocuments({ mergedPatientId: duplicate.id }), 1);
    assert.equal((await Patient.findById(duplicate.id)).status, 'merged');
  });
});

describe('authorization', () => {
  test('only holders of patient.merge — covering BOTH records entirely — can preview or merge', async () => {
    const { survivor, duplicate } = await pair();
    const url = `${API}/patients/${survivor.id}/merge`;
    for (const who of ['front', 'cardio', 'nobody', 'patientUser', 'doctorA']) {
      assert.equal(
        (await c[who].post(`${url}/preview`, { duplicatePatientId: duplicate.id })).status,
        403,
        `${who} preview`,
      );
      assert.equal(
        (await c[who].post(url, mergeBody(survivor, duplicate))).status,
        403,
        `${who} merge`,
      );
    }
    assert.equal(
      (await c.recordsNorth.post(url, mergeBody(survivor, duplicate))).status,
      404,
      'facility isolation',
    );
    assert.equal(
      (await c.recordsB.post(url, mergeBody(survivor, duplicate))).status,
      404,
      'organization isolation',
    );
    assert.equal((await app.client().post(url, mergeBody(survivor, duplicate))).status, 401);
    // a duplicate the caller can see only partly: MAIN authority does not cover its NORTH association
    await c.recordsA.post(`${API}/patients/${duplicate.id}/facilities`, { facilityId: ids.northA });
    const partial = await c.recordsMain.post(url, mergeBody(survivor, duplicate));
    assert.equal(partial.status, 403);
    assert.ok(
      (await auditRows('ACCESS_DENIED')).some((r) => r.metadata?.reason === 'merge_outside_scope'),
    );
    assert.equal((await Patient.findById(duplicate.id)).status, 'active');
    // an organization-wide officer can
    assert.equal((await c.recordsA.post(url, mergeBody(survivor, duplicate))).status, 200);
  });

  test('a duplicate outside the caller’s scope looks nonexistent; another organization is refused even for a platform operator', async () => {
    const survivor = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    const north = await register(c.recordsNorth, { ...distinct(), facilityId: ids.northA });
    const hidden = await c.recordsMain.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, north),
    );
    assert.equal(hidden.status, 404);
    assert.equal(JSON.stringify(hidden.body).includes(north.mrn), false);
    const foreign = await register(c.recordsB, { ...distinct(), facilityId: ids.mainB });
    assert.equal(
      (await c.recordsA.post(`${API}/patients/${survivor.id}/merge`, mergeBody(survivor, foreign)))
        .status,
      404,
      'cross-organization: not found',
    );
    const platform = await c.platform.post(
      `${API}/patients/${survivor.id}/merge`,
      mergeBody(survivor, foreign),
    );
    assert.equal(platform.status, 422);
    assert.deepEqual(codes(platform), ['different_organization']);
    assert.equal((await Patient.findById(foreign.id)).status, 'active');
  });

  test('merge permissions are delegation-restricted: nobody can mint a role with patient.merge/archive they do not hold', async () => {
    const make = (permissions) =>
      c.adminA.post(`${API}/roles`, {
        name: `Merger ${permissions.length}${Math.random().toString(36).slice(2, 5)}`,
        permissions,
      });
    assert.equal(
      (await make(['patient.read', 'patient.merge'])).status,
      403,
      'hospital admin does not hold patient.merge',
    );
    assert.equal((await make(['patient.read', 'patient.archive'])).status, 403);
    assert.equal(
      (await make(['patient.read', 'patient.update'])).status,
      201,
      'ordinary patient permissions stay delegable',
    );
    assert.equal(
      (
        await c.platform.post(`${API}/roles`, {
          organizationId: ids.orgA,
          name: `Merger P${Math.random().toString(36).slice(2, 5)}`,
          permissions: ['patient.read', 'patient.merge'],
        })
      ).status,
      201,
    );
  });
});
