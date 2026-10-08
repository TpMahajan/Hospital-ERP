import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startTestApp, WEB_ORIGIN } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, buildDiagnosticsWorld, pdfBytes } from '../helpers/diagnostics-world.js';
import { codes } from '../helpers/clinical-world.js';
import { Notification } from '../../src/modules/notifications/notification.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import {
  DiagnosticAttachment,
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticReport,
  DiagnosticReview,
  DiagnosticVersion,
  LabResult,
  RadiologyStudy,
} from '../../src/modules/diagnostics/diagnostics.models.js';

let app;
let w;
let c;
let ids;
const sockets = [];

before(async () => {
  app = await startTestApp();
  w = await buildDiagnosticsWorld(app);
  c = w.clients;
  ids = w.ids;
});
after(async () => {
  sockets.forEach((s) => s.close());
  await app.stop();
});

const rows = (hb, wbc) => [
  { key: 'hb', value: hb },
  { key: 'wbc', value: wbc },
];

/** A fully verified CBC for a (male) patient; hb 11.0 is abnormal (low). */
async function verifiedCbc({ hb = '11.0', patientOverrides } = {}) {
  const v = await w.visit({ patientOverrides });
  const order = await w.placed(v, 'laboratory', ['CBC']);
  const sp = await w.collect(order, ['CBC']);
  await w.receive(sp);
  const result = await w.resultCbc(order, { hb, wbc: '6.5' });
  return { v, order, item: w.itemByCode(order, 'CBC'), result };
}
const review = (client, subjectType, subjectId, note) =>
  client.post(`${API}/diagnostics/reviews`, { subjectType, subjectId, note });

describe("the doctor's diagnostics workspace", () => {
  test('inbox views: pending, ready for review, abnormal, reviewed — scoped to the ordering department', async () => {
    const a = await verifiedCbc({ hb: '11.0' }); // abnormal
    const v = await w.visit();
    const pendingOrder = await w.placed(v, 'laboratory', ['GLU']);
    const get = async (client, q) =>
      (await c[client].get(`${API}/diagnostics/results?${q}`)).body.data;
    const ready = await get('cardio', 'view=ready&limit=100');
    assert.ok(
      ready.some(
        (r) =>
          r.orderId === a.order.id && r.abnormal && !r.critical && r.reviewStatus === 'pending',
      ),
    );
    const abnormal = await get('cardio', 'view=abnormal&limit=100');
    assert.ok(abnormal.some((r) => r.orderId === a.order.id));
    const pending = await get('cardio', 'view=pending&limit=100');
    assert.ok(pending.some((r) => r.orderId === pendingOrder.id && r.status === 'placed'));
    assert.equal(
      pending.some((r) => r.orderId === a.order.id),
      false,
      'finished work is not pending',
    );
    assert.equal(
      (await get('cardio', 'view=reviewed&limit=100')).some((r) => r.orderId === a.order.id),
      false,
    );
    // other ordering departments / facilities / tenants see none of it
    for (const who of ['docGen', 'docB'])
      assert.equal(
        (await get(who, 'view=ready&limit=100')).some((r) => r.orderId === a.order.id),
        false,
        who,
      );
    // the filters
    assert.ok(
      (await get('cardio', `view=ready&mine=true&type=laboratory&patientId=${a.v.patient.id}`))
        .length === 1,
    );
    assert.equal(
      (await get('cardio', `view=ready&type=radiology&patientId=${a.v.patient.id}`)).length,
      0,
    );
    assert.equal((await c.cardio.get(`${API}/diagnostics/results?view=bogus`)).status, 422);
    for (const who of ['front', 'labTech', 'radTech', 'patientUser'])
      assert.equal((await c[who].get(`${API}/diagnostics/results`)).status, 403, who);
    const sum = (await c.cardio.get(`${API}/diagnostics/results/summary?mine=true`)).body.data;
    for (const k of [
      'pending',
      'awaitingReview',
      'abnormalUnreviewed',
      'critical',
      'reviewedLast24h',
    ])
      assert.equal(typeof sum[k], 'number', k);
    assert.ok(sum.awaitingReview >= 1 && sum.pending >= 1 && sum.abnormalUnreviewed >= 1);
  });

  test('a clinician reviews a verified result at its version; idempotent; recorded; the inbox moves it', async () => {
    const { v, order, item, result } = await verifiedCbc();
    assert.equal((await review(c.cardio, 'lab_result', result.id)).status, 200);
    const again = await review(c.cardio, 'lab_result', result.id);
    assert.equal(again.body.data.alreadyReviewed, true);
    assert.equal(await DiagnosticReview.countDocuments({ subjectId: result.id }), 1);
    assert.equal((await DiagnosticOrderItem.findById(item.id)).reviewStatus, 'reviewed');
    assert.equal(
      await PatientTimelineEvent.countDocuments({
        patientId: v.patient.id,
        type: 'diagnostic.result.reviewed',
      }),
      1,
    );
    assert.equal((await auditRows('DIAGNOSTIC_RESULT_REVIEWED', result.id)).length, 1);
    const ready = (await c.cardio.get(`${API}/diagnostics/results?view=ready&limit=100`)).body.data;
    assert.equal(
      ready.some((r) => r.orderId === order.id),
      false,
    );
    const done = (
      await c.cardio.get(`${API}/diagnostics/results?view=reviewed&limit=100`)
    ).body.data.find((r) => r.orderId === order.id);
    assert.equal(done.reviewedBy.displayName.length > 0, true);
    const detail = (await c.cardio.get(`${API}/diagnostics/orders/${order.id}`)).body.data;
    assert.equal(detail.content.reviews.length, 1);
    // an amendment raises the version: it needs review again
    await c.labVerifier.post(w.resultUrl(order, item, '/amend'), {
      contentVersion: 1,
      rows: rows('10.0', '6.5'),
      reason: 'Re-measured',
    });
    assert.equal((await DiagnosticOrderItem.findById(item.id)).reviewStatus, 'pending');
    const stale = (await c.cardio.get(`${API}/diagnostics/results?view=ready&limit=100`)).body.data;
    assert.ok(
      stale.some((r) => r.orderId === order.id),
      'amended results are waiting for review again',
    );
    assert.equal((await review(c.cardio, 'lab_result', result.id)).status, 200);
    assert.equal(
      await DiagnosticReview.countDocuments({ subjectId: result.id }),
      2,
      'one review per version',
    );
  });

  test('who may review: the ordering department with the review permission; unverified results cannot be reviewed', async () => {
    const { result } = await verifiedCbc();
    assert.equal(
      (await review(c.docGen, 'lab_result', result.id)).status,
      404,
      'another ordering department',
    );
    assert.equal((await review(c.docB, 'lab_result', result.id)).status, 404);
    for (const who of ['labVerifier', 'labTech', 'front', 'nurse', 'patientUser'])
      assert.equal((await review(c[who], 'lab_result', result.id)).status, 403, who);
    assert.equal((await review(c.cardio, 'lab_result', '64b64b64b64b64b64b64b64b')).status, 404);
    assert.equal((await review(c.cardio, 'bogus', result.id)).status, 422);
    const v = await w.visit();
    const order = await w.placed(v, 'laboratory', ['CBC']);
    const sp = await w.collect(order, ['CBC']);
    await w.receive(sp);
    const submitted = await w.resultCbc(order, { verify: false });
    assert.equal(
      (await review(c.cardio, 'lab_result', submitted.id)).status,
      409,
      'submitted but unverified',
    );
    // radiology reports are reviewed the same way
    const rv = await w.visit();
    const ro = await w.placed(rv, 'radiology', ['CXR']);
    const { report } = await w.studyFlow(ro, 'CXR');
    assert.equal((await review(c.cardio, 'radiology_report', report.id)).status, 200);
    assert.equal((await DiagnosticReport.findById(report.id)).status, 'verified');
  });

  test('the ordering doctor is notified (generic text, no clinical content) and gets a realtime signal', async () => {
    const connect = async (client) => {
      const socket = io(app.base, {
        auth: { token: client.token },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { Origin: WEB_ORIGIN },
      });
      sockets.push(socket);
      await new Promise((resolve, reject) => {
        socket.once('connection.ready', resolve);
        socket.once('connect_error', reject);
      });
      return socket;
    };
    const sink = (socket, event) => {
      const got = [];
      socket.on(event, (p) => got.push(p));
      return got;
    };
    const [cardio, docGen, lab, labDept, labOther, labNorth, radTech, front, labVer] =
      await Promise.all(
        [
          'cardio',
          'docGen',
          'labTech',
          'labDept',
          'labOther',
          'labNorth',
          'radTech',
          'front',
          'labVerifier',
        ].map((k) => connect(c[k])),
      );
    const pull = (s, ev) => sink(s, ev);
    const ready = {
      cardio: pull(cardio, 'diagnostic.result.ready'),
      docGen: pull(docGen, 'diagnostic.result.ready'),
      front: pull(front, 'diagnostic.result.ready'),
    };
    const labs = {
      lab: pull(lab, 'laboratory.item.changed'),
      labDept: pull(labDept, 'laboratory.item.changed'),
      labOther: pull(labOther, 'laboratory.item.changed'),
      labNorth: pull(labNorth, 'laboratory.item.changed'),
      radTech: pull(radTech, 'laboratory.item.changed'),
      cardio: pull(cardio, 'laboratory.item.changed'),
      labVer: pull(labVer, 'laboratory.item.changed'),
    };
    const rad = {
      radTech: pull(radTech, 'radiology.study.changed'),
      lab: pull(lab, 'radiology.study.changed'),
      labOther: pull(labOther, 'radiology.study.changed'),
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    const v = await w.visit({ patientOverrides: { name: { first: 'Sigfirst', last: 'Siglast' } } });
    const order = await w.placed(v, 'laboratory', ['CBC'], {
      clinicalIndication: 'Secret indication text',
    });
    const sp = await w.collect(order, ['CBC']);
    await w.receive(sp);
    await w.resultCbc(order);
    await wait(400);
    assert.ok(
      labs.lab.length >= 3 && labs.labDept.length >= 3,
      'the performing department sees every step',
    );
    assert.equal(labs.labOther.length, 0, 'another department of the same facility');
    assert.equal(labs.labNorth.length, 0, 'another facility');
    assert.equal(labs.radTech.length, 0, 'radiology staff');
    assert.equal(labs.cardio.length, 0, 'doctors are told about RESULTS, not laboratory workflow');
    assert.equal(ready.cardio.length, 1);
    assert.equal(ready.docGen.length, 0, 'another ordering department');
    assert.equal(ready.front.length, 0);
    const payloads = JSON.stringify([...Object.values(labs), ...Object.values(ready)].flat());
    for (const secret of [
      'Sigfirst',
      'Siglast',
      v.patient.mrn,
      'Secret indication',
      'Haemoglobin',
      'CBC',
      'Complete blood',
      '14.2',
    ])
      assert.equal(payloads.includes(secret), false, secret);
    assert.deepEqual(Object.keys(ready.cardio[0]).sort(), [
      'at',
      'change',
      'facilityId',
      'itemId',
      'orderId',
      'type',
    ]);
    // radiology signals go to radiology staff only
    const rv = await w.visit();
    const ro = await w.placed(rv, 'radiology', ['CXR']);
    await w.studyFlow(ro, 'CXR', { report: false });
    await wait(300);
    assert.ok(rad.radTech.length >= 3);
    assert.equal(rad.lab.length, 0);
    assert.equal(rad.labOther.length, 0);
    // the inbox notification is generic
    const inbox = await Notification.find({
      userId: w.users.cardio._id,
      type: 'diagnostic.result_ready',
    }).lean();
    assert.ok(inbox.length >= 1);
    assert.equal(inbox[0].title, 'Laboratory results are ready');
    assert.match(inbox[0].body, /^Order DX-\d{6}$/);
    assert.equal(JSON.stringify(inbox).includes('Haemoglobin'), false);
    assert.equal(
      await Notification.countDocuments({
        userId: w.users.docGen._id,
        type: 'diagnostic.result_ready',
      }),
      0,
    );
    assert.equal(
      (await c.cardio.get(`${API}/notifications?limit=50`)).body.data.some(
        (n) => n.type === 'diagnostic.result_ready',
      ),
      true,
    );
  });
});

describe("a patient's diagnostics: the staff view", () => {
  test('orders, history and counts for the doctor; nothing for out-of-scope staff', async () => {
    const { v, order } = await verifiedCbc();
    const res = await c.cardio.get(`${API}/diagnostics/patients/${v.patient.id}`);
    assert.equal(res.status, 200, res.text);
    const d = res.body.data;
    assert.ok(d.orders.some((o) => o.id === order.id));
    assert.ok(d.history.some((h) => h.orderId === order.id && h.abnormal));
    assert.ok(d.counts.awaitingReview >= 1 && d.counts.abnormal >= 1);
    assert.equal(res.body.meta.pagination.total >= 1, true);
    assert.equal(
      (await c.docGen.get(`${API}/diagnostics/patients/${v.patient.id}`)).status,
      404,
      'another department cannot even tell the patient exists',
    );
    assert.equal((await c.docB.get(`${API}/diagnostics/patients/${v.patient.id}`)).status, 404);
    for (const who of ['front', 'labTech', 'patientUser'])
      assert.equal(
        (await c[who].get(`${API}/diagnostics/patients/${v.patient.id}`)).status,
        403,
        who,
      );
    assert.equal(
      (await c.cardio.get(`${API}/diagnostics/patients/${v.patient.id}?type=radiology`)).body.data
        .orders.length,
      0,
    );
    assert.equal((await c.cardio.get(`${API}/diagnostics/patients/not-an-id`)).status, 422);
  });
});

describe("the patient's own view", () => {
  const FORBIDDEN_KEYS = [
    'accession',
    'specimen',
    'technician',
    'enteredBy',
    'submittedBy',
    'verifiedBy',
    'reviewedBy',
    'rejection',
    'recollection',
    'audit',
    'performingDepartment',
    'revision',
    'organizationId',
    'facilityId',
    'clinicalIndication',
    'returnReason',
    'cancelReason',
  ];

  test('results are released after the clinician’s review by default; the DTO carries no internal data', async () => {
    const { v, order, result } = await verifiedCbc({ hb: '11.0' });
    await w.linkPatient(v.patient.id);
    const list = await c.patientUser.get(`${API}/me/diagnostics`);
    assert.equal(list.status, 200, list.text);
    const mine = list.body.data.find((o) => o.id === order.id);
    assert.equal(mine.type, 'laboratory');
    assert.equal(
      mine.items[0].status,
      'in_progress',
      'verified but not yet reviewed: still "in progress" for the patient',
    );
    assert.equal(mine.resultsReady, 0);
    const held = (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data;
    assert.equal(held.items[0].result, null);
    assert.equal(held.items[0].released, false);
    await review(c.cardio, 'lab_result', result.id);
    const open = (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data;
    assert.equal(open.items[0].status, 'results_ready');
    assert.equal(open.items[0].result.rows[0].value, '11.0');
    assert.equal(open.items[0].result.rows[0].outsideRange, true);
    assert.equal(
      open.items[0].result.rows[0].flag,
      'low',
      'a label and a symbol come from the flag, never colour alone',
    );
    assert.equal(
      (await c.patientUser.get(`${API}/me/diagnostics`)).body.data.find((o) => o.id === order.id)
        .resultsReady,
      1,
    );
    for (const body of [JSON.stringify(open), JSON.stringify(list.body.data)])
      for (const key of FORBIDDEN_KEYS)
        assert.equal(body.toLowerCase().includes(key.toLowerCase()), false, key);
    assert.equal(open.orderedBy.length > 0, true);
    // an amendment withdraws the result from the patient until it is reviewed again
    await c.labVerifier.post(w.resultUrl(order, w.itemByCode(order, 'CBC'), '/amend'), {
      contentVersion: 1,
      rows: rows('10.0', '6.5'),
      reason: 'Re-measured value',
    });
    assert.equal(
      (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data.items[0].result,
      null,
    );
  });

  test('the organization can release on verification instead; preparation instructions are shown while a test is ordered', async () => {
    const v = await w.visit();
    const order = await w.placed(v, 'laboratory', ['GLU', 'CULT'].slice(0, 1));
    await w.linkPatient(v.patient.id);
    const mine = (await c.patientUser.get(`${API}/me/diagnostics`)).body.data.find(
      (o) => o.id === order.id,
    );
    assert.equal(mine.needsPreparation, true);
    assert.equal(mine.items[0].fastingRequired, true);
    assert.equal(mine.items[0].fastingHours, 8);
    assert.equal(mine.items[0].status, 'ordered');
    // flip the policy for this organization and verify a second result
    assert.equal(
      (
        await c.adminA.put(`${API}/settings/diagnostics.patient_release`, {
          organizationId: ids.orgA,
          value: 'on_verification',
        })
      ).status,
      200,
    );
    const b = await verifiedCbc({ hb: '14.0' });
    await w.linkPatient(b.v.patient.id);
    const open = (await c.patientUser.get(`${API}/me/diagnostics/${b.order.id}`)).body.data;
    assert.equal(open.items[0].status, 'results_ready', 'released without waiting for a review');
    assert.equal(
      (
        await c.adminA.put(`${API}/settings/diagnostics.patient_release`, {
          organizationId: ids.orgA,
          value: 'someday',
        })
      ).status,
      422,
    );
    await c.adminA.delete(`${API}/settings/diagnostics.patient_release?organizationId=${ids.orgA}`);
  });

  test('radiology: the verified report is released after review; the study date and impression come through', async () => {
    const v = await w.visit();
    const order = await w.placed(v, 'radiology', ['CXR']);
    await w.linkPatient(v.patient.id);
    const early = (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data;
    assert.equal(early.items[0].status, 'ordered');
    const { study, report } = await w.studyFlow(order, 'CXR');
    const scheduled = (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data
      .items[0];
    assert.equal(scheduled.report, null);
    assert.equal(scheduled.status, 'in_progress');
    await review(c.cardio, 'radiology_report', report.id);
    const open = (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data.items[0];
    assert.equal(open.status, 'results_ready');
    assert.match(open.report.impression, /Normal chest/);
    assert.equal(open.report.modality, 'X-Ray');
    assert.equal(JSON.stringify(open).includes(study.accessionNumber), false);
  });

  test('ownership: a patient sees only their own orders; a cancelled order disappears; unlinked or foreign accounts see nothing', async () => {
    const mineV = await w.visit();
    const mine = await w.placed(mineV, 'laboratory', ['CBC']);
    const theirV = await w.visit();
    const theirs = await w.placed(theirV, 'laboratory', ['CBC']);
    await w.linkPatient(mineV.patient.id);
    const list = (await c.patientUser.get(`${API}/me/diagnostics?limit=30`)).body.data;
    assert.ok(list.some((o) => o.id === mine.id));
    assert.equal(
      list.some((o) => o.id === theirs.id),
      false,
    );
    assert.equal(
      (await c.patientUser.get(`${API}/me/diagnostics/${theirs.id}`)).status,
      404,
      'another patient’s order id is simply not found',
    );
    assert.equal((await c.patientUser.get(`${API}/me/diagnostics/not-an-id`)).status, 422);
    await mineV.client.post(`${API}/diagnostics/orders/${mine.id}/cancel`, {
      reason: 'Ordered by mistake',
    });
    assert.equal((await c.patientUser.get(`${API}/me/diagnostics/${mine.id}`)).status, 404);
    assert.equal(
      (await c.patientUser.get(`${API}/me/diagnostics?limit=30`)).body.data.some(
        (o) => o.id === mine.id,
      ),
      false,
    );
    // staff roles cannot use the patient endpoints
    for (const who of ['cardio', 'front', 'labTech', 'adminA'])
      assert.equal((await c[who].get(`${API}/me/diagnostics`)).status, 403, who);
    // the patient cannot reach any staff endpoint
    for (const path of [
      `/diagnostics/orders/${theirs.id}`,
      '/diagnostics/catalog',
      '/laboratory/orders',
      '/radiology/studies',
      '/diagnostics/results',
      `/diagnostics/patients/${mineV.patient.id}`,
    ])
      assert.equal((await c.patientUser.get(`${API}${path}`)).status, 403, path);
  });
});

describe('attachments (private object storage)', () => {
  const upload = (
    client,
    order,
    { name = 'instrument-printout.pdf', bytes = pdfBytes(), type = 'application/pdf', q = '' } = {},
  ) =>
    client.request(
      'POST',
      `${API}/diagnostics/orders/${order.id}/attachments?filename=${encodeURIComponent(name)}${q}`,
      { raw: bytes, headers: { 'Content-Type': type } },
    );

  test('upload, list, signed URL, delete — authorized, audited, generic object keys', async () => {
    const { v, order } = await verifiedCbc();
    const up = await upload(c.labTech, order, {
      name: `${v.patient.mrn} Jane Doe scan.pdf`,
      q: '&title=Analyser%20printout',
    });
    assert.equal(up.status, 201, up.text);
    const att = up.body.data;
    assert.equal(att.patientVisible, false);
    const stored = await DiagnosticAttachment.findById(att.id).lean();
    assert.match(
      stored.objectKey,
      /^hospitals\/[a-f0-9]{24}\/patients\/[a-f0-9]{24}\/diagnostics\/[a-f0-9]{24}\/[0-9a-f-]{36}-attachment\.pdf$/,
    );
    assert.equal(stored.objectKey.includes('Jane'), false, 'no patient name in the object key');
    assert.equal(JSON.stringify(att).includes('hospitals/'), false, 'the key is never returned');
    const list = (await c.labTech.get(`${API}/diagnostics/orders/${order.id}/attachments`)).body
      .data;
    assert.equal(list.length, 1);
    // the ordering doctor sees it only because the order is completed
    assert.equal(
      (await c.cardio.get(`${API}/diagnostics/orders/${order.id}/attachments`)).status,
      200,
    );
    const url = await c.cardio.get(
      `${API}/diagnostics/orders/${order.id}/attachments/${att.id}/url`,
    );
    assert.equal(url.status, 200, url.text);
    assert.ok(url.body.data.url && url.body.data.expiresAt);
    assert.equal(url.body.data.url.includes('Jane'), false);
    assert.equal((await auditRows('DIAGNOSTIC_ATTACHMENT_ACCESSED')).length >= 1, true);
    assert.equal((await auditRows('DIAGNOSTIC_ATTACHMENT_UPLOADED', att.id)).length, 1);
    // nobody outside the two sides
    for (const who of ['docGen', 'labOther', 'labNorth', 'radTech', 'front', 'docB'])
      assert.ok(
        [403, 404].includes(
          (await c[who].get(`${API}/diagnostics/orders/${order.id}/attachments/${att.id}/url`))
            .status,
        ),
        who,
      );
    assert.equal(
      (await c.docGen.get(`${API}/diagnostics/orders/${order.id}/attachments/${att.id}/url`))
        .status,
      404,
    );
    // delete: needs a reason; the uploader or a verifier
    assert.equal(
      (
        await c.labTech2.delete(`${API}/diagnostics/orders/${order.id}/attachments/${att.id}`, {
          body: { reason: 'wrong file' },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await c.labTech.delete(`${API}/diagnostics/orders/${order.id}/attachments/${att.id}`, {
          body: { reason: 'x' },
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await c.labTech.delete(`${API}/diagnostics/orders/${order.id}/attachments/${att.id}`, {
          body: { reason: 'Uploaded to the wrong order' },
        })
      ).status,
      204,
    );
    assert.equal(
      (await c.labTech.get(`${API}/diagnostics/orders/${order.id}/attachments`)).body.data.length,
      0,
    );
    assert.equal((await auditRows('DIAGNOSTIC_ATTACHMENT_DELETED', att.id)).length, 1);
  });

  test('file validation and permissions; working documents are hidden from the ordering doctor until something is completed', async () => {
    const v = await w.visit();
    const order = await w.placed(v, 'laboratory', ['CBC']);
    assert.equal(
      (
        await upload(c.labTech, order, {
          name: 'setup.exe',
          bytes: Buffer.from('MZ binary'),
          type: 'application/x-msdownload',
        })
      ).status,
      415,
    );
    assert.equal(
      (
        await upload(c.labTech, order, {
          name: 'fake.pdf',
          bytes: Buffer.from('not a pdf at all, just text'),
          type: 'application/pdf',
        })
      ).status >= 400,
      true,
    );
    assert.equal(
      (
        await c.labTech.request(
          'POST',
          `${API}/diagnostics/orders/${order.id}/attachments?filename=x.pdf`,
          { raw: Buffer.alloc(0), headers: { 'Content-Type': 'application/pdf' } },
        )
      ).status,
      422,
    );
    for (const who of ['cardio', 'front', 'radTech', 'nobody'])
      assert.equal((await upload(c[who], order)).status, 403, who);
    assert.equal(
      (await upload(c.labOther, order)).status,
      404,
      'a technician of another department cannot even see the order',
    );
    const up = await upload(c.labTech, order);
    assert.equal(up.status, 201, up.text);
    assert.equal(
      (await c.cardio.get(`${API}/diagnostics/orders/${order.id}/attachments`)).status,
      404,
      'unfinished work: working documents are not the ordering doctor’s',
    );
    assert.equal(
      (await c.cardio.get(`${API}/diagnostics/orders/${order.id}`)).body.data.attachments.length,
      0,
    );
    assert.equal(
      (await c.labTech.get(`${API}/diagnostics/orders/${order.id}`)).body.data.attachments.length,
      1,
    );
    // an investigation of a different order cannot be referenced
    const other = await w.placed(await w.visit(), 'laboratory', ['CBC']);
    assert.equal(
      (await upload(c.labTech, order, { q: `&itemId=${w.itemByCode(other, 'CBC').id}` })).status,
      422,
    );
  });

  test('releasing a document to the patient needs a verifier, and the document is served only after results are released', async () => {
    const { v, order, result } = await verifiedCbc();
    await w.linkPatient(v.patient.id);
    assert.equal(
      (await upload(c.labTech, order, { q: '&patientVisible=true' })).status,
      403,
      'a technician cannot release documents',
    );
    const up = await upload(c.labVerifier, order, {
      name: 'summary.pdf',
      q: '&patientVisible=true',
    });
    assert.equal(
      up.status,
      403,
      'a verifier holds no result.write permission either; they upload through a role that does both',
    );
    const both = await w.custom(
      'labReleaser',
      'labreleaser@a.example',
      ['patient.read', 'lab.read', 'lab.result.write', 'lab.result.verify'],
      { organizationId: ids.orgA, facilityIds: [ids.mainA] },
    );
    void both;
    const released = await upload(c.labReleaser, order, {
      name: 'summary.pdf',
      q: '&patientVisible=true',
    });
    assert.equal(released.status, 201, released.text);
    const attId = released.body.data.id;
    const patientUrl = `${API}/me/diagnostics/${order.id}/documents/${attId}/url`;
    assert.equal(
      (await c.patientUser.get(patientUrl)).status,
      404,
      'results not released yet (no clinician review)',
    );
    await review(c.cardio, 'lab_result', result.id);
    const ok = await c.patientUser.get(patientUrl);
    assert.equal(ok.status, 200, ok.text);
    assert.ok(ok.body.data.url);
    const detail = (await c.patientUser.get(`${API}/me/diagnostics/${order.id}`)).body.data;
    assert.equal(detail.attachments.length, 1);
    assert.equal(JSON.stringify(detail.attachments).includes('hospitals/'), false);
    const via = (await auditRows('DIAGNOSTIC_ATTACHMENT_ACCESSED', attId)).at(-1);
    assert.equal(via.metadata.via, 'patient');
    // a staff-only document is never reachable by the patient
    const staffOnly = await upload(c.labTech, order, { name: 'internal.pdf' });
    assert.equal(
      (
        await c.patientUser.get(
          `${API}/me/diagnostics/${order.id}/documents/${staffOnly.body.data.id}/url`,
        )
      ).status,
      404,
    );
  });
});

describe('patient merge and integrity helpers', () => {
  test('a merge re-points every diagnostics collection, including the append-only version history', async () => {
    const a = await verifiedCbc();
    const b = await w.visit();
    const { container } = app;
    await container.db.withTransaction((session) =>
      container.diagnosticOrders.repoint(session, a.v.patient.id, b.patient.id),
    );
    assert.equal(
      (await DiagnosticOrder.findById(a.order.id).lean()).patientId.toString(),
      b.patient.id,
    );
    assert.equal(
      (await LabResult.findOne({ itemId: a.item.id }).lean()).patientId.toString(),
      b.patient.id,
    );
    const res = await LabResult.findOne({ itemId: a.item.id }).lean();
    const version = await DiagnosticVersion.findOne({ subjectId: res._id }).lean();
    assert.equal(version.patientId.toString(), b.patient.id);
    assert.equal(await RadiologyStudy.countDocuments({ patientId: a.v.patient.id }), 0);
    void codes;
  });
});
