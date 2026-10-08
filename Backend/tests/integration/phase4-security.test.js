import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { API, buildDiagnosticsWorld, pdfBytes } from '../helpers/diagnostics-world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { listApiRoutes } from '../../src/docs/route-list.js';

let app;
let w;
let c;
let fx; // fixtures: one of everything

before(async () => {
  app = await startTestApp();
  w = await buildDiagnosticsWorld(app);
  c = w.clients;

  const v = await w.visit();
  const order = await w.placed(v, 'laboratory', ['CBC']);
  const sp = await w.collect(order, ['CBC']);
  await w.receive(sp);
  const result = await w.resultCbc(order);
  const rv = await w.visit();
  const rOrder = await w.placed(rv, 'radiology', ['CXR']);
  const { study, report } = await w.studyFlow(rOrder, 'CXR');
  const up = await c.labTech.request(
    'POST',
    `${API}/diagnostics/orders/${order.id}/attachments?filename=a.pdf`,
    {
      raw: pdfBytes(),
      headers: { 'Content-Type': 'application/pdf' },
    },
  );
  fx = {
    v,
    order,
    item: w.itemByCode(order, 'CBC'),
    specimen: sp,
    result,
    rv,
    rOrder,
    study,
    report,
    attachment: up.body.data,
    catalogItem: w.catalog.CBC,
  };
});
after(() => app.stop());

/** Every diagnostics endpoint with a valid-looking request. [method, path, body?] */
const endpoints = () => {
  const o = fx.order.id;
  const i = fx.item.id;
  const s = fx.specimen.id;
  const st = fx.study.id;
  const ro = fx.rOrder.id;
  return [
    ['GET', `/diagnostics/orders/${o}`],
    ['PATCH', `/diagnostics/orders/${o}`, { priority: 'stat' }],
    ['POST', `/diagnostics/orders/${o}/cancel`, { reason: 'probe cancel' }],
    ['GET', `/diagnostics/orders/${o}/attachments`],
    ['GET', `/diagnostics/orders/${o}/attachments/${fx.attachment.id}/url`],
    [
      'DELETE',
      `/diagnostics/orders/${o}/attachments/${fx.attachment.id}`,
      { reason: 'probe delete' },
    ],
    ['GET', `/diagnostics/patients/${fx.v.patient.id}`],
    ['POST', '/diagnostics/reviews', { subjectType: 'lab_result', subjectId: fx.result.id }],
    ['GET', `/laboratory/orders/${o}`],
    ['POST', `/laboratory/orders/${o}/accept`, {}],
    ['POST', `/laboratory/orders/${o}/reject`, { reason: 'probe reject' }],
    ['POST', `/laboratory/orders/${o}/specimens`, { specimenType: 'blood_edta', itemIds: [i] }],
    ['GET', `/laboratory/orders/${o}/report`],
    ['GET', `/laboratory/specimens/${s}`],
    ['GET', `/laboratory/specimens/${s}/label`],
    ['POST', `/laboratory/specimens/${s}/receive`, {}],
    ['POST', `/laboratory/specimens/${s}/process`, {}],
    ['POST', `/laboratory/specimens/${s}/reject`, { reasonCode: 'hemolysed' }],
    ['GET', `/laboratory/orders/${o}/items/${i}/result`],
    ['PUT', `/laboratory/orders/${o}/items/${i}/result`, { revision: 0, rows: [] }],
    ['POST', `/laboratory/orders/${o}/items/${i}/result/submit`, {}],
    ['POST', `/laboratory/orders/${o}/items/${i}/result/return`, { reason: 'probe return' }],
    ['POST', `/laboratory/orders/${o}/items/${i}/result/verify`, {}],
    [
      'POST',
      `/laboratory/orders/${o}/items/${i}/result/amend`,
      { contentVersion: 1, rows: [], reason: 'probe amend' },
    ],
    ['GET', `/laboratory/orders/${o}/items/${i}/result/history`],
    ['GET', `/radiology/orders/${ro}`],
    ['POST', `/radiology/orders/${ro}/accept`, {}],
    [
      'POST',
      `/radiology/orders/${ro}/items/${fx.rOrder.items[0].id}/schedule`,
      { scheduledStart: new Date(Date.now() + 3600e3).toISOString() },
    ],
    ['GET', `/radiology/studies/${st}`],
    [
      'POST',
      `/radiology/studies/${st}/reschedule`,
      { scheduledStart: new Date(Date.now() + 7200e3).toISOString() },
    ],
    ['POST', `/radiology/studies/${st}/start`, {}],
    ['POST', `/radiology/studies/${st}/complete`, {}],
    ['POST', `/radiology/studies/${st}/cancel`, { reason: 'probe cancel' }],
    ['PUT', `/radiology/studies/${st}/report`, { revision: 0 }],
    ['POST', `/radiology/studies/${st}/report/submit`, {}],
    ['POST', `/radiology/studies/${st}/report/return`, { reason: 'probe return' }],
    ['POST', `/radiology/studies/${st}/report/verify`, {}],
    [
      'POST',
      `/radiology/studies/${st}/report/amend`,
      { contentVersion: 1, findings: 'x', impression: 'y', reason: 'probe amend' },
    ],
    ['GET', `/radiology/studies/${st}/report/history`],
    ['GET', `/me/diagnostics/${o}`],
    ['GET', `/me/diagnostics/${o}/documents/${fx.attachment.id}/url`],
  ];
};

const call = (client, [method, path, body]) =>
  client.request(method, `${API}${path}`, body === undefined ? {} : { body });

describe('outsiders never reach another scope’s diagnostics', () => {
  // Each actor is outside the order's scope in a different way.
  const outsiders = {
    docB: 'a doctor of another organization',
    labNorth: 'laboratory staff of another facility',
    labOther: 'a laboratory technician of another department',
    radOther: 'a radiology technician of another department',
    docGen: 'a doctor of another ordering department',
    front: 'reception',
    nobody: 'a user with no role',
    patientUser: 'a patient (not the order’s patient)',
  };
  for (const [who, label] of Object.entries(outsiders))
    test(`${label}: every endpoint refuses (403/404) and changes nothing`, async () => {
      const before = await AuditLog.countDocuments({
        event:
          /^(LAB_|SPECIMEN_|RADIOLOGY_|DIAGNOSTIC_ORDER_(PLACED|CANCELLED|ACCEPTED|REJECTED|UPDATED))/,
      });
      for (const ep of endpoints()) {
        const res = await call(c[who], ep);
        assert.ok(
          [403, 404].includes(res.status),
          `${who} ${ep[0]} ${ep[1]} → ${res.status} ${res.text}`,
        );
      }
      const after = await AuditLog.countDocuments({
        event:
          /^(LAB_|SPECIMEN_|RADIOLOGY_|DIAGNOSTIC_ORDER_(PLACED|CANCELLED|ACCEPTED|REJECTED|UPDATED))/,
      });
      assert.equal(after, before, 'a refused request leaves no operational audit event');
    });

  test('nothing was changed by all that probing', async () => {
    const o = (await c.labVerifier.get(`${API}/diagnostics/orders/${fx.order.id}`)).body.data;
    assert.equal(o.status, 'completed');
    const st = (await c.radiologist.get(`${API}/radiology/studies/${fx.study.id}`)).body.data;
    assert.equal(st.study.status, 'completed');
    assert.equal(st.report.status, 'verified');
    assert.equal(
      (await c.cardio.get(`${API}/diagnostics/orders/${fx.order.id}`)).body.data.content.results[0]
        .contentVersion,
      1,
    );
  });
});

describe('no enumeration, no unauthenticated access', () => {
  test('an order in another tenant answers exactly like one that does not exist', async () => {
    const ghost = '64b64b64b64b64b64b64b64b';
    const probes = [
      (id) => ['GET', `/diagnostics/orders/${id}`],
      (id) => ['GET', `/laboratory/orders/${id}/report`],
      (id) => ['GET', `/laboratory/specimens/${id}`],
      (id) => ['GET', `/radiology/studies/${id}`],
      (id) => ['GET', `/diagnostics/patients/${id}`],
      (id) => ['GET', `/me/diagnostics/${id}`],
    ];
    const ids = [
      fx.order.id,
      fx.order.id,
      fx.specimen.id,
      fx.study.id,
      fx.v.patient.id,
      fx.order.id,
    ];
    for (const [n, probe] of probes.entries()) {
      const real = await call(c.docB, probe(ids[n]));
      const none = await call(c.docB, probe(ghost));
      assert.equal(real.status, none.status, probe(ids[n])[1]);
      assert.equal(
        JSON.stringify({ ...real.body, requestId: 0 }),
        JSON.stringify({ ...none.body, requestId: 0 }),
        `${probe(ids[n])[1]} must not distinguish "other tenant" from "nothing"`,
      );
    }
  });

  test('every diagnostics route requires a valid access token', async () => {
    const mounts = listApiRoutes(app.app).filter((r) =>
      /^\/(diagnostics|laboratory|radiology|me\/diagnostics)/.test(r.path),
    );
    assert.ok(mounts.length >= 60, `found ${mounts.length} diagnostics routes`);
    const bare = app.client();
    for (const r of mounts) {
      const path = r.path
        .replace(/\{[A-Za-z]+\}/g, '64b64b64b64b64b64b64b64b')
        .replace('{kind}', 'modality');
      const res = await bare.request(r.method.toUpperCase(), `${API}${path}`, {
        body: ['post', 'put', 'patch', 'delete'].includes(r.method) ? {} : undefined,
      });
      assert.equal(res.status, 401, `${r.method} ${r.path}`);
    }
  });

  test('malformed ids are rejected before any lookup', async () => {
    const probes = [
      ['cardio', '/diagnostics/orders/xyz'],
      ['labTech', '/laboratory/specimens/%24ne'],
      ['radiologist', '/radiology/studies/123'],
      ['cardio', '/diagnostics/patients/%7B%7D'],
      ['patientUser', '/me/diagnostics/null'],
    ];
    for (const [who, path] of probes)
      assert.equal((await c[who].get(`${API}${path}`)).status, 422, path);
  });
});

describe('request hygiene', () => {
  test('MongoDB operators in bodies and queries are refused or inert', async () => {
    const o = fx.order.id;
    const inject = [
      [
        'POST',
        `/laboratory/orders/${o}/specimens`,
        { specimenType: { $ne: null }, itemIds: [fx.item.id] },
      ],
      ['POST', `/diagnostics/orders/${o}/cancel`, { reason: { $gt: '' } }],
      ['POST', '/diagnostics/reviews', { subjectType: 'lab_result', subjectId: { $ne: null } }],
      [
        'PUT',
        `/laboratory/orders/${o}/items/${fx.item.id}/result`,
        { revision: { $gte: 0 }, rows: [] },
      ],
    ];
    for (const ep of inject) {
      const res = await call(c.labTech, ep);
      assert.ok([400, 403, 404, 422].includes(res.status), `${ep[1]} → ${res.status}`);
      assert.notEqual(res.status, 200);
    }
    const q = await c.labTech.get(`${API}/laboratory/orders?status[$ne]=completed&patientId[$gt]=`);
    assert.ok([200, 422].includes(q.status));
    if (q.status === 200)
      assert.ok(
        q.body.data.every((x) =>
          [
            'placed',
            'accepted',
            'completed',
            'in_progress',
            'result_pending',
            'scheduled',
            'cancelled',
            'rejected',
          ].includes(x.status),
        ),
      );
    // clients cannot choose scope, status or authorship
    const v = await w.visit();
    const res = await v.client.post(`${API}/diagnostics/orders`, {
      encounterId: v.encounterId,
      type: 'laboratory',
      items: [{ investigationId: w.catalog.CBC.id }],
      facilityId: w.ids.northA,
      organizationId: w.ids.orgB,
      orderedBy: String(w.users.cardio2._id),
      patientId: fx.v.patient.id,
    });
    assert.equal(res.status, 422);
  });

  test('errors never leak internals; logs and audit rows hold no results, names or free text', async () => {
    const res = await c.labTech.put(
      `${API}/laboratory/orders/${fx.order.id}/items/${fx.item.id}/result`,
      { revision: 0, rows: [{ key: 'hb', value: 'x'.repeat(600) }] },
    );
    assert.equal(res.status, 422);
    assert.equal(/stack|mongoose|MongoServerError|at \w+ \(/.test(res.text), false);
    const audit = JSON.stringify(
      await AuditLog.find({ event: /^(LAB_|RADIOLOGY_|SPECIMEN_|DIAGNOSTIC_)/ }).lean(),
    );
    for (const secret of [
      fx.v.patient.mrn,
      'Lung fields are clear',
      'Normal chest radiograph',
      'Haemoglobin',
      fx.v.patient.name?.first ?? 'zzzz-none',
    ])
      assert.equal(audit.includes(secret), false, secret);
  });
});
