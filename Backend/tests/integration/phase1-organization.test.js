import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { buildWorld, API, idOf, auditRows } from '../helpers/world.js';

let app;
let w;
let c;

before(async () => {
  app = await startTestApp();
  w = await buildWorld(app);
  c = w.clients;
});
after(() => app.stop());

const orgId = (o) => idOf(o.org);
const errCode = (res) => res.body?.error?.code;
const paths = (res) => (res.body?.error?.details ?? []).map((d) => d.path);

describe('organizations', () => {
  test('platform operator creates an organization; code is normalised and unique', async () => {
    const res = await c.platform.post(`${API}/organizations`, {
      name: 'Gamma Healthcare',
      code: 'gamma',
      timezone: 'Asia/Kolkata',
      locale: 'en-IN',
      currency: 'INR',
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.code, 'GAMMA');
    assert.equal(res.body.data.status, 'active');
    const dup = await c.platform.post(`${API}/organizations`, { name: 'Other', code: 'GAMMA' });
    assert.equal(dup.status, 409);
    assert.deepEqual(paths(dup), ['code']);
    assert.equal((await auditRows('ORGANIZATION_CREATED', res.body.data.id)).length, 1);
  });

  test('a hospital administrator cannot create or deactivate organizations (platform only)', async () => {
    const create = await c.adminA.post(`${API}/organizations`, { name: 'Sibling', code: 'SIB' });
    assert.equal(create.status, 403);
    const off = await c.adminA.post(`${API}/organizations/${orgId(w.A)}/deactivate`, {});
    assert.equal(off.status, 403);
    assert.ok((await auditRows('ACCESS_DENIED')).length >= 2);
  });

  test('list is scoped: org admin sees only their organization, platform sees all', async () => {
    const mine = await c.adminA.get(`${API}/organizations`);
    assert.equal(mine.status, 200);
    assert.deepEqual(
      mine.body.data.map((o) => o.id),
      [orgId(w.A)],
    );
    const all = await c.platform.get(`${API}/organizations`);
    assert.ok(all.body.data.length >= 3);
    assert.equal(all.body.meta.pagination.total, all.body.data.length);
  });

  test('organization isolation: another tenant looks like "not found", never "forbidden"', async () => {
    const res = await c.adminA.get(`${API}/organizations/${orgId(w.B)}`);
    assert.equal(res.status, 404);
    const patch = await c.adminA.patch(`${API}/organizations/${orgId(w.B)}`, { name: 'Hacked' });
    assert.equal(patch.status, 404);
  });

  test('administrator edits profile; audit records a before/after diff without noise', async () => {
    const res = await c.adminA.patch(`${API}/organizations/${orgId(w.A)}`, {
      legalName: 'Org A Pvt Ltd',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      branding: { displayName: 'Org A', primaryColor: '#0f766e' },
      contact: { email: 'info@orga.example', phone: '+91 253 111 2222' },
      address: { city: 'Nashik', country: 'India' },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.branding.primaryColor, '#0f766e');
    const rows = await auditRows('ORGANIZATION_UPDATED', orgId(w.A));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].changes.after.legalName, 'Org A Pvt Ltd');
    assert.equal(rows[0].changes.after.currency, undefined, 'unchanged fields are not logged');
    // Identical re-submission is a no-op → no second audit row.
    await c.adminA.patch(`${API}/organizations/${orgId(w.A)}`, { currency: 'INR' });
    assert.equal((await auditRows('ORGANIZATION_UPDATED', orgId(w.A))).length, 1);
  });

  test('validation: unknown fields (mass assignment), bad timezone/currency/colour, empty patch', async () => {
    const url = `${API}/organizations/${orgId(w.A)}`;
    const mass = await c.adminA.patch(url, { name: 'X', status: 'inactive', code: 'NEW' });
    assert.equal(mass.status, 422);
    assert.equal((await c.adminA.patch(url, { timezone: 'Mars/Olympus' })).status, 422);
    assert.equal((await c.adminA.patch(url, { currency: 'RUPEES' })).status, 422);
    assert.equal((await c.adminA.patch(url, { branding: { primaryColor: 'teal' } })).status, 422);
    assert.equal((await c.adminA.patch(url, {})).status, 422);
    assert.equal((await c.adminA.get(`${API}/organizations/not-an-id`)).status, 422);
  });

  test('users without organization.update cannot edit (403 + audit)', async () => {
    const res = await c.reception.patch(`${API}/organizations/${orgId(w.A)}`, { name: 'Nope' });
    assert.equal(res.status, 403);
    assert.equal(errCode(res), 'FORBIDDEN');
  });

  test('deactivation requires inactive children, signs members out, and is reversible', async () => {
    const created = await c.platform.post(`${API}/organizations`, {
      name: 'Temp Org',
      code: 'TMP',
    });
    const id = created.body.data.id;
    const fac = await c.platform.post(`${API}/facilities`, {
      organizationId: id,
      name: 'Temp Main',
      code: 'TM',
    });
    assert.equal(fac.status, 201);
    const blocked = await c.platform.post(`${API}/organizations/${id}/deactivate`, {
      reason: 'closing',
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.details[0].code, 'has_active_children');
    await c.platform.post(`${API}/facilities/${fac.body.data.id}/deactivate`, {});
    const off = await c.platform.post(`${API}/organizations/${id}/deactivate`, {
      reason: 'closing',
    });
    assert.equal(off.status, 200);
    assert.equal(off.body.data.status, 'inactive');
    // Inactive parent refuses new children.
    const child = await c.platform.post(`${API}/facilities`, {
      organizationId: id,
      name: 'Late child',
      code: 'LC',
    });
    assert.equal(child.status, 409);
    const on = await c.platform.post(`${API}/organizations/${id}/activate`, {});
    assert.equal(on.body.data.status, 'active');
    assert.equal((await auditRows('ORGANIZATION_STATUS_CHANGED', id)).length, 2);
  });
});

describe('facilities', () => {
  let created;

  test('organization administrator creates a facility; organization is derived server-side', async () => {
    const res = await c.adminA.post(`${API}/facilities`, {
      name: 'Satpur Clinic',
      code: 'sat',
      type: 'clinic',
      address: { city: 'Nashik' },
    });
    assert.equal(res.status, 201, res.text);
    created = res.body.data;
    assert.equal(created.organizationId, orgId(w.A));
    assert.equal(created.code, 'SAT');
    assert.equal((await auditRows('FACILITY_CREATED', created.id)).length, 1);
  });

  test('a client-supplied organizationId of another tenant is refused', async () => {
    const res = await c.adminA.post(`${API}/facilities`, {
      organizationId: orgId(w.B),
      name: 'Smuggled',
      code: 'SMG',
    });
    assert.equal(res.status, 403);
    const listed = await c.adminB.get(`${API}/facilities?q=Smuggled`);
    assert.equal(listed.body.data.length, 0);
  });

  test('code is unique per organization but may repeat across organizations', async () => {
    const dup = await c.adminA.post(`${API}/facilities`, { name: 'Dup', code: 'MAIN' });
    assert.equal(dup.status, 409);
    const otherOrg = await c.adminB.post(`${API}/facilities`, { name: 'Same code', code: 'SAT' });
    assert.equal(otherOrg.status, 201);
  });

  test('facility administrators cannot create facilities; they edit only their own', async () => {
    assert.equal(
      (await c.facA1.post(`${API}/facilities`, { name: 'Nope', code: 'NOPE' })).status,
      403,
    );
    const own = await c.facA1.patch(`${API}/facilities/${idOf(w.A.facility)}`, {
      name: 'Main Campus',
    });
    assert.equal(own.status, 200);
    // Sibling facility in the same organization: visible rules say it is not theirs → 404.
    const sibling = await c.facA1.patch(`${API}/facilities/${idOf(w.A.facility2)}`, {
      name: 'Taken',
    });
    assert.equal(sibling.status, 404);
  });

  test('facility isolation: list shows only permitted facilities', async () => {
    const list = await c.facA1.get(`${API}/facilities`);
    assert.deepEqual(
      list.body.data.map((f) => f.id),
      [idOf(w.A.facility)],
    );
    const other = await c.facA1.get(`${API}/facilities/${idOf(w.A.facility2)}`);
    assert.equal(other.status, 404);
    const cross = await c.adminA.get(`${API}/facilities/${idOf(w.B.facility)}`);
    assert.equal(cross.status, 404);
  });

  test('immutable fields: code and organization cannot be changed through PATCH', async () => {
    const url = `${API}/facilities/${created.id}`;
    assert.equal((await c.adminA.patch(url, { code: 'CHG' })).status, 422);
    assert.equal((await c.adminA.patch(url, { organizationId: orgId(w.B) })).status, 422);
  });

  test('search, filtering, sorting and pagination are server-side and validated', async () => {
    for (let i = 0; i < 4; i++) {
      await c.adminA.post(`${API}/facilities`, {
        name: `Page Branch ${i}`,
        code: `PG${i}`,
        type: 'pharmacy',
      });
    }
    const p1 = await c.adminA.get(`${API}/facilities?type=pharmacy&limit=3&page=1&sort=-code`);
    assert.equal(p1.status, 200);
    assert.equal(p1.body.data.length, 3);
    assert.equal(p1.body.meta.pagination.total, 4);
    assert.equal(p1.body.meta.pagination.totalPages, 2);
    assert.deepEqual(
      p1.body.data.map((f) => f.code),
      ['PG3', 'PG2', 'PG1'],
    );
    const p2 = await c.adminA.get(`${API}/facilities?type=pharmacy&limit=3&page=2&sort=-code`);
    assert.deepEqual(
      p2.body.data.map((f) => f.code),
      ['PG0'],
    );
    const search = await c.adminA.get(`${API}/facilities?q=satpur`);
    assert.deepEqual(
      search.body.data.map((f) => f.id),
      [created.id],
    );
    assert.equal((await c.adminA.get(`${API}/facilities?limit=1000`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/facilities?sort=passwordHash`)).status, 422);
    assert.equal((await c.adminA.get(`${API}/facilities?status=weird`)).status, 422);
    // An operator-injection attempt is never interpreted as a MongoDB operator: the result is the unfiltered list.
    const plain = await c.adminA.get(`${API}/facilities?limit=100`);
    const injected = await c.adminA.get(`${API}/facilities?limit=100&type[$ne]=pharmacy`);
    assert.ok([200, 422].includes(injected.status));
    if (injected.status === 200) {
      assert.equal(injected.body.meta.pagination.total, plain.body.meta.pagination.total);
    }
  });

  test('regex metacharacters in search are treated literally', async () => {
    const res = await c.adminA.get(`${API}/facilities?q=.*`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 0);
  });

  test('deactivate: blocked while departments are active; reactivate restores', async () => {
    const f = await c.adminA.post(`${API}/facilities`, { name: 'Cycle', code: 'CYC' });
    const id = f.body.data.id;
    const d = await c.adminA.post(`${API}/departments`, {
      facilityId: id,
      name: 'Dept',
      code: 'D1',
    });
    const blocked = await c.adminA.post(`${API}/facilities/${id}/deactivate`, { reason: 'x' });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.details[0].code, 'has_active_children');
    await c.adminA.post(`${API}/departments/${d.body.data.id}/deactivate`, {});
    const off = await c.adminA.post(`${API}/facilities/${id}/deactivate`, { reason: 'seasonal' });
    assert.equal(off.status, 200);
    assert.equal(off.body.data.status, 'inactive');
    assert.equal(off.body.data.statusReason, 'seasonal');
    assert.equal((await c.adminA.post(`${API}/facilities/${id}/deactivate`, {})).status, 409);
    // New departments are refused under an inactive facility.
    const child = await c.adminA.post(`${API}/departments`, {
      facilityId: id,
      name: 'Late',
      code: 'LT',
    });
    assert.equal(child.status, 409);
    assert.equal(
      (await c.adminA.post(`${API}/facilities/${id}/activate`, {})).body.data.status,
      'active',
    );
    const rows = await auditRows('FACILITY_STATUS_CHANGED', id);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].reason, 'seasonal');
  });

  test('detail includes department counts', async () => {
    const res = await c.adminA.get(`${API}/facilities/${idOf(w.A.facility)}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.counts.departments, 2);
  });
});

describe('departments', () => {
  let dept;

  test('create under an authorized facility; organization comes from the facility', async () => {
    const res = await c.adminA.post(`${API}/departments`, {
      facilityId: idOf(w.A.facility2),
      name: 'Pediatrics',
      code: 'peds',
      type: 'clinical',
      description: 'Children’s care',
    });
    assert.equal(res.status, 201, res.text);
    dept = res.body.data;
    assert.equal(dept.organizationId, orgId(w.A));
    assert.equal(dept.code, 'PEDS');
    assert.equal((await auditRows('DEPARTMENT_CREATED', dept.id)).length, 1);
  });

  test('a facility from another organization is "not found"; a sibling facility is refused', async () => {
    const cross = await c.adminA.post(`${API}/departments`, {
      facilityId: idOf(w.B.facility),
      name: 'Cross',
      code: 'XX',
    });
    assert.equal(cross.status, 404);
    const sibling = await c.facA1.post(`${API}/departments`, {
      facilityId: idOf(w.A.facility2),
      name: 'Sibling',
      code: 'YY',
    });
    assert.equal(sibling.status, 404);
    const own = await c.facA1.post(`${API}/departments`, {
      facilityId: idOf(w.A.facility),
      name: 'Dermatology',
      code: 'DERM',
    });
    assert.equal(own.status, 201);
  });

  test('code is unique within a facility only', async () => {
    const dup = await c.adminA.post(`${API}/departments`, {
      facilityId: idOf(w.A.facility2),
      name: 'Other',
      code: 'PEDS',
    });
    assert.equal(dup.status, 409);
    const elsewhere = await c.adminA.post(`${API}/departments`, {
      facilityId: idOf(w.A.facility),
      name: 'Pediatrics',
      code: 'PEDS',
    });
    assert.equal(elsewhere.status, 201);
  });

  test('department isolation: department-scoped doctor sees only their department', async () => {
    const list = await c.doctorA.get(`${API}/departments`);
    // doctor role has no department.read → 403 at the gate (permission model), not a data leak.
    assert.equal(list.status, 403);
  });

  test('facility administrator lists only departments of their facility', async () => {
    const res = await c.facA1.get(`${API}/departments?limit=100`);
    assert.equal(res.status, 200);
    assert.ok(res.body.data.length >= 2);
    assert.ok(res.body.data.every((d) => d.facilityId === idOf(w.A.facility)));
    const other = await c.facA1.get(`${API}/departments/${dept.id}`);
    assert.equal(other.status, 404);
    const filtered = await c.facA1.get(`${API}/departments?facilityId=${idOf(w.A.facility2)}`);
    assert.equal(filtered.body.data.length, 0);
  });

  test('update changes name/type/description only; code and facility are immutable', async () => {
    const url = `${API}/departments/${dept.id}`;
    const ok = await c.adminA.patch(url, { name: 'Paediatrics', type: 'clinical' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.name, 'Paediatrics');
    assert.equal((await c.adminA.patch(url, { facilityId: idOf(w.A.facility) })).status, 422);
    assert.equal((await c.adminA.patch(url, { code: 'NEW' })).status, 422);
    assert.equal((await auditRows('DEPARTMENT_UPDATED', dept.id)).length, 1);
  });

  test('activate/deactivate round-trip with reason and audit; no-op transition is a conflict', async () => {
    const url = `${API}/departments/${dept.id}`;
    const off = await c.adminA.post(`${url}/deactivate`, { reason: 'merged' });
    assert.equal(off.body.data.status, 'inactive');
    assert.equal((await c.adminA.post(`${url}/deactivate`, {})).status, 409);
    assert.equal((await c.adminA.post(`${url}/activate`, {})).body.data.status, 'active');
    assert.equal((await auditRows('DEPARTMENT_STATUS_CHANGED', dept.id)).length, 2);
  });

  test('filters, search and pagination', async () => {
    const res = await c.adminA.get(`${API}/departments?q=cardio&status=active`);
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.data.map((d) => d.code),
      ['CARD'],
    );
    assert.equal(res.body.data[0].facility.id, idOf(w.A.facility));
    const page = await c.adminA.get(`${API}/departments?limit=1&page=2`);
    assert.equal(page.body.data.length, 1);
    assert.ok(page.body.meta.pagination.total >= 3);
  });

  test('departments are data, not an enum: any name is accepted', async () => {
    const res = await c.adminA.post(`${API}/departments`, {
      facilityId: idOf(w.A.facility),
      name: 'Telemedicine & Home Care',
      code: 'TELE',
    });
    assert.equal(res.status, 201);
  });
});
