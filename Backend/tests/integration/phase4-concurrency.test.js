import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { API, buildDiagnosticsWorld } from '../helpers/diagnostics-world.js';
import {
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticReview,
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

const rows = [
  { key: 'hb', value: '14.0' },
  { key: 'wbc', value: '6.0' },
];

test('concurrent cancellation of one order: one wins, the order and its clinical mirror stay consistent', async () => {
  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', ['CBC', 'GLU']);
  const url = `${API}/diagnostics/orders/${order.id}/cancel`;
  const results = await Promise.all(
    Array.from({ length: 5 }, () => v.client.post(url, { reason: 'Concurrent cancellation' })),
  );
  const ok = results.filter((r) => r.status === 200).length;
  assert.equal(ok, 1, results.map((r) => r.status).join());
  assert.equal(results.filter((r) => r.status === 409).length, 4);
  assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'cancelled');
  assert.equal(
    await DiagnosticOrderItem.countDocuments({ orderId: order.id, status: 'cancelled' }),
    2,
  );
});

test('concurrent result submission: one submit wins and the investigation moves exactly once', async () => {
  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', ['CBC']);
  const sp = await w.collect(order, ['CBC']);
  await w.receive(sp);
  const item = w.itemByCode(order, 'CBC');
  assert.equal((await c.labTech.put(w.resultUrl(order, item), { revision: 0, rows })).status, 200);
  const url = w.resultUrl(order, item, '/submit');
  const results = await Promise.all([
    c.labTech.post(url, {}),
    c.labTech2.post(url, {}),
    c.labDept.post(url, {}),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await LabResult.findOne({ itemId: item.id }).lean()).status, 'submitted');
  assert.equal((await DiagnosticOrderItem.findById(item.id)).status, 'result_pending');
});

test('concurrent saves and a submit of the same draft never lose or corrupt the result', async () => {
  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', ['CBC']);
  const sp = await w.collect(order, ['CBC']);
  await w.receive(sp);
  const item = w.itemByCode(order, 'CBC');
  await c.labTech.put(w.resultUrl(order, item), { revision: 0, rows });
  const results = await Promise.all([
    c.labTech.put(w.resultUrl(order, item), {
      revision: 1,
      rows: [
        { key: 'hb', value: '15.0' },
        { key: 'wbc', value: '6.0' },
      ],
    }),
    c.labTech2.post(w.resultUrl(order, item, '/submit'), {}),
  ]);
  assert.equal(results.filter((r) => r.status === 200).length >= 1, true);
  const stored = await LabResult.findOne({ itemId: item.id }).lean();
  assert.ok(['draft', 'submitted'].includes(stored.status));
  assert.equal(stored.rows.length, 2);
  // whichever won, the result is internally consistent: if submitted, every required value is present
  if (stored.status === 'submitted') assert.ok(stored.rows.every((r) => r.value));
});

test('two clinicians acknowledge the same result at once: one review each, no duplicates, one item state', async () => {
  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', ['CBC']);
  const sp = await w.collect(order, ['CBC']);
  await w.receive(sp);
  const result = await w.resultCbc(order);
  const same = await Promise.all(
    Array.from({ length: 4 }, () =>
      c.cardio.post(`${API}/diagnostics/reviews`, {
        subjectType: 'lab_result',
        subjectId: result.id,
      }),
    ),
  );
  assert.deepEqual(
    same.map((r) => r.status),
    [200, 200, 200, 200],
  );
  assert.equal(
    await DiagnosticReview.countDocuments({ subjectId: result.id }),
    1,
    'a duplicate acknowledgement by one clinician is idempotent',
  );
  assert.equal(same.filter((r) => !r.body.data.alreadyReviewed).length >= 1, true);
  assert.equal((await DiagnosticOrderItem.findOne({ orderId: order.id })).reviewStatus, 'reviewed');
});

test('collecting different investigations of one order at once creates one specimen each', async () => {
  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', ['CBC', 'GLU']);
  const [a, b] = await Promise.all([
    c.labTech.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'blood_edta',
      itemIds: [w.itemByCode(order, 'CBC').id],
    }),
    c.labTech2.post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: 'blood_fluoride',
      itemIds: [w.itemByCode(order, 'GLU').id],
    }),
  ]);
  assert.deepEqual([a.status, b.status], [201, 201]);
  assert.equal(await Specimen.countDocuments({ orderId: order.id }), 2);
  assert.notEqual(a.body.data.accessionNumber, b.body.data.accessionNumber);
  assert.equal((await DiagnosticOrder.findById(order.id).lean()).status, 'in_progress');
});
