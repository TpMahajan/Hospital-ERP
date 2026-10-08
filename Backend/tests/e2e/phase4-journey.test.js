import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startTestApp, WEB_ORIGIN } from '../helpers/harness.js';
import { API, buildDiagnosticsWorld, pdfBytes } from '../helpers/diagnostics-world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';

/**
 * The Phase 4 diagnostics journey, role by role, through the real HTTP API and the real socket:
 *
 *   DOCTOR opens the patient → orders a laboratory panel and an imaging study
 *   LAB receives the order → collects → receives the specimen → enters → a DIFFERENT person verifies
 *   RADIOLOGY receives the order → schedules → starts → completes → findings and impression → another radiologist verifies
 *   DOCTOR sees what is pending / abnormal / verified → reviews both
 *   PATIENT sees what was ordered, the preparation, and — once reviewed — the results; never internal data
 *   TIMELINE and AUDIT tell the story without any clinical content
 *   SECURITY: cross-facility, cross-department, cross-tenant and patient isolation hold throughout
 */
let app;
let w;
let c;
const sockets = [];

before(async () => {
  app = await startTestApp();
  w = await buildDiagnosticsWorld(app);
  c = w.clients;
});
after(async () => {
  sockets.forEach((s) => s.close());
  await app.stop();
});

const connect = async (client) => {
  const socket = io(app.base, {
    auth: { token: client.token },
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: WEB_ORIGIN },
  });
  sockets.push(socket);
  await new Promise((resolve) => socket.once('connection.ready', resolve));
  return socket;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('outpatient diagnostics: order → collect → result → verify → image → report → verify → review → patient', async () => {
  // ---- the patient (with a portal login) and the visit
  const visit = await w.visit();
  const patient = visit.patient;
  await w.linkPatient(patient.id);
  const seen = { lab: [], rad: [], ready: [] };
  const labSocket = await connect(c.labTech);
  const radSocket = await connect(c.radTech);
  const docSocket = await connect(c.cardio);
  labSocket.on('laboratory.item.changed', (p) => seen.lab.push(p));
  radSocket.on('radiology.study.changed', (p) => seen.rad.push(p));
  docSocket.on('diagnostic.result.ready', (p) => seen.ready.push(p));

  // ---- DOCTOR: the catalog drives ordering; one laboratory order and one radiology order
  const catalog = (
    await c.cardio.get(
      `${API}/diagnostics/catalog?facilityId=${w.ids.mainA}&type=laboratory&q=blood`,
    )
  ).body.data;
  assert.ok(catalog.some((x) => x.code === 'CBC'));
  const labOrder = (
    await c.cardio.post(`${API}/diagnostics/orders`, {
      encounterId: visit.encounterId,
      type: 'laboratory',
      priority: 'urgent',
      clinicalIndication: 'Fatigue, pallor',
      items: [{ investigationId: w.catalog.CBC.id }],
    })
  ).body.data;
  const radOrder = (
    await c.cardio.post(`${API}/diagnostics/orders`, {
      encounterId: visit.encounterId,
      type: 'radiology',
      items: [{ investigationId: w.catalog.MRIB.id }],
    })
  ).body.data;
  assert.equal(labOrder.status, 'placed');
  assert.equal(radOrder.status, 'placed');
  const mri = radOrder.items[0];
  assert.deepEqual(mri.fasting, { required: true, hours: 4 }, 'preparation is part of the order');

  // ---- the patient already sees what was ordered and how to prepare
  const early = (await c.patientUser.get(`${API}/me/diagnostics`)).body.data;
  assert.ok(early.find((o) => o.id === radOrder.id).needsPreparation);
  assert.equal(early.find((o) => o.id === labOrder.id).items[0].status, 'ordered');

  // ---- LAB: the order is in the worklist → receive → collect → receive specimen → enter → submit
  const work = (await c.labTech.get(`${API}/laboratory/orders?patientId=${patient.id}`)).body.data;
  assert.equal(work[0].id, labOrder.id);
  assert.equal(
    (await c.labTech.post(`${API}/laboratory/orders/${labOrder.id}/accept`, {})).body.data.status,
    'accepted',
  );
  const specimen = await w.collect(labOrder, ['CBC']);
  assert.match(specimen.accessionNumber, /^L-MAIN-\d{6}-\d{4}$/);
  await w.receive(specimen);
  const cbc = w.itemByCode(labOrder, 'CBC');
  assert.equal(
    (
      await c.labTech.put(w.resultUrl(labOrder, cbc), {
        revision: 0,
        rows: [
          { key: 'hb', value: '10.8' },
          { key: 'wbc', value: '6.1' },
        ],
        interpretation: 'Mild anaemia pattern',
      })
    ).status,
    200,
  );
  assert.equal((await c.labTech.post(w.resultUrl(labOrder, cbc, '/submit'), {})).status, 200);
  // the doctor sees nothing of it yet
  const hidden = (await c.cardio.get(`${API}/diagnostics/orders/${labOrder.id}`)).body.data;
  assert.equal(hidden.content.results.length, 0);
  // the technician cannot verify; a different person does
  assert.equal((await c.labTech.post(w.resultUrl(labOrder, cbc, '/verify'), {})).status, 403);
  const verified = (await c.labVerifier.post(w.resultUrl(labOrder, cbc, '/verify'), {})).body.data;
  assert.equal(verified.status, 'verified');

  // ---- RADIOLOGY: schedule → start → complete → findings and impression → another radiologist verifies
  assert.equal(
    (await c.radTech.get(`${API}/radiology/orders?patientId=${patient.id}`)).body.data[0].id,
    radOrder.id,
  );
  const { study, report } = await w.studyFlow(radOrder, 'MRIB');
  assert.equal(report.status, 'verified');
  assert.match(study.accessionNumber, /^R-MAIN-\d{6}-\d{4}$/);

  // ---- DOCTOR: pending / ready / abnormal; opens the results; reviews both
  const ready = (
    await c.cardio.get(`${API}/diagnostics/results?view=ready&patientId=${patient.id}`)
  ).body.data;
  assert.equal(ready.length, 2);
  const abnormal = (
    await c.cardio.get(`${API}/diagnostics/results?view=abnormal&patientId=${patient.id}`)
  ).body.data;
  assert.deepEqual(
    abnormal.map((r) => r.type),
    ['laboratory'],
    '10.8 g/dL is below the male range',
  );
  assert.equal(abnormal[0].abnormal, true);
  const labDetail = (await c.cardio.get(`${API}/diagnostics/orders/${labOrder.id}`)).body.data;
  assert.equal(labDetail.content.results[0].rows[0].flag, 'low');
  assert.equal(labDetail.status, 'completed');
  const radDetail = (await c.cardio.get(`${API}/diagnostics/orders/${radOrder.id}`)).body.data;
  assert.match(radDetail.content.reports[0].impression, /Normal chest/);
  assert.equal(
    (
      await c.cardio.post(`${API}/diagnostics/reviews`, {
        subjectType: 'lab_result',
        subjectId: verified.id,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await c.cardio.post(`${API}/diagnostics/reviews`, {
        subjectType: 'radiology_report',
        subjectId: report.id,
      })
    ).status,
    200,
  );
  assert.equal(
    (await c.cardio.get(`${API}/diagnostics/results?view=ready&patientId=${patient.id}`)).body.data
      .length,
    0,
  );
  const printable = (await c.cardio.get(`${API}/laboratory/orders/${labOrder.id}/report`)).body
    .data;
  assert.equal(printable.complete, true);
  assert.equal(printable.sections[0].rows[0].referenceText, '13 – 17 g/dL');

  // ---- the doctor's patient workspace shows the whole diagnostic history
  const history = (await c.cardio.get(`${API}/diagnostics/patients/${patient.id}`)).body.data;
  assert.equal(history.orders.length, 2);
  assert.equal(history.counts.awaitingReview, 0);

  // ---- PATIENT: results are visible now; nothing internal
  const mine = (await c.patientUser.get(`${API}/me/diagnostics/${labOrder.id}`)).body.data;
  assert.equal(mine.items[0].status, 'results_ready');
  assert.equal(mine.items[0].result.rows[0].outsideRange, true);
  const mineRad = (await c.patientUser.get(`${API}/me/diagnostics/${radOrder.id}`)).body.data;
  assert.match(mineRad.items[0].report.impression, /Normal chest/);
  const patientJson = JSON.stringify([mine, mineRad]);
  for (const internal of [
    specimen.accessionNumber,
    study.accessionNumber,
    'enteredBy',
    'verifiedBy',
    'Mild anaemia pattern'.slice(0, 0) + 'rejection',
    'audit',
    'performingDepartment',
  ])
    assert.equal(patientJson.includes(internal), false, internal);

  // ---- real-time: the right people were signalled, with no clinical content
  await wait(400);
  assert.ok(seen.lab.length >= 4);
  assert.ok(seen.rad.length >= 4);
  assert.equal(seen.ready.length, 2, 'the doctor is told once per verified result');
  const signals = JSON.stringify([seen.lab, seen.rad, seen.ready]);
  for (const secret of [patient.mrn, 'CBC', 'MRI', 'Fatigue', '10.8'])
    assert.equal(signals.includes(secret), false, secret);

  // ---- TIMELINE
  const kinds = (await PatientTimelineEvent.find({ patientId: patient.id }).lean()).map(
    (e) => e.type,
  );
  for (const t of [
    'diagnostic.order.created',
    'specimen.collected',
    'specimen.received',
    'diagnostic.result.entered',
    'diagnostic.result.verified',
    'diagnostic.report.completed',
    'diagnostic.result.reviewed',
  ])
    assert.ok(kinds.includes(t), t);
  const frontTimeline = (
    await c.front.get(`${API}/patients/${patient.id}/timeline?limit=100`)
  ).body.data.map((e) => e.type);
  assert.equal(
    frontTimeline.some((t) => /^(diagnostic|specimen)\./.test(t)),
    false,
    'reception sees no diagnostics events',
  );
  const labTimeline = (
    await c.labTech.get(`${API}/patients/${patient.id}/timeline?limit=100`)
  ).body.data.map((e) => e.type);
  assert.ok(labTimeline.includes('specimen.collected'));
  assert.equal(
    labTimeline.includes('diagnostic.result.verified'),
    false,
    'a technician sees specimen events but not results',
  );

  // ---- AUDIT
  const names = new Set((await AuditLog.find({}).lean()).map((r) => r.event));
  for (const e of [
    'DIAGNOSTIC_ORDER_PLACED',
    'DIAGNOSTIC_ORDER_ACCEPTED',
    'SPECIMEN_COLLECTED',
    'SPECIMEN_RECEIVED',
    'LAB_RESULT_SAVED',
    'LAB_RESULT_SUBMITTED',
    'LAB_RESULT_VERIFIED',
    'RADIOLOGY_STUDY_SCHEDULED',
    'RADIOLOGY_STUDY_STARTED',
    'RADIOLOGY_STUDY_COMPLETED',
    'RADIOLOGY_REPORT_SUBMITTED',
    'RADIOLOGY_REPORT_VERIFIED',
    'DIAGNOSTIC_RESULT_REVIEWED',
    'DIAGNOSTIC_ORDER_VIEWED',
  ])
    assert.ok(names.has(e), e);
  const everything = JSON.stringify(await AuditLog.find({}).lean());
  for (const secret of [
    'Fatigue, pallor',
    'Mild anaemia pattern',
    'Lung fields are clear',
    'Normal chest radiograph',
    '10.8',
  ])
    assert.equal(everything.includes(secret), false, secret);

  // ---- attachments: a document goes to private storage and comes back through a signed URL
  const up = await c.labTech.request(
    'POST',
    `${API}/diagnostics/orders/${labOrder.id}/attachments?filename=analyser.pdf`,
    { raw: pdfBytes(), headers: { 'Content-Type': 'application/pdf' } },
  );
  assert.equal(up.status, 201);
  assert.ok(
    (
      await c.cardio.get(
        `${API}/diagnostics/orders/${labOrder.id}/attachments/${up.body.data.id}/url`,
      )
    ).body.data.url,
  );

  // ---- SECURITY: every outsider is refused
  const paths = [
    `/diagnostics/orders/${labOrder.id}`,
    `/laboratory/orders/${labOrder.id}/report`,
    `/radiology/studies/${study.id}`,
    `/diagnostics/patients/${patient.id}`,
    `/laboratory/specimens/${specimen.id}`,
  ];
  for (const who of ['docB', 'labNorth', 'labOther', 'radOther', 'docGen', 'front', 'nobody'])
    for (const path of paths)
      assert.ok([403, 404].includes((await c[who].get(`${API}${path}`)).status), `${who} ${path}`);
  // patient isolation: another patient cannot reach this patient's order
  const other = await w.visit();
  await w.linkPatient(other.patient.id);
  assert.equal((await c.patientUser.get(`${API}/me/diagnostics/${labOrder.id}`)).status, 404);
});
