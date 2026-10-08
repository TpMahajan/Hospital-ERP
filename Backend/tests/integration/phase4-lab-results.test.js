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
  DiagnosticVersion,
  LabResult,
  Specimen,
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

/** An order with CBC (and optionally more) collected and received, ready for result entry. */
async function ready(codesList = ['CBC'], patientOverrides) {
  const v = await w.visit({ patientOverrides });
  const order = await w.placed(v, 'laboratory', codesList);
  const groups = new Map();
  for (const code of codesList) {
    const type = w.catalog[code].specimenType;
    groups.set(type, [...(groups.get(type) ?? []), code]);
  }
  const specimens = [];
  for (const [type, cs] of groups) {
    const sp = await w.collect(order, cs, { specimenType: type });
    await w.receive(sp);
    specimens.push(sp);
  }
  return { v, order, specimens, item: w.itemByCode(order, codesList[0]) };
}
const put = (order, item, body, by = 'labTech') => c[by].put(w.resultUrl(order, item), body);
const rows = (hb, wbc) => [
  { key: 'hb', value: hb },
  { key: 'wbc', value: wbc },
];

describe('result entry', () => {
  test('the form shows the catalog structure with THIS patient’s reference ranges; saving computes flags server-side', async () => {
    const male = await ready(['CBC'], { gender: 'male' });
    const female = await ready(['CBC'], { gender: 'female' });
    const form = (await c.labTech.get(w.resultUrl(male.order, male.item))).body.data;
    assert.equal(form.result, null);
    assert.deepEqual(
      form.template.map((r) => r.key),
      ['hb', 'wbc'],
    );
    assert.equal(form.template[0].referenceText, '13 – 17 g/dL');
    assert.equal(
      (await c.labTech.get(w.resultUrl(female.order, female.item))).body.data.template[0]
        .referenceText,
      '12 – 15 g/dL',
    );

    const saved = await put(male.order, male.item, { revision: 0, rows: rows('12.5', '6') });
    assert.equal(saved.status, 200, saved.text);
    const r = saved.body.data;
    assert.equal(r.status, 'draft');
    assert.equal(r.revision, 1);
    const hb = r.rows.find((x) => x.key === 'hb');
    assert.equal(hb.flag, 'low', '12.5 is below the male range 13–17');
    assert.equal(hb.abnormal, true);
    assert.equal(r.rows.find((x) => x.key === 'wbc').flag, 'normal');
    // the same value is normal for a female patient
    const f = await put(female.order, female.item, { revision: 0, rows: rows('12.5', '6') });
    assert.equal(f.body.data.rows[0].flag, 'normal');
    // critical limits
    const crit = await put(female.order, female.item, { revision: 1, rows: rows('6', '45') });
    assert.deepEqual(
      crit.body.data.rows.map((x) => x.flag),
      ['critical_low', 'critical_high'],
    );
    // entering a result starts processing automatically
    assert.equal((await DiagnosticOrderItem.findById(male.item.id)).status, 'processing');
    assert.equal((await Specimen.findById(male.specimens[0].id)).status, 'processing');
    assert.equal((await DiagnosticOrder.findById(male.order.id)).status, 'in_progress');
  });

  test('values are validated against the parameter definitions; the structure belongs to the catalog', async () => {
    const { order, item } = await ready(['CBC']);
    const bad = await put(order, item, { revision: 0, rows: rows('abc', '6') });
    assert.equal(bad.status, 422);
    assert.ok(bad.body.error.details.some((d) => d.path === 'rows.hb' && d.code === 'not_numeric'));
    assert.equal(
      (await put(order, item, { revision: 0, rows: [{ key: 'bogus', value: '1' }] })).status,
      422,
    );
    assert.equal((await put(order, item, { revision: 0, rows: rows('1e9999', '6') })).status, 422);
    assert.equal(
      (await put(order, item, { revision: 0, rows: rows('', '') })).status,
      200,
      'an empty draft is fine; submitting is what needs completeness',
    );
    assert.equal(
      (await put(order, item, { revision: 0, rows: rows('14', '6'), status: 'verified' })).status,
      422,
      'no status from the client',
    );
    // qualitative values must be one of the configured options; text is free
    const cult = await ready(['CULT']);
    const ci = cult.item;
    assert.equal(
      (await put(cult.order, ci, { revision: 0, rows: [{ key: 'growth', value: 'Maybe' }] }))
        .status,
      422,
    );
    const ok = await put(cult.order, ci, {
      revision: 0,
      rows: [
        { key: 'growth', value: 'Growth' },
        { key: 'organism', value: 'E. coli >10^5 CFU/mL' },
      ],
    });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.data.rows[0].flag, 'abnormal');
    assert.equal(ok.body.data.rows[1].flag, 'none');
    // an investigation without a template still gets one free-text row
    // (a catalog entry with no parameters)
  });

  test('draft saving is revision-checked: a stale save is refused, never merged', async () => {
    const { order, item } = await ready(['CBC']);
    assert.equal((await put(order, item, { revision: 0, rows: rows('14', '6') })).status, 200);
    const stale = await put(order, item, { revision: 0, rows: rows('15', '7') }, 'labTech2');
    assert.equal(stale.status, 409);
    assert.ok(codes(stale).includes('stale_revision'));
    const [a, b] = await Promise.all([
      put(order, item, { revision: 1, rows: rows('14.1', '6') }),
      put(order, item, { revision: 1, rows: rows('14.2', '6') }, 'labTech2'),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal((await LabResult.findOne({ itemId: item.id })).revision, 2);
  });

  test('entry needs lab.result.write at the performing department, and a received specimen', async () => {
    const v = await w.visit();
    const order = await w.placed(v, 'laboratory', ['CBC']);
    const item = w.itemByCode(order, 'CBC');
    assert.equal(
      (await put(order, item, { revision: 0, rows: rows('1', '1') })).status,
      409,
      'nothing collected yet',
    );
    const sp = await w.collect(order, ['CBC']);
    assert.equal(
      (await put(order, item, { revision: 0, rows: rows('1', '1') })).status,
      409,
      'collected but not yet received',
    );
    await w.receive(sp);
    for (const [who, status] of [
      ['cardio', 403],
      ['labVerifier', 403],
      ['radTech', 403],
      ['front', 403],
      ['labOther', 404],
      ['labNorth', 404],
      ['docB', 403],
    ])
      assert.equal(
        (await put(order, item, { revision: 0, rows: rows('14', '6') }, who)).status,
        status,
        who,
      );
    assert.equal(
      (await put(order, item, { revision: 0, rows: rows('14', '6') }, 'labDept')).status,
      200,
    );
  });

  test('submitting needs every required parameter; a submitted result is locked', async () => {
    const { order, item } = await ready(['CBC']);
    await put(order, item, { revision: 0, rows: rows('14', '') });
    const incomplete = await c.labTech.post(w.resultUrl(order, item, '/submit'), {});
    assert.equal(incomplete.status, 422);
    assert.ok(
      incomplete.body.error.details.some((d) => d.path === 'rows.wbc' && d.code === 'required'),
    );
    await put(order, item, { revision: 1, rows: rows('14', '6') });
    const sub = await c.labTech.post(w.resultUrl(order, item, '/submit'), {});
    assert.equal(sub.status, 200, sub.text);
    assert.equal(sub.body.data.status, 'submitted');
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'result_pending');
    assert.equal((await DiagnosticOrder.findById(order.id)).status, 'result_pending');
    assert.equal(
      (await put(order, item, { revision: 2, rows: rows('15', '6') })).status,
      409,
      'locked while awaiting verification',
    );
    assert.equal((await c.labTech.post(w.resultUrl(order, item, '/submit'), {})).status, 409);
    assert.ok(
      (await PatientTimelineEvent.countDocuments({
        type: 'diagnostic.result.entered',
        patientId: order.patient.id,
      })) === 1,
    );
  });
});

describe('verification', () => {
  test('entering and verifying are separate permissions, and (by default) separate people', async () => {
    const { order, item } = await ready(['CBC']);
    await w.resultCbc(order, { verify: false });
    const url = w.resultUrl(order, item, '/verify');
    assert.equal(
      (await c.labTech2.post(url, {})).status,
      403,
      'a technician who can enter cannot verify',
    );
    assert.equal((await c.cardio.post(url, {})).status, 403);
    // the verifier cannot ENTER results
    assert.equal(
      (await put(order, item, { revision: 0, rows: rows('1', '1') }, 'labVerifier')).status,
      403,
    );
    assert.equal((await c.labOther.post(url, {})).status, 403);
    // four-eyes: a user holding both permissions still cannot verify their own work
    const both = await w.custom(
      'labBoth',
      'labboth@a.example',
      ['patient.read', 'lab.read', 'lab.result.write', 'lab.result.verify'],
      { organizationId: w.ids.orgA, facilityIds: [w.ids.mainA] },
    );
    const v2 = await ready(['CBC']);
    const i2 = v2.item;
    assert.equal(
      (await c.labBoth.put(w.resultUrl(v2.order, i2), { revision: 0, rows: rows('14', '6') }))
        .status,
      200,
    );
    assert.equal((await c.labBoth.post(w.resultUrl(v2.order, i2, '/submit'), {})).status, 200);
    const self = await c.labBoth.post(w.resultUrl(v2.order, i2, '/verify'), {});
    assert.equal(self.status, 403, self.text);
    assert.ok(codes(self).includes('separate_verifier_required'));
    assert.equal(
      (await auditRows('ACCESS_DENIED')).some(
        (r) => r.metadata?.reason === 'separate_verifier_required',
      ),
      true,
    );
    void both;
    // the organization may turn the rule off (a single-person department)
    assert.equal(
      (
        await c.adminA.put(`${API}/settings/diagnostics.separate_verifier`, {
          organizationId: w.ids.orgA,
          value: false,
        })
      ).status,
      200,
    );
    assert.equal((await c.labBoth.post(w.resultUrl(v2.order, i2, '/verify'), {})).status, 200);
    await c.adminA.delete(
      `${API}/settings/diagnostics.separate_verifier?organizationId=${w.ids.orgA}`,
    );
  });

  test('verifying completes the investigation and the order, writes immutable version 1, and records everything', async () => {
    const { v, order, item, specimens } = await ready(['CBC']);
    const verified = await w.resultCbc(order, { hb: '14.2', wbc: '6.5' });
    assert.equal(verified.status, 'verified');
    assert.equal(verified.contentVersion, 1);
    assert.equal(verified.amended, false);
    assert.ok(verified.verifiedBy.displayName && verified.verifiedAt);
    const it = await DiagnosticOrderItem.findById(item.id).lean();
    assert.deepEqual(
      [it.status, it.contentVersion, it.reviewStatus, it.abnormal],
      ['completed', 1, 'pending', false],
    );
    assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'completed');
    assert.equal((await Specimen.findById(specimens[0].id)).status, 'completed');
    const versions = await DiagnosticVersion.find({ subjectType: 'lab_result' }).lean();
    const mine = versions.filter((x) => String(x.patientId) === v.patient.id);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].version, 1);
    assert.equal(mine[0].kind, 'verified');
    assert.deepEqual(
      mine[0].content.rows.map((r) => r.value),
      ['14.2', '6.5'],
    );
    // versions can never be changed or deleted through the model
    await assert.rejects(
      DiagnosticVersion.updateOne({ _id: mine[0]._id }, { $set: { reason: 'x' } }),
      /append-only/,
    );
    await assert.rejects(DiagnosticVersion.deleteMany({}), /append-only/);
    const types = (await PatientTimelineEvent.find({ patientId: v.patient.id }).lean()).map(
      (e) => e.type,
    );
    for (const t of [
      'diagnostic.result.entered',
      'diagnostic.result.verified',
      'diagnostic.report.completed',
    ])
      assert.ok(types.includes(t), t);
    assert.equal(
      (await c.cardio.get(w.resultUrl(order, item))).status,
      403,
      'doctors read results through the order, not the entry form',
    );
    assert.equal(
      (await auditRows('LAB_RESULT_VERIFIED', verified.id))[0].metadata.separateVerifier,
      true,
    );
    // verifying twice is a conflict; the result can no longer be edited
    assert.equal((await c.labVerifier2.post(w.resultUrl(order, item, '/verify'), {})).status, 409);
    assert.equal((await put(order, item, { revision: 3, rows: rows('1', '1') })).status, 409);
  });

  test('two verifiers race: exactly one verifies, one version is written', async () => {
    const { order, item } = await ready(['CBC']);
    await w.resultCbc(order, { verify: false });
    const url = w.resultUrl(order, item, '/verify');
    const results = await Promise.all([c.labVerifier.post(url, {}), c.labVerifier2.post(url, {})]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const res = await LabResult.findOne({ itemId: item.id }).lean();
    assert.equal(await DiagnosticVersion.countDocuments({ subjectId: res._id }), 1);
  });

  test('a verifier can send a result back with a reason; it returns to the technician', async () => {
    const { order, item } = await ready(['CBC']);
    await w.resultCbc(order, { verify: false });
    const url = w.resultUrl(order, item, '/return');
    assert.equal((await c.labVerifier.post(url, {})).status, 422, 'a reason is required');
    assert.equal((await c.labTech.post(url, { reason: 'Please re-run the WBC' })).status, 403);
    const res = await c.labVerifier.post(url, { reason: 'Please re-run the WBC' });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'draft');
    assert.equal(res.body.data.returnReason, 'Please re-run the WBC');
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'processing');
    // corrected and resubmitted, then verified
    const form = (await c.labTech.get(w.resultUrl(order, item))).body.data.result;
    assert.equal(
      (await put(order, item, { revision: form.revision, rows: rows('14', '7') })).status,
      200,
    );
    assert.equal((await c.labTech.post(w.resultUrl(order, item, '/submit'), {})).status, 200);
    assert.equal((await c.labVerifier.post(w.resultUrl(order, item, '/verify'), {})).status, 200);
    assert.equal((await c.labVerifier.post(url, { reason: 'Too late to send back' })).status, 409);
  });
});

describe('amendment: verified results keep their history', () => {
  test('an amendment needs its own permission and a reason; the previous values are kept; reviews restart', async () => {
    const { v, order, item } = await ready(['CBC']);
    const verified = await w.resultCbc(order, { hb: '14.2', wbc: '6.5' });
    const url = w.resultUrl(order, item, '/amend');
    const body = {
      contentVersion: 1,
      rows: rows('11.9', '6.5'),
      reason: 'Transcription error corrected',
    };
    assert.equal((await c.labTech.post(url, body)).status, 403, 'technicians cannot amend');
    assert.equal((await c.cardio.post(url, body)).status, 403);
    assert.equal((await c.labVerifier.post(url, { ...body, reason: 'x' })).status, 422);
    assert.equal(
      (await c.labVerifier.post(url, { ...body, rows: rows('14.2', '6.5') })).status,
      422,
      'nothing changed',
    );
    const res = await c.labVerifier.post(url, body);
    assert.equal(res.status, 200, res.text);
    const r = res.body.data;
    assert.equal(r.contentVersion, 2);
    assert.equal(r.amended, true);
    assert.equal(r.amendmentCount, 1);
    assert.equal(r.rows[0].value, '11.9');
    assert.equal(r.rows[0].flag, 'low');
    // the item is abnormal now and needs a new review
    const it = await DiagnosticOrderItem.findById(item.id).lean();
    assert.deepEqual([it.contentVersion, it.reviewStatus, it.abnormal], [2, 'pending', true]);
    // history keeps BOTH versions, with who and why
    const hist = (await c.labVerifier.get(w.resultUrl(order, item, '/history'))).body.data.versions;
    assert.deepEqual(
      hist.map((x) => x.version),
      [2, 1],
    );
    assert.equal(hist[0].reason, 'Transcription error corrected');
    assert.equal(hist[0].rows[0].value, '11.9');
    assert.equal(hist[1].rows[0].value, '14.2', 'the original value is still there');
    assert.equal(hist[1].kind, 'verified');
    const docHist = await c.cardio.get(w.resultUrl(order, item, '/history'));
    assert.equal(docHist.status, 200, 'the ordering doctor may see what changed');
    assert.equal((await c.front.get(w.resultUrl(order, item, '/history'))).status, 403);
    // timeline + audit
    const types = (await PatientTimelineEvent.find({ patientId: v.patient.id }).lean()).map(
      (e) => e.type,
    );
    assert.ok(
      types.includes('diagnostic.result.amended') && types.includes('diagnostic.report.amended'),
    );
    const [row] = await auditRows('LAB_RESULT_AMENDED', verified.id);
    assert.equal(row.reason, 'Transcription error corrected');
    assert.equal(JSON.stringify(row).includes('11.9'), false, 'values never reach the audit trail');
  });

  test('concurrent amendments: the second sees a stale version', async () => {
    const { order, item } = await ready(['CBC']);
    await w.resultCbc(order);
    const url = w.resultUrl(order, item, '/amend');
    const results = await Promise.all([
      c.labVerifier.post(url, {
        contentVersion: 1,
        rows: rows('13.1', '6.5'),
        reason: 'Correction A',
      }),
      c.labVerifier2.post(url, {
        contentVersion: 1,
        rows: rows('13.2', '6.5'),
        reason: 'Correction B',
      }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const res = await LabResult.findOne({ itemId: item.id }).lean();
    assert.equal(res.contentVersion, 2);
    assert.equal(await DiagnosticVersion.countDocuments({ subjectId: res._id }), 2);
    assert.equal(
      (
        await c.labVerifier.post(url, {
          contentVersion: 1,
          rows: rows('13.3', '6.5'),
          reason: 'Stale correction',
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await c.labVerifier.post(url, {
          contentVersion: 2,
          rows: rows('13.3', '6.5'),
          reason: 'Second correction',
        })
      ).status,
      200,
    );
    assert.equal(await DiagnosticVersion.countDocuments({ subjectId: res._id }), 3);
  });

  test('only a verified result can be amended', async () => {
    const { order, item } = await ready(['CBC']);
    await w.resultCbc(order, { verify: false });
    const res = await c.labVerifier.post(w.resultUrl(order, item, '/amend'), {
      contentVersion: 1,
      rows: rows('14', '6'),
      reason: 'Not verified yet',
    });
    assert.equal(res.status, 409);
  });
});

describe('the laboratory report', () => {
  test('is composed from VERIFIED results only, carries the amendment indicator and no workflow or audit data', async () => {
    const { v, order } = await ready(['CBC', 'GLU']);
    await w.resultCbc(order, { hb: '11.0', wbc: '6.5' });
    const partial = (await c.cardio.get(`${API}/laboratory/orders/${order.id}/report`)).body.data;
    assert.equal(partial.complete, false);
    const cbc = partial.sections.find((s) => s.investigation.code === 'CBC');
    assert.equal(cbc.status, 'verified');
    assert.equal(cbc.rows[0].abnormal, true);
    assert.equal(cbc.rows[0].referenceText, '13 – 17 g/dL');
    assert.equal(cbc.amended, false);
    assert.equal(
      partial.sections.find((s) => s.investigation.code === 'GLU').rows.length,
      0,
      'unverified work shows no values',
    );
    assert.equal(partial.patient.mrn, v.patient.mrn);
    assert.equal(partial.facility.name.length > 0, true);
    const text = JSON.stringify(partial);
    for (const forbidden of ['enteredBy', 'submittedBy', 'revision', 'returnReason', 'auditId'])
      assert.equal(text.includes(forbidden), false, forbidden);
    // amend → the report says so
    await c.labVerifier.post(w.resultUrl(order, w.itemByCode(order, 'CBC'), '/amend'), {
      contentVersion: 1,
      rows: rows('13.5', '6.5'),
      reason: 'Re-checked value',
    });
    const after = (await c.labVerifier.get(`${API}/laboratory/orders/${order.id}/report`)).body
      .data;
    assert.equal(after.amended, true);
    assert.equal(after.sections.find((s) => s.investigation.code === 'CBC').amended, true);
    assert.ok((await auditRows('DIAGNOSTIC_REPORT_VIEWED')).length >= 2);
    // who may read it
    for (const who of ['front', 'docGen', 'labOther', 'labNorth', 'radTech', 'docB'])
      assert.ok(
        [403, 404].includes(
          (await c[who].get(`${API}/laboratory/orders/${order.id}/report`)).status,
        ),
        who,
      );
    assert.equal(
      (await c.docGen.get(`${API}/laboratory/orders/${order.id}/report`)).status,
      404,
      'another ordering department does not even see the order',
    );
  });
});

describe('integrity and privacy of the trail', () => {
  test('no result value, interpretation or note ever reaches the audit trail or the timeline', async () => {
    const { v, order, item } = await ready(['CBC']);
    const marker = 'ZQX-INTERP-7731';
    const note = 'ZQX-NOTE-4419';
    await put(order, item, {
      revision: 0,
      rows: [
        { key: 'hb', value: '9.8731', note },
        { key: 'wbc', value: '12.3419' },
      ],
      interpretation: marker,
    });
    await c.labTech.post(w.resultUrl(order, item, '/submit'), {});
    await c.labVerifier.post(w.resultUrl(order, item, '/verify'), {});
    await c.labVerifier.post(w.resultUrl(order, item, '/amend'), {
      contentVersion: 1,
      rows: [
        { key: 'hb', value: '9.9137' },
        { key: 'wbc', value: '12.3158' },
      ],
      interpretation: `${marker}-B`,
      reason: 'ZQX-REASON-OK',
    });
    const everything = JSON.stringify(await AuditLog.find({}).lean());
    for (const secret of [marker, note, '9.8731', '12.3419', '9.9137', '12.3158'])
      assert.equal(everything.includes(secret), false, secret);
    assert.equal(
      everything.includes('ZQX-REASON-OK'),
      true,
      'the amendment REASON is audited by design',
    );
    const timeline = JSON.stringify(
      await PatientTimelineEvent.find({ patientId: v.patient.id }).lean(),
    );
    for (const secret of [marker, note, '9.8731', 'Haemoglobin'])
      assert.equal(timeline.includes(secret), false, secret);
  });
});
