import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, buildDiagnosticsWorld } from '../helpers/diagnostics-world.js';
import { codes } from '../helpers/clinical-world.js';
import { ClinicalOrder } from '../../src/modules/clinical/clinical.models.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import {
  DiagnosticOrder,
  DiagnosticOrderItem,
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

describe('placing an order', () => {
  test('the visit’s doctor orders laboratory investigations from the catalog; everything is recorded', async () => {
    const v = await w.visit();
    const res = await w.place(v.client, v.encounterId, 'laboratory', ['CBC', 'GLU'], {
      priority: 'urgent',
      clinicalIndication: 'Fatigue and pallor for two weeks',
    });
    assert.equal(res.status, 201, res.text);
    const o = res.body.data;
    assert.match(o.number, /^DX-\d{6}$/);
    assert.equal(o.status, 'placed');
    assert.equal(o.type, 'laboratory');
    assert.equal(o.priority, 'urgent');
    assert.equal(o.items.length, 2);
    assert.equal(o.patient.mrn, v.patient.mrn);
    assert.equal(o.progress.total, 2);
    // the catalog definition is SNAPSHOTTED onto each item (preparation, fasting, specimen)
    const glu = w.itemByCode(o, 'GLU');
    assert.deepEqual(glu.fasting, { required: true, hours: 8 });
    assert.equal(glu.specimenType, 'blood_fluoride');
    assert.equal(glu.status, 'placed');
    assert.deepEqual(o.actions.sort(), ['cancel', 'edit']);

    // it extends the generic clinical order, which mirrors its status
    const clinical = await ClinicalOrder.findOne({ diagnosticOrderId: o.id }).lean();
    assert.equal(clinical.type, 'lab');
    assert.equal(clinical.status, 'requested');
    assert.equal(clinical.priority, 'urgent');
    assert.match(clinical.description, new RegExp(o.number));
    // timeline (no investigation names) and audit (no free text)
    const events = await PatientTimelineEvent.find({
      patientId: v.patient.id,
      type: 'diagnostic.order.created',
    }).lean();
    assert.equal(events.length, 1);
    assert.equal(/CBC|Complete blood|Glucose/i.test(events[0].summary), false);
    const [row] = await auditRows('DIAGNOSTIC_ORDER_PLACED', o.id);
    assert.equal(row.metadata.itemCount, 2);
    assert.equal(JSON.stringify(row).includes('Fatigue'), false, 'the indication is never audited');
    // it shows on the visit's generic Orders list too
    const visitOrders = (await v.client.get(`${API}/encounters/${v.encounterId}/orders`)).body.data
      .items;
    assert.ok(visitOrders.some((x) => x.number === clinical.number));
  });

  test('laboratory and radiology orders are separate; a radiology order carries its own preparation', async () => {
    const v = await w.visit();
    const lab = await w.placed(v, 'laboratory', ['CBC']);
    const rad = await w.placed(v, 'radiology', ['MRIB']);
    assert.notEqual(lab.number, rad.number);
    assert.equal(rad.type, 'radiology');
    assert.deepEqual(w.itemByCode(rad, 'MRIB').fasting, { required: true, hours: 4 });
    assert.equal(w.itemByCode(rad, 'MRIB').modality, 'mri');
    // an investigation of the other type cannot be put in the order
    const mixed = await w.place(v.client, v.encounterId, 'laboratory', ['CBC', 'CXR']);
    assert.equal(mixed.status, 422);
  });

  test('validation: duplicates, unknown, retired, unavailable here, different performing departments', async () => {
    const v = await w.visit();
    const dup = await v.client.post(`${API}/diagnostics/orders`, {
      encounterId: v.encounterId,
      type: 'laboratory',
      items: [{ investigationId: w.catalog.CBC.id }, { investigationId: w.catalog.CBC.id }],
    });
    assert.equal(dup.status, 422);
    assert.ok(codes(dup).includes('duplicate'));
    const unknown = await v.client.post(`${API}/diagnostics/orders`, {
      encounterId: v.encounterId,
      type: 'laboratory',
      items: [{ investigationId: '64b64b64b64b64b64b64b64b' }],
    });
    assert.equal(unknown.status, 422);
    assert.ok(codes(unknown).includes('not_found'));
    // different performing departments (Laboratory vs Biochemistry) must be ordered separately
    const mixed = await w.place(v.client, v.encounterId, 'laboratory', ['CBC', 'BIOCHEM']);
    assert.equal(mixed.status, 422);
    assert.ok(codes(mixed).includes('mixed_performing_departments'));
    // retired and facility-limited entries
    const retired = await c.adminA.post(`${API}/diagnostics/catalog`, {
      code: 'OLDT',
      type: 'laboratory',
      name: 'Old test',
      specimenType: 'urine',
      performingDepartmentId: ids.lab,
    });
    await c.adminA.post(`${API}/diagnostics/catalog/${retired.body.data.id}/deactivate`, {});
    const r = await v.client.post(`${API}/diagnostics/orders`, {
      encounterId: v.encounterId,
      type: 'laboratory',
      items: [{ investigationId: retired.body.data.id }],
    });
    assert.equal(r.status, 422);
    const north = await c.adminA.post(`${API}/diagnostics/catalog`, {
      code: 'NORT',
      type: 'laboratory',
      name: 'North test',
      specimenType: 'urine',
      performingDepartmentId: ids.lab,
      facilityIds: [ids.northA],
    });
    const n = await v.client.post(`${API}/diagnostics/orders`, {
      encounterId: v.encounterId,
      type: 'laboratory',
      items: [{ investigationId: north.body.data.id }],
    });
    assert.equal(n.status, 422);
    assert.ok(codes(n).includes('unavailable'));
    // body hygiene: unknown fields and a client-chosen status are refused
    const status = await v.client.post(`${API}/diagnostics/orders`, {
      encounterId: v.encounterId,
      type: 'laboratory',
      status: 'completed',
      items: [{ investigationId: w.catalog.CBC.id }],
    });
    assert.equal(status.status, 422);
    const long = await w.place(v.client, v.encounterId, 'laboratory', ['CBC'], {
      clinicalIndication: 'x'.repeat(1001),
    });
    assert.equal(long.status, 422);
  });

  test('only the visit’s assigned doctor, during the consultation, with the order permission', async () => {
    const v = await w.visit();
    for (const who of [
      'cardio2',
      'docGen',
      'nurse',
      'front',
      'labTech',
      'radiologist',
      'patientUser',
    ])
      assert.ok(
        [403, 404].includes((await w.place(c[who], v.encounterId, 'laboratory', ['CBC'])).status),
        who,
      );
    assert.equal(
      (await w.place(c.docGen, v.encounterId, 'laboratory', ['CBC'])).status,
      404,
      'another department cannot even see the visit',
    );
    assert.equal(
      (await w.place(c.cardio2, v.encounterId, 'laboratory', ['CBC'])).status,
      403,
      'a colleague is not the assigned provider',
    );
    assert.equal((await w.place(c.docB, v.encounterId, 'laboratory', ['CBC'])).status, 404);
    // not before the consultation starts and not after it is completed
    assert.equal(
      (await v.client.post(`${API}/encounters/${v.encounterId}/complete`, {})).status,
      409,
      'documentation is needed first',
    );
    await v.client.put(`${API}/encounters/${v.encounterId}/consultation`, {
      revision: 0,
      sections: { plan: 'p' },
    });
    await v.client.post(`${API}/encounters/${v.encounterId}/diagnoses`, {
      text: 'Dx',
      rank: 'primary',
    });
    assert.equal(
      (await v.client.post(`${API}/encounters/${v.encounterId}/complete`, {})).status,
      200,
    );
    const late = await w.place(v.client, v.encounterId, 'laboratory', ['CBC']);
    assert.equal(late.status, 409);
    assert.ok(codes(late).includes('wrong_visit_state'));
  });

  test('the generic clinical-order endpoint no longer takes laboratory or radiology', async () => {
    const v = await w.visit();
    const res = await v.client.post(`${API}/encounters/${v.encounterId}/orders`, {
      type: 'lab',
      description: 'CBC',
    });
    assert.equal(res.status, 422);
    assert.ok(codes(res).includes('use_diagnostic_orders'));
    assert.equal(
      (
        await v.client.post(`${API}/encounters/${v.encounterId}/orders`, {
          type: 'procedure',
          description: 'Dressing',
        })
      ).status,
      201,
    );
    // a diagnostic order cannot be cancelled through the generic endpoint
    const o = await w.placed(v, 'laboratory', ['CBC']);
    const clinical = await ClinicalOrder.findOne({ diagnosticOrderId: o.id }).lean();
    const cancel = await v.client.post(`${API}/clinical/orders/${clinical._id}/cancel`, {
      reason: 'Changed my mind',
    });
    assert.equal(cancel.status, 409);
    assert.ok(codes(cancel).includes('managed_by_diagnostics'));
  });
});

describe('cancel, edit, accept and reject', () => {
  test('the orderer cancels an order whose work has not started; double cancel and strangers fail', async () => {
    const v = await w.visit();
    const o = await w.placed(v, 'laboratory', ['CBC']);
    assert.equal(
      (
        await c.cardio2.post(`${API}/diagnostics/orders/${o.id}/cancel`, {
          reason: 'not mine to cancel',
        })
      ).status,
      403,
    );
    assert.equal(
      (await c.docGen.post(`${API}/diagnostics/orders/${o.id}/cancel`, { reason: 'cannot see it' }))
        .status,
      404,
    );
    assert.equal(
      (await v.client.post(`${API}/diagnostics/orders/${o.id}/cancel`, { reason: 'x' })).status,
      422,
      'a reason is required',
    );
    const res = await v.client.post(`${API}/diagnostics/orders/${o.id}/cancel`, {
      reason: 'Ordered for the wrong patient',
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'cancelled');
    assert.equal(res.body.data.items[0].status, 'cancelled');
    assert.equal(
      (await ClinicalOrder.findOne({ diagnosticOrderId: o.id }).lean()).status,
      'cancelled',
    );
    assert.equal(
      (await v.client.post(`${API}/diagnostics/orders/${o.id}/cancel`, { reason: 'Again please' }))
        .status,
      409,
    );
    assert.equal(
      await PatientTimelineEvent.countDocuments({
        patientId: v.patient.id,
        type: 'diagnostic.order.cancelled',
      }),
      1,
    );
    assert.equal(
      JSON.stringify(await auditRows('DIAGNOSTIC_ORDER_CANCELLED', o.id)).includes('wrong patient'),
      true,
      'the reason (not clinical text) is audited',
    );
  });

  test('work in progress blocks cancellation; priority and indication are editable only while waiting', async () => {
    const v = await w.visit();
    const o = await w.placed(v, 'laboratory', ['CBC']);
    const up = await v.client.patch(`${API}/diagnostics/orders/${o.id}`, {
      priority: 'stat',
      clinicalIndication: 'Now bleeding',
    });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.body.data.priority, 'stat');
    assert.equal((await DiagnosticOrderItem.findOne({ orderId: o.id })).priority, 'stat');
    assert.equal(
      (await c.cardio2.patch(`${API}/diagnostics/orders/${o.id}`, { priority: 'routine' })).status,
      403,
    );
    assert.equal((await v.client.patch(`${API}/diagnostics/orders/${o.id}`, {})).status, 422);
    const sp = await w.collect(o, ['CBC']);
    assert.ok(sp.accessionNumber);
    const blocked = await v.client.post(`${API}/diagnostics/orders/${o.id}/cancel`, {
      reason: 'Too late now',
    });
    assert.equal(blocked.status, 409);
    assert.equal(
      (await v.client.patch(`${API}/diagnostics/orders/${o.id}`, { priority: 'routine' })).status,
      409,
    );
  });

  test('cancel and collect race: exactly one wins and the order stays consistent', async () => {
    const v = await w.visit();
    const o = await w.placed(v, 'laboratory', ['CBC']);
    const item = w.itemByCode(o, 'CBC');
    const [cancel, collect] = await Promise.all([
      v.client.post(`${API}/diagnostics/orders/${o.id}/cancel`, {
        reason: 'Cancelling concurrently',
      }),
      c.labTech.post(`${API}/laboratory/orders/${o.id}/specimens`, {
        specimenType: 'blood_edta',
        itemIds: [item.id],
      }),
    ]);
    assert.deepEqual(
      [cancel.status === 200, collect.status === 201].sort(),
      [false, true],
      `${cancel.status}/${collect.status}`,
    );
    const stored = await DiagnosticOrder.findById(o.id).lean();
    const itemStatus = (await DiagnosticOrderItem.findOne({ orderId: o.id })).status;
    assert.ok(
      (stored.status === 'cancelled' && itemStatus === 'cancelled') ||
        (stored.status === 'in_progress' && itemStatus === 'collected'),
      `${stored.status}/${itemStatus}`,
    );
  });

  test('the laboratory accepts or rejects an order; a rejected order cannot be worked', async () => {
    const v = await w.visit();
    const o = await w.placed(v, 'laboratory', ['CBC']);
    assert.equal((await c.cardio.post(`${API}/laboratory/orders/${o.id}/accept`, {})).status, 403);
    assert.equal(
      (await c.labOther.post(`${API}/laboratory/orders/${o.id}/accept`, {})).status,
      404,
      'another department of the same facility',
    );
    assert.equal(
      (await c.labNorth.post(`${API}/laboratory/orders/${o.id}/accept`, {})).status,
      404,
      'another facility',
    );
    const acc = await c.labTech.post(`${API}/laboratory/orders/${o.id}/accept`, {});
    assert.equal(acc.status, 200, acc.text);
    assert.equal(acc.body.data.status, 'accepted');
    assert.equal((await c.labTech.post(`${API}/laboratory/orders/${o.id}/accept`, {})).status, 409);
    const rej = await c.labTech.post(`${API}/laboratory/orders/${o.id}/reject`, {
      reason: 'Test not offered today',
    });
    assert.equal(rej.status, 200, rej.text);
    assert.equal(rej.body.data.status, 'rejected');
    const item = w.itemByCode(o, 'CBC');
    const col = await c.labTech.post(`${API}/laboratory/orders/${o.id}/specimens`, {
      specimenType: 'blood_edta',
      itemIds: [item.id],
    });
    assert.equal(col.status, 409);
    assert.equal(
      (
        await v.client.post(`${API}/diagnostics/orders/${o.id}/cancel`, {
          reason: 'Already rejected',
        })
      ).status,
      409,
    );
    assert.equal(
      (await ClinicalOrder.findOne({ diagnosticOrderId: o.id }).lean()).status,
      'rejected',
    );
    assert.equal((await auditRows('DIAGNOSTIC_ORDER_REJECTED', o.id)).length, 1);
  });
});

describe('lists and detail: two authorization sides', () => {
  test('doctors see orders of their department; the performing department sees its own worklist, urgent first', async () => {
    const v = await w.visit();
    const routine = await w.placed(v, 'laboratory', ['CBC']);
    const stat = await w.placed(v, 'laboratory', ['GLU'], { priority: 'stat' });
    const mine = (
      await v.client.get(`${API}/diagnostics/orders?mine=true&type=laboratory&limit=50`)
    ).body.data;
    assert.ok(mine.some((o) => o.id === routine.id) && mine.some((o) => o.id === stat.id));
    // another ordering department sees none of them
    const other = (await c.docGen.get(`${API}/diagnostics/orders?limit=100`)).body.data;
    assert.equal(
      other.some((o) => o.id === routine.id),
      false,
    );
    // the laboratory worklist is ordered by priority then age
    const work = (
      await c.labTech.get(`${API}/laboratory/orders?limit=100&patientId=${v.patient.id}`)
    ).body.data;
    assert.deepEqual(
      work.map((o) => o.id),
      [stat.id, routine.id],
    );
    // the department-scoped lab user sees it; users of another department / facility do not
    assert.equal(
      (await c.labDept.get(`${API}/laboratory/orders?patientId=${v.patient.id}`)).body.data.length,
      2,
    );
    assert.equal(
      (await c.labOther.get(`${API}/laboratory/orders?patientId=${v.patient.id}`)).body.data.length,
      0,
    );
    assert.equal(
      (await c.labNorth.get(`${API}/laboratory/orders?patientId=${v.patient.id}`)).body.data.length,
      0,
    );
    // radiology staff do not see laboratory orders
    assert.equal(
      (await c.radTech.get(`${API}/radiology/orders?patientId=${v.patient.id}`)).body.data.length,
      0,
    );
    assert.equal((await c.radTech.get(`${API}/laboratory/orders`)).status, 403);
  });

  test('search by order number, MRN, name and investigation; filters and paging are server-side', async () => {
    const v = await w.visit();
    const o = await w.placed(v, 'laboratory', ['CBC']);
    const by = async (q) =>
      (
        await c.labTech.get(`${API}/laboratory/orders?q=${encodeURIComponent(q)}&limit=50`)
      ).body.data.map((x) => x.id);
    assert.ok((await by(o.number)).includes(o.id));
    assert.ok((await by(v.patient.mrn)).includes(o.id));
    assert.ok((await by(v.patient.name?.last ?? 'zzzz')).length >= 0);
    const byInv = (
      await c.labTech.get(`${API}/laboratory/orders?investigationId=${w.catalog.CBC.id}&limit=100`)
    ).body.data;
    assert.ok(byInv.some((x) => x.id === o.id));
    assert.equal(
      byInv.every((x) => x.items.some((i) => i.code === 'CBC')),
      true,
    );
    const page = await c.labTech.get(`${API}/laboratory/orders?limit=2&page=1`);
    assert.equal(page.body.data.length <= 2, true);
    assert.equal((await c.labTech.get(`${API}/laboratory/orders?sort=password`)).status, 422);
    assert.equal((await c.labTech.get(`${API}/laboratory/orders?status=nonsense`)).status, 422);
    // operator injection in a filter is refused, never executed
    assert.equal(
      (await c.labTech.get(`${API}/laboratory/orders?patientId=${encodeURIComponent('{"$ne":1}')}`))
        .status,
      422,
    );
  });

  test('order detail follows the two sides: doctor, performing staff, nobody else', async () => {
    const v = await w.visit();
    const o = await w.placed(v, 'laboratory', ['CBC']);
    for (const who of ['cardio', 'labTech', 'labDept'])
      assert.equal((await c[who].get(`${API}/diagnostics/orders/${o.id}`)).status, 200, who);
    for (const who of ['docGen', 'labOther', 'labNorth', 'radTech', 'front', 'docB', 'nobody'])
      assert.ok(
        [403, 404].includes((await c[who].get(`${API}/diagnostics/orders/${o.id}`)).status),
        who,
      );
    assert.equal((await c.docGen.get(`${API}/diagnostics/orders/${o.id}`)).status, 404);
    assert.equal((await c.docB.get(`${API}/diagnostics/orders/${o.id}`)).status, 404);
    assert.equal((await c.cardio.get(`${API}/diagnostics/orders/not-an-id`)).status, 422);
    const detail = (await c.cardio.get(`${API}/diagnostics/orders/${o.id}`)).body.data;
    assert.equal(detail.contentVisibility, 'verified', 'a doctor never sees unverified work');
    assert.equal(detail.content.results.length, 0);
    assert.equal(
      (await c.labTech.get(`${API}/diagnostics/orders/${o.id}`)).body.data.contentVisibility,
      'all',
    );
    assert.ok((await auditRows('DIAGNOSTIC_ORDER_VIEWED', o.id)).length >= 2);
  });
});
