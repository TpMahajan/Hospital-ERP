import { test, before, after, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import {
  buildPatientWorld,
  API,
  distinct,
  register,
  uploadDocument,
  pdfBytes,
  pngBytes,
} from '../helpers/patient-world.js';
import { auditRows } from '../helpers/world.js';
import { PatientDocument } from '../../src/modules/patients/patient-document.model.js';
import { Patient } from '../../src/modules/patients/patient.model.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';

let app;
let w;
let c;
let ids;
let patient;
let other;

before(async () => {
  app = await startTestApp();
  w = await buildPatientWorld(app);
  c = w.clients;
  ids = w.ids;
  patient = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
  other = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
});
after(() => app.stop());

describe('upload', () => {
  test('stores validated bytes in object storage and only metadata in MongoDB; the key never leaves the API', async () => {
    const res = await uploadDocument(c.recordsMain, patient.id, { title: 'GP referral' });
    assert.equal(res.status, 201, res.text);
    const d = res.body.data;
    assert.equal(d.patientId, patient.id);
    assert.equal(d.mimeType, 'application/pdf');
    assert.equal(d.classification, 'referral');
    assert.equal(d.title, 'GP referral');
    assert.equal(d.status, 'active');
    for (const hidden of ['objectKey', 'key', 'bucket', 'sha256', 'url'])
      assert.equal(hidden in d, false, hidden);
    const stored = await PatientDocument.findById(d.id).lean();
    assert.match(
      stored.objectKey,
      new RegExp(
        `^hospitals/${ids.orgA}/patients/${patient.id}/documents/[0-9a-f-]{36}-referral\\.pdf$`,
      ),
    );
    assert.equal(stored.sha256.length, 64);
    assert.equal(stored.size, pdfBytes().length);
    assert.equal(
      await app.container.storage
        .download({ organizationId: ids.orgA, key: stored.objectKey })
        .then((f) => f.body.equals(pdfBytes())),
      true,
    );
    const bytesInMongo = JSON.stringify(stored);
    assert.equal(bytesInMongo.includes('%PDF'), false, 'no file content in MongoDB');
    const audit = (await auditRows('PATIENT_DOCUMENT_UPLOADED', patient.id))[0];
    assert.equal(audit.metadata.documentId, d.id);
    assert.equal(
      JSON.stringify(audit).includes('referral.pdf'),
      false,
      'no file names in the patient audit trail',
    );
    // Regression (Phase 0 defect): the storage layer's own audit rows must actually be written — they used the full
    // object key as the target id, which the audit schema rejects (> 64 characters), so FILE_UPLOADED was silently lost.
    const fileRows = await AuditLog.find({
      event: 'FILE_UPLOADED',
      'target.id': stored.objectKey.split('/').at(-1).slice(0, 36),
    }).lean();
    assert.equal(fileRows.length, 1);
    assert.equal(JSON.stringify(fileRows[0]).includes('referral.pdf'), false);
    const event = await PatientTimelineEvent.findOne({
      patientId: patient.id,
      type: 'patient.document_uploaded',
    });
    assert.ok(event);
  });

  test('every declared property is verified, never trusted: type, magic bytes, extension, name, size, emptiness', async () => {
    const up = (o) => uploadDocument(c.recordsMain, patient.id, o);
    const exe = Buffer.from('MZ\x90\x00 this is not a pdf');
    assert.equal((await up({ bytes: exe })).status, 415, 'PDF name and type, executable bytes');
    assert.equal(
      (await up({ bytes: pdfBytes(), contentType: 'image/png', filename: 'x.png' })).status,
      415,
      'png type, pdf bytes',
    );
    assert.equal(
      (await up({ bytes: pdfBytes(), filename: 'report.exe', contentType: 'application/pdf' }))
        .status,
      415,
      'blocked extension',
    );
    assert.equal(
      (await up({ bytes: pdfBytes(), filename: 'invoice.php.pdf' })).status,
      415,
      'double extension',
    );
    assert.equal(
      (await up({ bytes: pdfBytes(), contentType: 'text/html', filename: 'a.html' })).status,
      415,
      'markup',
    );
    assert.equal(
      (await up({ bytes: pdfBytes(), contentType: 'image/svg+xml', filename: 'a.svg' })).status,
      415,
    );
    assert.equal(
      (await up({ bytes: pdfBytes(), filename: 'report.png' })).status,
      415,
      'extension must match the type',
    );
    const empty = await c.recordsMain.request(
      'POST',
      `${API}/patients/${patient.id}/documents?filename=a.pdf`,
      { raw: Buffer.alloc(0), headers: { 'Content-Type': 'application/pdf' } },
    );
    assert.equal(empty.status, 422);
    const asJson = await c.recordsMain.request(
      'POST',
      `${API}/patients/${patient.id}/documents?filename=a.pdf`,
      { body: { not: 'a file' } },
    );
    assert.equal(asJson.status, 422, 'a JSON body is not a file');
    assert.equal(
      (
        await c.recordsMain.request('POST', `${API}/patients/${patient.id}/documents`, {
          raw: pdfBytes(),
          headers: { 'Content-Type': 'application/pdf' },
        })
      ).status,
      422,
      'filename is required',
    );
    assert.equal((await up({ classification: 'secret' })).status, 422);
    const big = Buffer.concat([pdfBytes(), Buffer.alloc(10 * 1024 * 1024 + 10)]);
    assert.equal((await up({ bytes: big })).status, 413);
    assert.equal(
      await PatientDocument.countDocuments({ patientId: patient.id }),
      1,
      'none of the refused uploads left anything behind',
    );
  });

  test('hostile file names are made safe; the object key is always server-generated and tenant-prefixed', async () => {
    const res = await uploadDocument(c.recordsMain, patient.id, {
      filename: '../../../etc/pass wd?.pdf',
      classification: 'identity',
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.filename.includes('/'), false);
    assert.equal(res.body.data.filename.includes('..'), false);
    const stored = await PatientDocument.findById(res.body.data.id).lean();
    assert.equal(
      stored.objectKey.startsWith(`hospitals/${ids.orgA}/patients/${patient.id}/documents/`),
      true,
    );
    assert.equal(stored.objectKey.includes('..'), false);
    assert.equal(stored.objectKey.includes('//'), false);
  });

  test('an upload that cannot be recorded leaves no orphan object', async () => {
    const spy = mock.method(PatientDocument, 'create', async () => {
      throw new Error('metadata store down');
    });
    const keysBefore = countObjects();
    const res = await uploadDocument(c.recordsMain, patient.id, { filename: 'orphan-test.pdf' });
    spy.mock.restore();
    assert.equal(res.status, 500);
    assert.equal(countObjects(), keysBefore, 'the stored object was removed again');
  });

  test('profile photo: images only, small, replaces the previous photo, shown through a signed URL', async () => {
    assert.equal(
      (await uploadDocument(c.recordsMain, patient.id, { classification: 'profile_photo' })).status,
      422,
      'a PDF is not a photo',
    );
    const huge = Buffer.concat([pngBytes(), Buffer.alloc(2 * 1024 * 1024)]);
    assert.equal(
      (
        await uploadDocument(c.recordsMain, patient.id, {
          bytes: huge,
          filename: 'p.png',
          contentType: 'image/png',
          classification: 'profile_photo',
        })
      ).status,
      422,
    );
    const first = await uploadDocument(c.recordsMain, patient.id, {
      bytes: pngBytes(),
      filename: 'p1.png',
      contentType: 'image/png',
      classification: 'profile_photo',
    });
    assert.equal(first.status, 201, first.text);
    const second = await uploadDocument(c.recordsMain, patient.id, {
      bytes: pngBytes(),
      filename: 'p2.png',
      contentType: 'image/png',
      classification: 'profile_photo',
    });
    const p = await Patient.findById(patient.id).lean();
    assert.equal(String(p.photoDocumentId), second.body.data.id);
    assert.equal((await PatientDocument.findById(first.body.data.id)).status, 'deleted');
    const url = await c.recordsMain.get(`${API}/patients/${patient.id}/photo`);
    assert.equal(url.status, 200);
    assert.equal(url.body.data.mimeType, 'image/png');
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${other.id}/photo`)).status,
      404,
      'no photo',
    );
    const detail = await c.recordsMain.get(`${API}/patients/${patient.id}`);
    assert.equal(detail.body.data.photoDocumentId, second.body.data.id);
    assert.equal(JSON.stringify(detail.body).includes('hospitals/'), false);
  });
});

const countObjects = () => app.container.storageProvider.objects.size;

describe('access: authorization chain and signed URLs', () => {
  let doc;
  before(async () => {
    doc = (
      await uploadDocument(c.recordsMain, other.id, {
        filename: 'scan.pdf',
        classification: 'external_report',
      })
    ).body.data;
  });

  test('list and signed URL: RBAC + patient scope + ownership; the URL is short-lived and audited', async () => {
    const list = await c.recordsMain.get(`${API}/patients/${other.id}/documents`);
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.body.data.map((d) => d.id),
      [doc.id],
    );
    const res = await c.recordsMain.get(`${API}/patients/${other.id}/documents/${doc.id}/url`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.method, 'GET');
    assert.equal(res.body.data.filename, 'scan.pdf');
    const ttl = (Date.parse(res.body.data.expiresAt) - Date.now()) / 1000;
    assert.ok(ttl > 0 && ttl <= app.config.storage.signedUrlTtlSeconds + 2, `ttl ${ttl}`);
    assert.equal('objectKey' in res.body.data, false);
    const rows = await auditRows('PATIENT_DOCUMENT_ACCESSED', other.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].metadata.documentId, doc.id);
    assert.equal(String(rows[0].actor.userId), String(w.users.recordsMain._id));
    assert.ok(
      (await AuditLog.countDocuments({ event: 'FILE_ACCESSED' })) >= 1,
      'the storage-level access event is recorded too',
    );
  });

  test('no permission, no scope, no ownership → no URL: 403 / 404 as designed', async () => {
    const url = `${API}/patients/${other.id}/documents/${doc.id}/url`;
    for (const who of ['front', 'cardio', 'nobody', 'patientUser'])
      assert.equal((await c[who].get(url)).status, 403, `${who} lacks file.read`);
    assert.equal((await c.recordsNorth.get(url)).status, 404, 'facility isolation');
    assert.equal((await c.recordsB.get(url)).status, 404, 'organization isolation');
    assert.equal((await app.client().get(url)).status, 401);
    assert.equal((await c.recordsNorth.get(`${API}/patients/${other.id}/documents`)).status, 404);
    // document-id manipulation: a real document id under the wrong patient, or a random one
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${patient.id}/documents/${doc.id}/url`)).status,
      404,
    );
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${other.id}/documents/${'d'.repeat(24)}/url`))
        .status,
      404,
    );
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${other.id}/documents/nope/url`)).status,
      422,
    );
    // permission present but only at another facility
    assert.equal(
      (await c.recordsNorth.get(`${API}/patients/${patient.id}/documents/${doc.id}/url`)).status,
      404,
    );
  });

  test('upload and delete need their own permissions at the patient’s scope', async () => {
    await w.custom('readOnlyFiles', 'ro@a.example', ['patient.read', 'file.read'], {
      organizationId: ids.orgA,
      facilityIds: [ids.mainA],
    });
    const ro = w.clients.readOnlyFiles;
    assert.equal((await ro.get(`${API}/patients/${other.id}/documents`)).status, 200);
    assert.equal((await uploadDocument(ro, other.id)).status, 403);
    assert.equal((await ro.delete(`${API}/patients/${other.id}/documents/${doc.id}`)).status, 403);
    assert.equal(
      (await uploadDocument(c.front, other.id)).status,
      403,
      'receptionists hold no file permissions in the current templates',
    );
    assert.equal((await uploadDocument(c.recordsNorth, other.id)).status, 404);
    assert.equal((await uploadDocument(c.recordsB, other.id)).status, 404);
  });

  test('delete revokes access, keeps the object and the metadata, and is audited with the reason', async () => {
    const d = (await uploadDocument(c.recordsMain, other.id, { filename: 'to-remove.pdf' })).body
      .data;
    const stored = await PatientDocument.findById(d.id).lean();
    const res = await c.recordsMain.request(
      'DELETE',
      `${API}/patients/${other.id}/documents/${d.id}`,
      { body: { reason: 'Uploaded to the wrong patient' } },
    );
    assert.equal(res.status, 204);
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${other.id}/documents/${d.id}/url`)).status,
      404,
    );
    assert.equal(
      (await c.recordsMain.get(`${API}/patients/${other.id}/documents`)).body.data.some(
        (x) => x.id === d.id,
      ),
      false,
    );
    const after = await PatientDocument.findById(d.id).lean();
    assert.equal(after.status, 'deleted');
    assert.equal(after.deleteReason, 'Uploaded to the wrong patient');
    assert.equal(
      await app.container.storage
        .download({ organizationId: ids.orgA, key: stored.objectKey })
        .then(() => true),
      true,
      'the object is retained',
    );
    const row = (await auditRows('PATIENT_DOCUMENT_DELETED', other.id))[0];
    assert.equal(row.reason, 'Uploaded to the wrong patient');
    assert.equal(
      (await c.recordsMain.delete(`${API}/patients/${other.id}/documents/${d.id}`)).status,
      404,
      'already removed',
    );
  });

  test('archived and merged patients accept no uploads', async () => {
    const p = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    await c.recordsMain.post(`${API}/patients/${p.id}/status`, {
      status: 'archived',
      reason: 'Created in error',
    });
    assert.equal((await uploadDocument(c.recordsMain, p.id)).status, 409);
  });
});

describe('patient self-service documents', () => {
  test('a patient lists and opens only their own documents', async () => {
    const mine = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    const theirs = await register(c.recordsMain, { ...distinct(), facilityId: ids.mainA });
    const myDoc = (await uploadDocument(c.recordsMain, mine.id, { filename: 'mine.pdf' })).body
      .data;
    const theirDoc = (await uploadDocument(c.recordsMain, theirs.id, { filename: 'theirs.pdf' }))
      .body.data;
    await w.linkPatient(mine.id);
    const list = await c.patientUser.get(`${API}/me/patient/documents`);
    assert.deepEqual(
      list.body.data.map((d) => d.id),
      [myDoc.id],
    );
    const ok = await c.patientUser.get(`${API}/me/patient/documents/${myDoc.id}/url`);
    assert.equal(ok.status, 200);
    assert.equal((await auditRows('PATIENT_DOCUMENT_ACCESSED', mine.id))[0].metadata.via, 'self');
    assert.equal(
      (await c.patientUser.get(`${API}/me/patient/documents/${theirDoc.id}/url`)).status,
      404,
      'documentId manipulation',
    );
    assert.equal((await c.patientUser.get(`${API}/patients/${mine.id}/documents`)).status, 403);
    assert.equal(
      (await uploadDocument(c.patientUser, mine.id)).status,
      403,
      'patients cannot upload through the staff endpoint',
    );
  });
});
