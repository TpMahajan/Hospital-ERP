import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, buildDiagnosticsWorld } from '../helpers/diagnostics-world.js';
import { codes } from '../helpers/clinical-world.js';
import { DiagnosticLookup } from '../../src/modules/diagnostics/diagnostics.models.js';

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

const body = (over = {}) => ({
  code: `T${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  type: 'laboratory',
  name: 'Test investigation',
  specimenType: 'urine',
  performingDepartmentId: ids.lab,
  ...over,
});

describe('lookups (configurable vocabularies)', () => {
  test('defaults are seeded per organization; staff can read them; only the catalog owner changes them', async () => {
    const res = await c.cardio.get(`${API}/diagnostics/lookups`);
    assert.equal(res.status, 200, res.text);
    const kinds = new Set(res.body.data.map((l) => l.kind));
    assert.deepEqual([...kinds].sort(), ['modality', 'rejection_reason', 'specimen_type']);
    assert.ok(res.body.data.some((l) => l.kind === 'rejection_reason' && l.code === 'hemolysed'));
    assert.equal(
      await DiagnosticLookup.countDocuments({ organizationId: ids.orgA, kind: 'modality' }),
      6,
    );

    assert.equal(
      (await c.cardio.put(`${API}/diagnostics/lookups/modality/pet`, { label: 'PET' })).status,
      403,
    );
    const added = await c.adminA.put(`${API}/diagnostics/lookups/modality/pet`, {
      label: 'PET-CT',
    });
    assert.equal(added.status, 200, added.text);
    const retired = await c.adminA.put(`${API}/diagnostics/lookups/specimen_type/swab`, {
      active: false,
    });
    assert.equal(retired.body.data.active, false);
    const after = (await c.adminA.get(`${API}/diagnostics/lookups?kind=specimen_type`)).body.data;
    assert.equal(
      after.some((l) => l.code === 'swab'),
      false,
      'retired entries are not offered',
    );
    const all = (
      await c.adminA.get(`${API}/diagnostics/lookups?kind=specimen_type&includeInactive=true`)
    ).body.data;
    assert.equal(
      all.some((l) => l.code === 'swab'),
      true,
    );
    // a new modality is usable by the catalog straight away; the retired specimen type is not
    const cat = await c.adminA.post(
      `${API}/diagnostics/catalog`,
      body({
        type: 'radiology',
        specimenType: undefined,
        modality: 'pet',
        performingDepartmentId: ids.rad,
      }),
    );
    assert.equal(cat.status, 201, cat.text);
    const bad = await c.adminA.post(`${API}/diagnostics/catalog`, body({ specimenType: 'swab' }));
    assert.equal(bad.status, 422);
    assert.ok(codes(bad).includes('unknown_lookup'));
    assert.equal((await auditRows('DIAGNOSTIC_LOOKUP_CHANGED')).length >= 2, true);
  });

  test('another organization has its own vocabulary and cannot change this one', async () => {
    const own = await c.adminB.get(`${API}/diagnostics/lookups?kind=modality`);
    assert.equal(own.status, 200, own.text);
    assert.equal(
      own.body.data.some((l) => l.code === 'pet'),
      false,
      'A’s custom modality is not visible to B',
    );
    const mine = await c.adminB.put(`${API}/diagnostics/lookups/modality/xray`, {
      label: 'Radiograph (B)',
    });
    assert.equal(mine.status, 200);
    const aStill = (await c.adminA.get(`${API}/diagnostics/lookups?kind=modality`)).body.data.find(
      (l) => l.code === 'xray',
    );
    assert.equal(aStill.label, 'X-Ray', 'B’s rename never touches A');
    // an organization-A administrator cannot address organization B at all
    assert.equal(
      (await c.adminA.get(`${API}/diagnostics/lookups?organizationId=${ids.orgB}`)).status,
      404,
    );
  });
});

describe('catalog', () => {
  test('the owner creates, edits and retires investigations; code and type are immutable', async () => {
    const created = await c.adminA.post(
      `${API}/diagnostics/catalog`,
      body({
        name: 'Lipid profile',
        fastingRequired: true,
        fastingHours: 12,
        preparation: 'Water only.',
      }),
    );
    assert.equal(created.status, 201, created.text);
    const item = created.body.data;
    assert.deepEqual(item.fasting, { required: true, hours: 12 });
    assert.equal(item.specimenTypeLabel, 'Urine');
    const dup = await c.adminA.post(`${API}/diagnostics/catalog`, body({ code: item.code }));
    assert.equal(dup.status, 409);
    const upd = await c.adminA.patch(`${API}/diagnostics/catalog/${item.id}`, {
      name: 'Lipid profile (fasting)',
      turnaroundMinutes: 90,
    });
    assert.equal(upd.status, 200, upd.text);
    assert.equal(upd.body.data.name, 'Lipid profile (fasting)');
    for (const forbidden of [
      { code: 'NEWCODE' },
      { type: 'radiology' },
      { organizationId: ids.orgB },
    ]) {
      assert.equal(
        (await c.adminA.patch(`${API}/diagnostics/catalog/${item.id}`, forbidden)).status,
        422,
      );
    }
    const off = await c.adminA.post(`${API}/diagnostics/catalog/${item.id}/deactivate`, {
      reason: 'Replaced by the new panel',
    });
    assert.equal(off.body.data.status, 'inactive');
    assert.equal(
      (await c.adminA.post(`${API}/diagnostics/catalog/${item.id}/deactivate`, {})).status,
      409,
    );
    // doctors never see a retired entry; the owner still does
    const seen = (await c.cardio.get(`${API}/diagnostics/catalog?q=lipid`)).body.data;
    assert.equal(seen.length, 0);
    assert.equal((await c.cardio.get(`${API}/diagnostics/catalog/${item.id}`)).status, 404);
    assert.equal(
      (await c.adminA.get(`${API}/diagnostics/catalog?status=inactive&q=lipid`)).body.data.length,
      1,
    );
    const events = (await auditRows('DIAGNOSTIC_CATALOG_UPDATED', item.id))[0];
    assert.deepEqual(events.metadata.changedFields.sort(), ['name', 'turnaroundMinutes']);
  });

  test('result parameters are validated: structure, ranges, qualitative options', async () => {
    const p = (over) => ({ key: 'x', label: 'X', valueType: 'numeric', ...over });
    const cases = [
      [{ parameters: [p({ ranges: [{ low: 10, high: 5 }] })] }, 'low'],
      [{ parameters: [p({ ranges: [{ low: 5, high: 10, criticalLow: 7 }] })] }, 'criticalLow'],
      [{ parameters: [p({ valueType: 'qualitative' })] }, 'options'],
      [
        {
          parameters: [p({ valueType: 'qualitative', options: ['A', 'B'], abnormalValues: ['C'] })],
        },
        'abnormalValues',
      ],
      [{ parameters: [p({ options: ['A', 'B'] })] }, 'options'],
      [{ parameters: [p(), p()] }, 'key'],
      [{ parameters: [p({ valueType: 'text', ranges: [{ low: 1 }] })] }, 'ranges'],
    ];
    for (const [over, field] of cases) {
      const res = await c.adminA.post(`${API}/diagnostics/catalog`, body(over));
      assert.equal(res.status, 422, JSON.stringify(over));
      assert.ok(
        res.body.error.details.some((d) => d.path.includes(field)),
        `${field}: ${res.text}`,
      );
    }
    // imaging has no parameters; laboratory needs a specimen type; fasting hours need "fasting required"
    assert.equal(
      (
        await c.adminA.post(
          `${API}/diagnostics/catalog`,
          body({ type: 'radiology', specimenType: undefined, modality: 'xray', parameters: [p()] }),
        )
      ).status,
      422,
    );
    assert.equal(
      (await c.adminA.post(`${API}/diagnostics/catalog`, body({ specimenType: undefined }))).status,
      422,
    );
    assert.equal(
      (
        await c.adminA.post(
          `${API}/diagnostics/catalog`,
          body({ fastingRequired: false, fastingHours: 6 }),
        )
      ).status,
      422,
    );
  });

  test('access: doctors and lab staff read, only organization-level owners manage; isolation across organizations', async () => {
    for (const who of ['cardio', 'labTech', 'radiologist']) {
      assert.equal((await c[who].get(`${API}/diagnostics/catalog?limit=5`)).status, 200, who);
      assert.equal((await c[who].post(`${API}/diagnostics/catalog`, body())).status, 403, who);
    }
    for (const who of ['front', 'patientUser'])
      assert.equal((await c[who].get(`${API}/diagnostics/catalog`)).status, 403, who);
    // a facility administrator holds no diagnostic.* permission; a facility-scoped LAB role cannot manage an org-wide catalog
    assert.equal((await c.facA1.post(`${API}/diagnostics/catalog`, body())).status, 403);
    // organization B cannot see or change organization A's investigations
    const cbc = w.catalog.CBC;
    const asB = await c.adminB.get(`${API}/diagnostics/catalog/${cbc.id}`);
    assert.equal(asB.status, 404, 'another tenant’s investigation does not exist for B');
    assert.equal(
      (await c.adminB.patch(`${API}/diagnostics/catalog/${cbc.id}`, { name: 'Hijacked' })).status,
      404,
    );
    assert.equal((await c.adminB.get(`${API}/diagnostics/catalog?q=blood`)).body.data.length, 0);
    const bAdmin = await c.platform.get(`${API}/diagnostics/catalog?organizationId=${ids.orgB}`);
    assert.equal(bAdmin.status, 200);
    assert.equal(bAdmin.body.data.length, 0, 'organization B has an empty catalog of its own');
  });

  test('availability: facilityIds limits where an entry may be ordered, and search is server-side', async () => {
    const only = await c.adminA.post(
      `${API}/diagnostics/catalog`,
      body({ name: 'North-only test', facilityIds: [ids.northA] }),
    );
    assert.equal(only.status, 201, only.text);
    const here = (await c.cardio.get(`${API}/diagnostics/catalog?facilityId=${ids.mainA}&q=north`))
      .body.data;
    assert.equal(here.length, 0);
    const there = (
      await c.adminA.get(`${API}/diagnostics/catalog?facilityId=${ids.northA}&q=north`)
    ).body.data;
    assert.equal(there.length, 1);
    const page = await c.cardio.get(
      `${API}/diagnostics/catalog?limit=2&page=1&type=laboratory&sort=name`,
    );
    assert.equal(page.body.data.length, 2);
    assert.ok(page.body.meta.pagination.total >= 4);
    assert.equal(
      (await c.cardio.get(`${API}/diagnostics/catalog?limit=2&sort=password`)).status,
      422,
    );
  });
});
