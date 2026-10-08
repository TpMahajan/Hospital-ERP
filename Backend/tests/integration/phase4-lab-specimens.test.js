import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, buildDiagnosticsWorld } from '../helpers/diagnostics-world.js';
import { codes } from '../helpers/clinical-world.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import { Counter } from '../../src/modules/numbering/counter.model.js';
import {
  DiagnosticOrder,
  DiagnosticOrderItem,
  Specimen,
} from '../../src/modules/diagnostics/diagnostics.models.js';

let app;
let w;
let c;
let ids;

before(async () => {
  app = await startTestApp();
  w = await buildDiagnosticsWorld(app);
  c = w.clients;
  ids = w.ids;
});
after(() => app.stop());

const orderOf = async (codesList = ['CBC'], extra) => {
  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', codesList, extra);
  return { v, order };
};

describe('collection and accession numbers', () => {
  test('collecting creates a specimen with a unique, readable accession number and moves the order on', async () => {
    const { v, order } = await orderOf(['CBC']);
    const item = w.itemByCode(order, 'CBC');
    const res = await c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'blood_edta',
      itemIds: [item.id],
      location: 'OPD phlebotomy room 2',
      container: 'Purple top',
      note: 'Difficult draw',
    });
    assert.equal(res.status, 201, res.text);
    const sp = res.body.data;
    assert.match(sp.accessionNumber, /^L-MAIN-\d{6}-\d{4}$/);
    assert.match(sp.specimenNumber, /^SP-\d{6}$/);
    assert.equal(sp.status, 'collected');
    assert.equal(sp.specimenTypeLabel, 'Blood — EDTA');
    assert.equal(sp.collectedBy.displayName.length > 0, true);
    assert.deepEqual(
      sp.investigations.map((i) => i.name),
      ['Complete blood count'],
    );
    const stored = await DiagnosticOrder.findById(order.id).lean();
    assert.equal(stored.status, 'in_progress');
    assert.ok(stored.acceptedAt, 'collecting implicitly accepts the order');
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'collected');
    // timeline and audit carry no investigation or accession-free clinical content
    const ev = await PatientTimelineEvent.findOne({
      patientId: v.patient.id,
      type: 'specimen.collected',
    }).lean();
    assert.equal(/blood|CBC|EDTA/i.test(ev.summary), false);
    const [row] = await auditRows('SPECIMEN_COLLECTED', sp.id);
    assert.equal(row.metadata.accessionNumber, sp.accessionNumber);
    assert.equal(JSON.stringify(row).includes('Difficult draw'), false, 'free text is not audited');
  });

  test('one specimen can serve several investigations of the same type; a different type is refused', async () => {
    const { order } = await orderOf(['CBC', 'GLU']);
    const cbc = w.itemByCode(order, 'CBC');
    const glu = w.itemByCode(order, 'GLU');
    const wrong = await c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'urine',
      itemIds: [cbc.id],
    });
    assert.equal(wrong.status, 422);
    assert.ok(codes(wrong).includes('specimen_mismatch'));
    const mixed = await c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'blood_edta',
      itemIds: [cbc.id, glu.id],
    });
    assert.equal(mixed.status, 422, 'CBC (EDTA) and glucose (fluoride) need different tubes');
    const a = await c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'blood_edta',
      itemIds: [cbc.id],
    });
    const b = await c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'blood_fluoride',
      itemIds: [glu.id],
    });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.notEqual(a.body.data.accessionNumber, b.body.data.accessionNumber);
    assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'in_progress');
  });

  test('validation: unknown specimen type, an investigation of another order, the future, before the order', async () => {
    const { order } = await orderOf(['CBC']);
    const other = await orderOf(['GLU']);
    const item = w.itemByCode(order, 'CBC');
    const post = (body) => c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, body);
    assert.equal((await post({ specimenType: 'blood_plasma_x', itemIds: [item.id] })).status, 422);
    assert.equal(
      (await post({ specimenType: 'blood_edta', itemIds: [w.itemByCode(other.order, 'GLU').id] }))
        .status,
      422,
    );
    assert.equal(
      (
        await post({
          specimenType: 'blood_edta',
          itemIds: [item.id],
          collectedAt: new Date(Date.now() + 3600_000).toISOString(),
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await post({
          specimenType: 'blood_edta',
          itemIds: [item.id],
          collectedAt: new Date(Date.now() - 86400_000).toISOString(),
        })
      ).status,
      422,
    );
    assert.equal((await post({ specimenType: 'blood_edta', itemIds: [] })).status, 422);
    assert.equal(
      (await post({ specimenType: 'blood_edta', itemIds: [item.id], status: 'received' })).status,
      422,
      'a client cannot set status',
    );
  });

  test('permissions and scope: only lab.collect at the performing department', async () => {
    const { order } = await orderOf(['CBC']);
    const item = w.itemByCode(order, 'CBC');
    const body = { specimenType: 'blood_edta', itemIds: [item.id] };
    const url = `${API}/laboratory/orders/${order.id}/specimens`;
    assert.equal((await c.cardio.post(url, body)).status, 403, 'a doctor holds no lab permission');
    assert.equal((await c.front.post(url, body)).status, 403);
    assert.equal((await c.labVerifier.post(url, body)).status, 403, 'a verifier does not collect');
    assert.equal(
      (await c.nurse.post(url, body)).status,
      404,
      'a Cardiology-scoped nurse has no grant in the Laboratory department',
    );
    assert.equal((await c.labOther.post(url, body)).status, 404, 'another department');
    assert.equal((await c.labNorth.post(url, body)).status, 404, 'another facility');
    assert.equal((await c.docB.post(url, body)).status, 403);
    assert.equal((await c.radTech.post(url, body)).status, 403);
    assert.equal(
      (await c.labDept.post(url, body)).status,
      201,
      'a department-scoped technician of the performing department can',
    );
  });

  test('two collectors race for the same investigation: exactly one specimen, one 409', async () => {
    const { order } = await orderOf(['CBC']);
    const item = w.itemByCode(order, 'CBC');
    const body = { specimenType: 'blood_edta', itemIds: [item.id] };
    const url = `${API}/laboratory/orders/${order.id}/specimens`;
    const results = await Promise.all([
      c.labTech.post(url, body),
      c.labTech2.post(url, body),
      c.labDept.post(url, body),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409, 409]);
    assert.equal(await Specimen.countDocuments({ orderId: order.id }), 1);
    assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'collected');
  });

  test('concurrent collections across many orders get distinct, gap-tolerant, readable accession numbers', async () => {
    const batch = [];
    for (let i = 0; i < 12; i += 1) batch.push((await orderOf(['GLU'])).order);
    const results = await Promise.all(
      batch.map((o, i) =>
        c[i % 2 ? 'labTech' : 'labTech2'].post(`${API}/laboratory/orders/${o.id}/specimens`, {
          specimenType: 'blood_fluoride',
          itemIds: [w.itemByCode(o, 'GLU').id],
        }),
      ),
    );
    assert.equal(
      results.every((r) => r.status === 201),
      true,
      results.map((r) => r.status).join(),
    );
    const accessions = results.map((r) => r.body.data.accessionNumber);
    assert.equal(new Set(accessions).size, 12, 'no duplicates');
    const seqs = accessions.map((a) => Number(a.split('-').at(-1))).sort((x, y) => x - y);
    assert.equal(seqs.at(-1) - seqs[0] >= 11, true, 'strictly increasing sequence');
    const counters = await Counter.find({ key: /^accession\./ }).lean();
    assert.ok(counters.every((k) => /^accession\.[a-f0-9]{24}\.l\.\d{8}$/.test(k.key)));
    // the unique index is the backstop
    await assert.rejects(
      Specimen.collection.insertOne({
        ...(await Specimen.findOne({ accessionNumber: accessions[0] }).lean()),
        _id: undefined,
      }),
      /duplicate|E11000/,
    );
  });
});

describe('receiving, processing, labels and rejection', () => {
  test('receive → process, each guarded; a second receiver loses; wrong order of steps is refused', async () => {
    const { order } = await orderOf(['CBC']);
    const sp = await w.collect(order, ['CBC']);
    assert.equal(
      (await c.labTech.post(`${API}/laboratory/specimens/${sp.id}/process`, {})).status,
      409,
      'must be received first',
    );
    assert.equal(
      (await c.labTech2.post(`${API}/laboratory/specimens/${sp.id}/receive`, {})).status,
      200,
    );
    const race = await Promise.all([
      c.labTech.post(`${API}/laboratory/specimens/${sp.id}/receive`, {}),
      c.labTech2.post(`${API}/laboratory/specimens/${sp.id}/receive`, {}),
    ]);
    assert.deepEqual(
      race.map((r) => r.status),
      [409, 409],
    );
    const proc = await c.labTech.post(`${API}/laboratory/specimens/${sp.id}/process`, {});
    assert.equal(proc.status, 200, proc.text);
    assert.equal(proc.body.data.status, 'processing');
    assert.equal((await DiagnosticOrderItem.findOne({ orderId: order.id })).status, 'processing');
    assert.equal(
      (await c.cardio.post(`${API}/laboratory/specimens/${sp.id}/receive`, {})).status,
      403,
    );
    assert.equal((await c.labOther.get(`${API}/laboratory/specimens/${sp.id}`)).status, 404);
    assert.equal((await c.labNorth.get(`${API}/laboratory/specimens/${sp.id}`)).status, 404);
    const types = (await PatientTimelineEvent.find({ patientId: order.patient.id }).lean()).map(
      (e) => e.type,
    );
    assert.ok(types.includes('specimen.collected') && types.includes('specimen.received'));
  });

  test('label data names the tube, never clinical content', async () => {
    const { v, order } = await orderOf(['CBC']);
    const sp = await w.collect(order, ['CBC']);
    const res = await c.labTech.get(`${API}/laboratory/specimens/${sp.id}/label`);
    assert.equal(res.status, 200, res.text);
    const label = res.body.data;
    assert.equal(label.accessionNumber, sp.accessionNumber);
    assert.equal(label.mrn, v.patient.mrn);
    assert.deepEqual(label.barcode, { format: 'code128', value: sp.accessionNumber });
    assert.deepEqual(label.investigations, ['CBC']);
    assert.ok(label.collectedAt);
    assert.equal(JSON.stringify(label).includes(order.number), false);
    assert.equal((await c.cardio.get(`${API}/laboratory/specimens/${sp.id}/label`)).status, 403);
  });

  test('rejection uses configurable reasons; the investigation returns to the collection queue; history is kept', async () => {
    const { v, order } = await orderOf(['CBC']);
    const item = w.itemByCode(order, 'CBC');
    const sp = await w.collect(order, ['CBC']);
    await w.receive(sp);
    const url = `${API}/laboratory/specimens/${sp.id}/reject`;
    assert.equal((await c.labTech.post(url, { reasonCode: 'bad_reason' })).status, 422);
    const other = await c.labTech.post(url, { reasonCode: 'other' });
    assert.equal(other.status, 422, 'the "other" reason must be explained');
    assert.equal((await c.cardio.post(url, { reasonCode: 'hemolysed' })).status, 403);
    assert.equal((await c.labOther.post(url, { reasonCode: 'hemolysed' })).status, 404);
    assert.equal((await c.labDept.post(url, { reasonCode: 'hemolysed' })).status, 200);
    const stored = await Specimen.findById(sp.id).lean();
    assert.equal(stored.status, 'rejected');
    assert.equal(stored.rejectionLabel, 'Hemolysed sample');
    const it = await DiagnosticOrderItem.findById(item.id).lean();
    assert.equal(it.status, 'placed');
    assert.equal(it.recollectionRequired, true);
    assert.equal(it.lastRejection.code, 'hemolysed');
    assert.equal(it.specimenId, undefined);
    assert.equal(
      (await c.labTech.post(url, { reasonCode: 'hemolysed' })).status,
      409,
      'already rejected',
    );
    // a new specimen can be collected; the rejected one is retained and gets its own accession
    const second = await w.collect(order, ['CBC']);
    assert.notEqual(second.accessionNumber, sp.accessionNumber);
    assert.equal(await Specimen.countDocuments({ orderId: order.id }), 2);
    assert.equal((await DiagnosticOrderItem.findById(item.id)).recollectionRequired, false);
    const types = (await PatientTimelineEvent.find({ patientId: v.patient.id }).lean()).map(
      (e) => e.type,
    );
    assert.ok(types.includes('specimen.rejected'));
    assert.equal((await auditRows('SPECIMEN_REJECTED', sp.id))[0].metadata.reasonCode, 'hemolysed');
    // an organization can extend the rejection reasons without a deploy
    assert.equal(
      (
        await c.adminA.put(`${API}/diagnostics/lookups/rejection_reason/clotted`, {
          label: 'Clotted sample',
        })
      ).status,
      200,
    );
    const third = await orderOf(['CBC']);
    const sp3 = await w.collect(third.order, ['CBC']);
    const rej = await c.labTech.post(`${API}/laboratory/specimens/${sp3.id}/reject`, {
      reasonCode: 'clotted',
    });
    assert.equal(rej.status, 200, rej.text);
    assert.equal(rej.body.data.rejection.label, 'Clotted sample');
  });

  test('a specimen whose results are already submitted cannot be rejected', async () => {
    const { order } = await orderOf(['CBC']);
    const sp = await w.collect(order, ['CBC']);
    await w.receive(sp);
    await w.resultCbc(order, { verify: false });
    const res = await c.labTech.post(`${API}/laboratory/specimens/${sp.id}/reject`, {
      reasonCode: 'hemolysed',
    });
    assert.equal(res.status, 409, res.text);
  });

  test('specimen list: filters, accession search, scope', async () => {
    const { v, order } = await orderOf(['CBC']);
    const sp = await w.collect(order, ['CBC']);
    const by = async (client, q) =>
      (await c[client].get(`${API}/laboratory/specimens?${q}`)).body.data.map((x) => x.id);
    assert.ok((await by('labTech', `q=${sp.accessionNumber}`)).includes(sp.id));
    assert.ok((await by('labTech', `q=${v.patient.mrn}`)).includes(sp.id));
    assert.ok((await by('labTech', `status=collected&patientId=${v.patient.id}`)).includes(sp.id));
    assert.equal(
      (await by('labTech', `status=received&patientId=${v.patient.id}`)).includes(sp.id),
      false,
    );
    assert.ok((await by('labDept', `patientId=${v.patient.id}`)).includes(sp.id));
    assert.equal((await by('labOther', `patientId=${v.patient.id}`)).length, 0);
    assert.equal((await by('labNorth', `patientId=${v.patient.id}`)).length, 0);
    assert.equal((await c.cardio.get(`${API}/laboratory/specimens`)).status, 403);
    assert.equal((await c.labTech.get(`${API}/laboratory/specimens?status=bogus`)).status, 422);
  });
});

describe('the laboratory dashboard', () => {
  test('counts and "needs action" queues, prioritised and scoped', async () => {
    const stat = await orderOf(['GLU'], { priority: 'stat' });
    const routine = await orderOf(['GLU']);
    const spStat = await w.collect(stat.order, ['GLU']);
    await w.receive(spStat);
    const res = await c.labTech.get(`${API}/laboratory/dashboard?facilityId=${ids.mainA}`);
    assert.equal(res.status, 200, res.text);
    const d = res.body.data;
    for (const k of [
      'pendingOrders',
      'awaitingCollection',
      'recollection',
      'collected',
      'received',
      'processing',
      'pendingVerification',
      'completedToday',
      'rejectedToday',
    ])
      assert.equal(typeof d.counts[k], 'number', k);
    assert.ok(d.counts.awaitingCollection >= 1 && d.counts.received >= 1);
    const first = d.queues.collection[0];
    assert.ok(first.patient.mrn && first.orderNumber);
    assert.ok(d.queues.collection.some((q) => q.orderId === routine.order.id));
    assert.equal(
      d.queues.collection.some((q) => q.orderId === stat.order.id),
      false,
      'collected work is no longer waiting',
    );
    // the dashboard is scoped like the worklists
    const other = (await c.labOther.get(`${API}/laboratory/dashboard?facilityId=${ids.mainA}`)).body
      .data;
    assert.equal(other.counts.awaitingCollection, 0);
    assert.equal(
      (await c.labNorth.get(`${API}/laboratory/dashboard?facilityId=${ids.mainA}`)).status,
      404,
    );
    assert.equal(
      (await c.cardio.get(`${API}/laboratory/dashboard?facilityId=${ids.mainA}`)).status,
      403,
    );
    assert.equal((await c.labTech.get(`${API}/laboratory/dashboard`)).status, 422);
  });
});
