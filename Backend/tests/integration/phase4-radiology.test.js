import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, buildDiagnosticsWorld } from '../helpers/diagnostics-world.js';
import { codes } from '../helpers/clinical-world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import {
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticReport,
  DiagnosticVersion,
  RadiologyStudy,
} from '../../src/modules/diagnostics/diagnostics.models.js';

let app;
let w;
let c;

before(async () => {
  app = await startTestApp();
  w = await buildDiagnosticsWorld(app);
  c = w.clients;
});
after(() => app.stop());

const soon = (mins = 60) => new Date(Date.now() + mins * 60_000).toISOString();
async function radOrder(codesList = ['CXR'], extra) {
  const v = await w.visit();
  const order = await w.placed(v, 'radiology', codesList, extra);
  return { v, order };
}
const schedule = (order, item, body = {}, by = 'radTech') =>
  c[by].post(`${API}/radiology/orders/${order.id}/items/${item.id}/schedule`, {
    scheduledStart: soon(),
    durationMinutes: 30,
    ...body,
  });
const studyUrl = (study, sub = '') => `${API}/radiology/studies/${study.id}${sub}`;

describe('scheduling', () => {
  test('a technician schedules a study: accession number, modality, defaults from the catalog, order status', async () => {
    const { v, order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const res = await schedule(order, item, {
      room: 'X-Ray 1',
      laterality: 'not_applicable',
      technicianId: String(w.users.radTech._id),
    });
    assert.equal(res.status, 201, res.text);
    const s = res.body.data;
    assert.match(s.accessionNumber, /^R-MAIN-\d{6}-\d{4}$/);
    assert.equal(s.modality, 'xray');
    assert.equal(s.modalityLabel, 'X-Ray');
    assert.equal(s.bodyPart, 'Chest', 'defaults to the catalog’s body part');
    assert.equal(s.status, 'scheduled');
    assert.equal(s.reportStatus, 'none');
    assert.equal(s.external.pacsRef, null, 'PACS references exist as an extension point only');
    assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'scheduled');
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'scheduled');
    assert.equal(s.patient.mrn, v.patient.mrn);
  });

  test('validation and permissions', async () => {
    const { order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const bad = (body) => schedule(order, item, body);
    assert.equal(
      (await bad({ scheduledStart: new Date(Date.now() - 3 * 3600_000).toISOString() })).status,
      422,
      'past',
    );
    assert.equal((await bad({ scheduledStart: 'tomorrow' })).status, 422);
    assert.equal((await bad({ durationMinutes: 1 })).status, 422);
    assert.equal((await bad({ technicianId: '64b64b64b64b64b64b64b64b' })).status, 422);
    assert.equal((await bad({ status: 'completed' })).status, 422);
    for (const [who, status] of [
      ['cardio', 403],
      ['labTech', 403],
      ['radiologist', 403],
      ['front', 403],
      ['radOther', 404],
      ['labNorth', 403],
    ])
      assert.equal((await schedule(order, item, {}, who)).status, status, who);
    // lab orders cannot be scheduled as studies
    const v = await w.visit();
    const lab = await w.placed(v, 'laboratory', ['CBC']);
    assert.equal((await schedule(lab, w.itemByCode(lab, 'CBC'))).status, 404);
  });

  test('one live study per investigation, even when two technicians schedule at once', async () => {
    const { order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const results = await Promise.all([
      schedule(order, item, { room: 'A' }),
      schedule(order, item, { room: 'B' }, 'radTech'),
      schedule(order, item),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409, 409], statuses.join());
    assert.equal(await RadiologyStudy.countDocuments({ itemId: item.id }), 1);
    assert.equal((await schedule(order, item)).status, 409, 'and not again afterwards');
  });

  test('a room cannot be double-booked; a free room or a different time works; reschedule respects it', async () => {
    const a = await radOrder(['CXR']);
    const b = await radOrder(['CXR']);
    const start = soon(180);
    assert.equal(
      (
        await schedule(a.order, w.itemByCode(a.order, 'CXR'), {
          scheduledStart: start,
          durationMinutes: 30,
          room: 'CT-room',
        })
      ).status,
      201,
    );
    const clash = await schedule(b.order, w.itemByCode(b.order, 'CXR'), {
      scheduledStart: new Date(new Date(start).getTime() + 10 * 60_000).toISOString(),
      room: 'CT-room',
    });
    assert.equal(clash.status, 409);
    assert.ok(codes(clash).includes('room_busy'));
    assert.equal(
      (
        await schedule(b.order, w.itemByCode(b.order, 'CXR'), {
          scheduledStart: start,
          room: 'Other-room',
        })
      ).status,
      201,
    );
    const study = (await c.radTech.get(`${API}/radiology/studies?patientId=${b.v.patient.id}`)).body
      .data[0];
    const move = await c.radTech.post(studyUrl(study, '/reschedule'), {
      scheduledStart: start,
      room: 'CT-room',
    });
    assert.equal(move.status, 409, 'moving into an occupied room is refused too');
    const ok = await c.radTech.post(studyUrl(study, '/reschedule'), { scheduledStart: soon(400) });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(
      (await c.radiologist.post(studyUrl(study, '/reschedule'), { scheduledStart: soon(500) }))
        .status,
      403,
    );
    // concurrent bookings of one room and time: one wins
    const x = await radOrder(['CXR']);
    const y = await radOrder(['CXR']);
    const t = soon(600);
    const both = await Promise.all([
      schedule(x.order, w.itemByCode(x.order, 'CXR'), { scheduledStart: t, room: 'Race-room' }),
      schedule(y.order, w.itemByCode(y.order, 'CXR'), { scheduledStart: t, room: 'Race-room' }),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  });
});

describe('the study lifecycle', () => {
  test('start → complete moves the investigation to "waiting for the report"; steps cannot be skipped', async () => {
    const { order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const study = (await schedule(order, item)).body.data;
    assert.equal(
      (await c.radTech.post(studyUrl(study, '/complete'), {})).status,
      409,
      'not started',
    );
    assert.equal(
      (await c.radiologist.post(studyUrl(study, '/start'), {})).status,
      200,
      'radiologists hold study.write too',
    );
    assert.equal((await c.radTech.post(studyUrl(study, '/start'), {})).status, 409);
    assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'in_progress');
    const done = await c.radTech.post(studyUrl(study, '/complete'), {
      notes: 'Patient moved slightly',
    });
    assert.equal(done.status, 200, done.text);
    assert.equal(done.body.data.status, 'completed');
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'result_pending');
    assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'result_pending');
    assert.equal((await c.radOther.post(studyUrl(study, '/start'), {})).status, 404);
    assert.equal((await c.cardio.post(studyUrl(study, '/start'), {})).status, 403);
    for (const ev of [
      'RADIOLOGY_STUDY_SCHEDULED',
      'RADIOLOGY_STUDY_STARTED',
      'RADIOLOGY_STUDY_COMPLETED',
    ])
      assert.equal((await auditRows(ev, study.id)).length, 1, ev);
    assert.equal(
      JSON.stringify(await auditRows('RADIOLOGY_STUDY_COMPLETED', study.id)).includes(
        'moved slightly',
      ),
      false,
    );
  });

  test('cancelling a study returns the investigation to the queue so it can be scheduled again; doctors cancel only unstarted orders', async () => {
    const { v, order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const study = (await schedule(order, item)).body.data;
    assert.equal((await c.radTech.post(studyUrl(study, '/cancel'), {})).status, 422);
    const res = await c.radTech.post(studyUrl(study, '/cancel'), {
      reason: 'Patient asked to postpone',
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'cancelled');
    const it = await DiagnosticOrderItem.findById(item.id).lean();
    assert.equal(it.status, 'placed');
    assert.equal(it.studyId, undefined);
    assert.equal((await schedule(order, item)).status, 201, 're-scheduling creates a new study');
    // the doctor can still cancel the order while only scheduled; the scheduled study is cancelled with it
    const cancel = await v.client.post(`${API}/diagnostics/orders/${order.id}/cancel`, {
      reason: 'No longer needed',
    });
    assert.equal(cancel.status, 200, cancel.text);
    assert.equal(
      (await RadiologyStudy.find({ orderId: order.id }).lean()).every(
        (s) => s.status === 'cancelled',
      ),
      true,
    );
  });
});

describe('reporting and verification', () => {
  async function completedStudy() {
    const { v, order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const { study } = await w.studyFlow(order, 'CXR', { report: false });
    return { v, order, item, study };
  }
  const draft = {
    revision: 0,
    technique: 'PA view',
    findings: 'Clear lung fields.',
    impression: 'Normal.',
  };

  test('only a completed study can be reported; reporting is by radiology.report.write, verifying is separate', async () => {
    const { order } = await radOrder(['CXR']);
    const item = w.itemByCode(order, 'CXR');
    const study = (await schedule(order, item)).body.data;
    assert.equal(
      (await c.radiologist.put(studyUrl(study, '/report'), draft)).status,
      409,
      'not completed yet',
    );
    await c.radTech.post(studyUrl(study, '/start'), {});
    await c.radTech.post(studyUrl(study, '/complete'), {});
    for (const who of ['radTech', 'cardio', 'labTech', 'front'])
      assert.equal(
        (await c[who].put(studyUrl(study, '/report'), draft)).status,
        403,
        `${who} cannot write reports`,
      );
    assert.equal(
      (await c.radOther.put(studyUrl(study, '/report'), draft)).status,
      403,
      'a technician of another department holds no report permission',
    );
    const saved = await c.radiologist.put(studyUrl(study, '/report'), draft);
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.body.data.status, 'draft');
    assert.equal(saved.body.data.revision, 1);
    assert.equal((await RadiologyStudy.findById(study.id)).reportStatus, 'draft');
    assert.equal(
      (await c.radiologist.post(studyUrl(study, '/report/verify'), {})).status,
      409,
      'a draft cannot be verified',
    );
  });

  test('draft saves are revision-checked and belong to their author; submit needs findings AND impression', async () => {
    const { study } = await completedStudy();
    assert.equal(
      (
        await c.radiologist.put(studyUrl(study, '/report'), {
          revision: 0,
          findings: 'Only findings',
        })
      ).status,
      200,
    );
    assert.equal(
      (await c.radiologist.put(studyUrl(study, '/report'), { revision: 0, findings: 'Stale' }))
        .status,
      409,
    );
    assert.equal(
      (
        await c.radiologist2.put(studyUrl(study, '/report'), {
          revision: 1,
          findings: 'Someone else’s draft',
        })
      ).status,
      403,
      'only the author edits the draft',
    );
    const early = await c.radiologist.post(studyUrl(study, '/report/submit'), {});
    assert.equal(early.status, 422);
    assert.ok(early.body.error.details.some((d) => d.path === 'impression'));
    await c.radiologist.put(studyUrl(study, '/report'), {
      revision: 1,
      findings: 'Clear.',
      impression: 'Normal.',
    });
    assert.equal(
      (await c.radiologist2.post(studyUrl(study, '/report/submit'), {})).status,
      403,
      'only the author submits',
    );
    const sub = await c.radiologist.post(studyUrl(study, '/report/submit'), {});
    assert.equal(sub.status, 200, sub.text);
    assert.equal((await RadiologyStudy.findById(study.id)).reportStatus, 'submitted');
    assert.equal(
      (
        await c.radiologist.put(studyUrl(study, '/report'), {
          revision: 3,
          findings: 'Edit after submit',
          impression: 'x',
        })
      ).status,
      409,
    );
    const [a, b] = await Promise.all([
      c.radiologist2.post(studyUrl(study, '/report/return'), {
        reason: 'Please compare with prior',
      }),
      c.radiologist2.post(studyUrl(study, '/report/return'), {
        reason: 'Please compare with prior',
      }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  });

  test('verification: separate permission and (by default) a different person; one winner under a race; version 1 is immutable', async () => {
    const { v, order, item, study } = await completedStudy();
    await c.radiologist.put(studyUrl(study, '/report'), draft);
    await c.radiologist.post(studyUrl(study, '/report/submit'), {});
    assert.equal((await c.radTech.post(studyUrl(study, '/report/verify'), {})).status, 403);
    const self = await c.radiologist.post(studyUrl(study, '/report/verify'), {});
    assert.equal(self.status, 403, 'the author cannot verify their own report');
    assert.ok(codes(self).includes('separate_verifier_required'));
    const rc = await c.radiologist2.post(studyUrl(study, '/report/verify'), {});
    assert.equal(rc.status, 200, rc.text);
    assert.equal(rc.body.data.status, 'verified');
    assert.equal(rc.body.data.contentVersion, 1);
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'completed');
    assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'completed');
    assert.equal((await RadiologyStudy.findById(study.id)).reportStatus, 'verified');
    const types = (await PatientTimelineEvent.find({ patientId: v.patient.id }).lean()).map(
      (e) => e.type,
    );
    for (const t of [
      'diagnostic.result.entered',
      'diagnostic.result.verified',
      'diagnostic.report.completed',
    ])
      assert.ok(types.includes(t), t);
    assert.equal((await c.radiologist2.post(studyUrl(study, '/report/verify'), {})).status, 409);
    const report = await DiagnosticReport.findOne({ studyId: study.id }).lean();
    assert.equal(await DiagnosticVersion.countDocuments({ subjectId: report._id }), 1);
    // race on a second study
    const two = await completedStudy();
    await c.radiologist.put(studyUrl(two.study, '/report'), draft);
    await c.radiologist.post(studyUrl(two.study, '/report/submit'), {});
    const race = await Promise.all([
      c.radiologist2.post(studyUrl(two.study, '/report/verify'), {}),
      c.radiologist2.post(studyUrl(two.study, '/report/verify'), {}),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    const r2 = await DiagnosticReport.findOne({ studyId: two.study.id }).lean();
    assert.equal(
      await DiagnosticVersion.countDocuments({ subjectId: r2._id }),
      1,
      'concurrent finalization writes exactly one version',
    );
  });

  test('amendment keeps every version, needs its own permission and a reason, and is concurrency-safe', async () => {
    const { v, order, study } = await (async () => {
      const x = await completedStudy();
      await c.radiologist.put(studyUrl(x.study, '/report'), draft);
      await c.radiologist.post(studyUrl(x.study, '/report/submit'), {});
      await c.radiologist2.post(studyUrl(x.study, '/report/verify'), {});
      return x;
    })();
    const amend = {
      contentVersion: 1,
      technique: 'PA view',
      findings: 'Small right apical opacity.',
      impression: 'Right apical opacity — CT advised.',
      reason: 'Addendum after double reading',
    };
    assert.equal((await c.radTech.post(studyUrl(study, '/report/amend'), amend)).status, 403);
    assert.equal(
      (await c.radiologist.post(studyUrl(study, '/report/amend'), { ...amend, reason: 'no' }))
        .status,
      422,
    );
    assert.equal(
      (
        await c.radiologist.post(studyUrl(study, '/report/amend'), {
          ...amend,
          findings: 'Clear lung fields.',
          impression: 'Normal.',
        })
      ).status,
      422,
      'nothing changed',
    );
    const results = await Promise.all([
      c.radiologist.post(studyUrl(study, '/report/amend'), amend),
      c.radiologist2.post(studyUrl(study, '/report/amend'), { ...amend, findings: 'Other change' }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const hist = (await c.radiologist.get(studyUrl(study, '/report/history'))).body.data.versions;
    assert.deepEqual(
      hist.map((x) => x.version),
      [2, 1],
    );
    assert.equal(hist[1].impression, 'Normal.', 'the original impression is retained');
    assert.ok(hist[0].reason);
    assert.equal(
      (await DiagnosticOrderItem.findOne({ orderId: order.id })).reviewStatus,
      'pending',
    );
    const types = (await PatientTimelineEvent.find({ patientId: v.patient.id }).lean()).map(
      (e) => e.type,
    );
    assert.ok(types.includes('diagnostic.report.amended'));
    assert.equal((await auditRows('RADIOLOGY_REPORT_AMENDED')).length, 1);
  });

  test('what each role may read: the ordering doctor sees only a VERIFIED report; others see nothing', async () => {
    const { v, order, item } = await radOrder(['CXR']);
    const { study } = await w.studyFlow(order, 'CXR', { report: true, verify: false });
    const asDoctor = await c.cardio.get(studyUrl(study));
    assert.equal(asDoctor.status, 200, asDoctor.text);
    assert.equal(
      asDoctor.body.data.report,
      null,
      'submitted but unverified work is invisible to the ordering clinician',
    );
    assert.equal(asDoctor.body.data.reportVisibility, 'verified');
    const asRadiologist = (await c.radiologist.get(studyUrl(study))).body.data;
    assert.equal(asRadiologist.report.status, 'submitted');
    assert.equal(asRadiologist.report.findings.length > 0, true);
    await c.radiologist2.post(studyUrl(study, '/report/verify'), {});
    const verified = (await c.cardio.get(studyUrl(study))).body.data;
    assert.equal(verified.report.status, 'verified');
    assert.match(verified.report.findings, /Lung fields/);
    // technicians see the study but not the narrative
    assert.equal((await c.radTech.get(studyUrl(study))).body.data.report, null);
    for (const who of ['docGen', 'front', 'labTech', 'radOther', 'docB'])
      assert.ok([403, 404].includes((await c[who].get(studyUrl(study))).status), who);
    const order2 = (await c.cardio.get(`${API}/diagnostics/orders/${order.id}`)).body.data;
    assert.equal(order2.content.reports.length, 1);
    assert.equal(order2.content.studies[0].reportStatus, 'verified');
    void v;
    void item;
  });

  test('narrative text never reaches the audit trail or the timeline', async () => {
    const { v, order } = await radOrder(['CXR']);
    const { study } = await w.studyFlow(order, 'CXR', { report: false });
    const marker = 'ZQX-FINDINGS-5521';
    await c.radiologist.put(studyUrl(study, '/report'), {
      revision: 0,
      technique: 'ZQX-TECH',
      findings: marker,
      impression: 'ZQX-IMPRESSION-9910',
    });
    await c.radiologist.post(studyUrl(study, '/report/submit'), {});
    await c.radiologist2.post(studyUrl(study, '/report/verify'), {});
    const audit = JSON.stringify(await AuditLog.find({}).lean());
    for (const secret of [marker, 'ZQX-IMPRESSION-9910', 'ZQX-TECH'])
      assert.equal(audit.includes(secret), false, secret);
    const timeline = JSON.stringify(
      await PatientTimelineEvent.find({ patientId: v.patient.id }).lean(),
    );
    for (const secret of [marker, 'ZQX-IMPRESSION-9910'])
      assert.equal(timeline.includes(secret), false, secret);
  });
});

describe('the radiology dashboard and lists', () => {
  test('counts, queues and filters; scoped to the performing department', async () => {
    const a = await radOrder(['CXR']);
    const b = await radOrder(['MRIB']);
    const { study } = await w.studyFlow(b.order, 'MRIB', { report: false });
    await schedule(a.order, w.itemByCode(a.order, 'CXR'), { scheduledStart: soon(30) });
    const d = (await c.radTech.get(`${API}/radiology/dashboard?facilityId=${w.ids.mainA}`)).body
      .data;
    for (const k of [
      'pendingOrders',
      'awaitingScheduling',
      'scheduled',
      'awaitingAcquisition',
      'inProgress',
      'awaitingInterpretation',
      'pendingVerification',
      'completedToday',
    ])
      assert.equal(typeof d.counts[k], 'number', k);
    assert.ok(d.counts.scheduled >= 1 && d.counts.awaitingInterpretation >= 1);
    assert.ok(d.queues.reporting.some((s) => s.id === study.id));
    assert.ok(d.queues.acquisition.length >= 1);
    const awaiting = (
      await c.radiologist.get(`${API}/radiology/studies?stage=awaiting_report&limit=50`)
    ).body.data;
    assert.ok(awaiting.some((s) => s.id === study.id));
    assert.equal(
      (await c.radiologist.get(`${API}/radiology/studies?modality=mri&patientId=${b.v.patient.id}`))
        .body.data.length,
      1,
    );
    assert.equal(
      (await c.radOther.get(`${API}/radiology/studies?patientId=${b.v.patient.id}`)).body.data
        .length,
      0,
    );
    assert.equal(
      (await c.radOther.get(`${API}/radiology/dashboard?facilityId=${w.ids.mainA}`)).body.data
        .counts.awaitingScheduling,
      0,
    );
    assert.equal(
      (await c.labTech.get(`${API}/radiology/dashboard?facilityId=${w.ids.mainA}`)).status,
      403,
    );
  });
});
