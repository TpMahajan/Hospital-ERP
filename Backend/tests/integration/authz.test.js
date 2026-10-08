import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, createUser, createOrg } from '../helpers/harness.js';
import { Role } from '../../src/modules/rbac/rbac.models.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';

let app;
let A; // org A
let B; // org B
let clients = {};
let customRoleA;
let customRoleB;
let b1UserId;

async function loginAs(key, email, userOpts) {
  await createUser(app.hasher, { email, ...userOpts });
  const c = app.client();
  const res = await c.login(email);
  assert.equal(res.status, 200, `login ${email}`);
  clients[key] = c;
}

before(async () => {
  app = await startTestApp();
  A = await createOrg('ORGA');
  B = await createOrg('ORGB');

  const orgScope = (o) => ({ organizationId: o.org._id });
  await loginAs('platform', 'root@z.example', {
    roleKey: 'super_admin',
    scope: { organizationId: null },
  });
  await loginAs('adminA', 'admin@a.example', {
    roleKey: 'hospital_admin',
    scope: orgScope(A),
    organizationId: A.org._id,
  });
  await loginAs('adminB', 'admin@b.example', {
    roleKey: 'hospital_admin',
    scope: orgScope(B),
    organizationId: B.org._id,
  });
  await loginAs('facAdminA1', 'fac1@a.example', {
    roleKey: 'facility_admin',
    scope: { organizationId: A.org._id, facilityIds: [A.facility._id] },
    organizationId: A.org._id,
  });
  await loginAs('receptionA', 'reception@a.example', {
    roleKey: 'receptionist',
    scope: { organizationId: A.org._id, facilityIds: [A.facility._id] },
    organizationId: A.org._id,
  });
  await loginAs('nobody', 'norole@a.example', { organizationId: A.org._id });
  const b1 = await createUser(app.hasher, {
    email: 'b1@b.example',
    roleKey: 'doctor',
    scope: orgScope(B),
    organizationId: B.org._id,
  });
  b1UserId = String(b1._id);

  customRoleA = await Role.create({
    organizationId: A.org._id,
    key: 'a_custom',
    name: 'A Custom',
    permissions: ['patient.read'],
  });
  customRoleB = await Role.create({
    organizationId: B.org._id,
    key: 'b_custom',
    name: 'B Custom',
    permissions: ['patient.read'],
  });

  // Audit fixtures across scopes (written after the login-generated entries).
  const rec = (o) =>
    app.container.audit.record({ event: 'RECORD_CREATED', actor: { userId: b1._id }, ...o });
  await rec({
    organizationId: A.org._id,
    facilityId: A.facility._id,
    target: { type: 'T', id: 'a-f1' },
  });
  await rec({
    organizationId: A.org._id,
    facilityId: A.facility2._id,
    target: { type: 'T', id: 'a-f2' },
  });
  await rec({ organizationId: A.org._id, target: { type: 'T', id: 'a-org' } });
  await rec({ organizationId: B.org._id, target: { type: 'T', id: 'b-org' } });
  await rec({ organizationId: null, target: { type: 'T', id: 'platform' } });
});
after(() => app.stop());

const targets = async (client, query = '') => {
  const res = await client.get(`/api/v1/audit/logs?targetType=T&limit=100${query}`);
  assert.equal(res.status, 200, res.text);
  return res.body.data.map((e) => e.target.id).sort();
};

describe('authentication gate', () => {
  for (const path of ['/api/v1/roles', '/api/v1/permissions', '/api/v1/audit/logs']) {
    test(`GET ${path} without a token is 401`, async () => {
      const res = await app.client().get(path);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHENTICATED');
      assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    });
  }
});

describe('permission gate (route level)', () => {
  test('a user without the permission gets 403 and an ACCESS_DENIED audit entry', async () => {
    const res = await clients.receptionA.get('/api/v1/roles');
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'FORBIDDEN');
    const entry = await AuditLog.findOne({ event: 'ACCESS_DENIED' }).sort({ createdAt: -1 }).lean();
    assert.equal(entry.outcome, 'denied');
    assert.deepEqual(entry.metadata.required, ['role.read']);
    assert.ok(entry.actor.userId);
  });

  test('a user with no roles at all can authenticate but is denied everywhere', async () => {
    assert.equal((await clients.nobody.get('/api/v1/auth/me')).status, 200);
    for (const p of ['/roles', '/permissions', '/audit/logs']) {
      assert.equal((await clients.nobody.get(`/api/v1${p}`)).status, 403, p);
    }
  });

  test('role.read does not grant audit.read and vice versa (permissions are independent)', async () => {
    // facility_admin holds role.read + audit.read; reception holds neither.
    assert.equal((await clients.facAdminA1.get('/api/v1/roles')).status, 200);
    assert.equal((await clients.receptionA.get('/api/v1/audit/logs')).status, 403);
  });
});

describe('organization / facility scoping on audit logs', () => {
  test('platform-wide grant sees every organization, including platform-level events', async () => {
    const t = await targets(clients.platform);
    assert.deepEqual(t, ['a-f1', 'a-f2', 'a-org', 'b-org', 'platform']);
  });

  test('an organization-scoped admin sees only their own organization', async () => {
    assert.deepEqual(await targets(clients.adminA), ['a-f1', 'a-f2', 'a-org']);
    assert.deepEqual(await targets(clients.adminB), ['b-org']);
  });

  test('a facility-scoped admin sees only that facility, not org-level or other-facility records', async () => {
    assert.deepEqual(await targets(clients.facAdminA1), ['a-f1']);
  });

  test('user-supplied filters can narrow results but never widen the scope', async () => {
    // adminA filters for an org-B actor's records: scope still applies → only org A rows by that actor.
    const res = await clients.adminA.get(`/api/v1/audit/logs?actorUserId=${b1UserId}&limit=100`);
    assert.equal(res.status, 200);
    assert.ok(res.body.data.length > 0);
    for (const e of res.body.data) assert.equal(e.organizationId, String(A.org._id));
    // Unknown filter keys (e.g. trying to choose the organization) are ignored, not applied.
    const sneaky = await clients.adminA.get(
      `/api/v1/audit/logs?targetType=T&organizationId=${B.org._id}&limit=100`,
    );
    assert.deepEqual(sneaky.body.data.map((e) => e.target.id).sort(), ['a-f1', 'a-f2', 'a-org']);
  });

  test('operator-style query keys cannot reach the database filter', async () => {
    // Express parses `a[$ne]` as a flat, unknown key: it is ignored and the scope still holds.
    const res = await clients.adminA.get(
      '/api/v1/audit/logs?targetType=T&organizationId[$ne]=x&limit=100',
    );
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((e) => e.target.id).sort(), ['a-f1', 'a-f2', 'a-org']);
    // A `$`-prefixed key is refused outright.
    const direct = await clients.adminA.get('/api/v1/audit/logs?$where=1');
    assert.equal(direct.status, 400);
  });

  test('pagination metadata, sort allow-list and limit bounds', async () => {
    const page = await clients.platform.get('/api/v1/audit/logs?limit=2&page=1&sort=createdAt');
    assert.equal(page.status, 200);
    assert.equal(page.body.data.length, 2);
    assert.equal(page.body.meta.pagination.limit, 2);
    assert.ok(page.body.meta.pagination.total >= 5);
    assert.equal(
      page.body.meta.pagination.totalPages,
      Math.ceil(page.body.meta.pagination.total / 2),
    );
    assert.equal((await clients.platform.get('/api/v1/audit/logs?sort=metadata')).status, 422);
    assert.equal((await clients.platform.get('/api/v1/audit/logs?limit=1000')).status, 422);
    assert.equal((await clients.platform.get('/api/v1/audit/logs?page=0')).status, 422);
    assert.equal((await clients.platform.get('/api/v1/audit/logs?event=NOT_AN_EVENT')).status, 422);
    assert.equal((await clients.platform.get('/api/v1/audit/logs?from=not-a-date')).status, 422);
    const desc = await clients.platform.get('/api/v1/audit/logs?sort=-createdAt&limit=100');
    const times = desc.body.data.map((e) => e.createdAt);
    assert.deepEqual(times, [...times].sort().reverse());
  });

  test('date range filter works', async () => {
    const future = new Date(Date.now() + 3600_000).toISOString();
    const res = await clients.platform.get(`/api/v1/audit/logs?from=${encodeURIComponent(future)}`);
    assert.equal(res.body.data.length, 0);
  });
});

describe('roles and permissions endpoints', () => {
  test('platform admin sees system roles and every organization’s custom roles', async () => {
    const res = await clients.platform.get('/api/v1/roles?limit=100');
    const keys = res.body.data.map((r) => r.key);
    assert.ok(
      keys.includes('super_admin') && keys.includes('a_custom') && keys.includes('b_custom'),
    );
  });

  test('an organization admin sees system roles plus only their own organization’s custom roles', async () => {
    const res = await clients.adminA.get('/api/v1/roles?limit=100');
    const keys = res.body.data.map((r) => r.key);
    assert.ok(keys.includes('doctor') && keys.includes('a_custom'));
    assert.ok(!keys.includes('b_custom'), 'must not see another organization’s role');
  });

  test('role detail: own org custom role OK; other org’s is 404 (existence not revealed); system role OK', async () => {
    assert.equal((await clients.adminA.get(`/api/v1/roles/${customRoleA._id}`)).status, 200);
    const other = await clients.adminA.get(`/api/v1/roles/${customRoleB._id}`);
    assert.equal(other.status, 404);
    const sys = await Role.findOne({ organizationId: null, key: 'doctor' });
    const res = await clients.adminA.get(`/api/v1/roles/${sys._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.id, String(sys._id));
    assert.equal(res.body.data._id, undefined, 'JSON exposes id, not _id');
    assert.equal(res.body.data.__v, undefined);
    assert.equal((await clients.adminA.get('/api/v1/roles/not-an-id')).status, 422);
    assert.equal((await clients.adminA.get('/api/v1/roles/ffffffffffffffffffffffff')).status, 404);
  });

  test('role list supports filters', async () => {
    const res = await clients.platform.get('/api/v1/roles?isSystem=true&limit=100');
    assert.ok(res.body.data.every((r) => r.isSystem === true));
    const custom = await clients.platform.get('/api/v1/roles?isSystem=false&limit=100');
    assert.ok(custom.body.data.every((r) => r.isSystem === false));
  });

  test('permission catalog lists active/planned permissions and supports filters', async () => {
    const res = await clients.adminA.get('/api/v1/permissions?domain=lab&limit=100');
    assert.equal(res.status, 200);
    const codes = res.body.data.map((p) => p.code);
    assert.ok(codes.includes('lab.result.verify'));
    assert.ok(codes.every((c) => c.startsWith('lab.')));
    const active = await clients.adminA.get('/api/v1/permissions?status=active&limit=100');
    // Phase 1 activated the administration permissions, Phase 2 the patient core, Phase 3 scheduling/OPD/encounters/clinical record; later domains stay planned.
    const activeCodes = active.body.data.map((p) => p.code);
    assert.ok(activeCodes.includes('audit.read') && activeCodes.includes('user.create'));
    assert.ok(activeCodes.includes('patient.merge') && activeCodes.includes('file.upload'));
    assert.ok(active.body.data.every((p) => p.status === 'active'));
    assert.ok(activeCodes.includes('appointment.create') && activeCodes.includes('queue.manage'));
    // Phase 4 activated diagnostics (lab.*, radiology.*, diagnostic.*); later domains stay planned.
    assert.ok(
      activeCodes.includes('lab.result.verify') && activeCodes.includes('radiology.report.verify'),
    );
    assert.ok(!activeCodes.some((c) => c.startsWith('billing.') || c.startsWith('pharmacy.')));
    const prefix = await clients.adminA.get('/api/v1/permissions?q=lab.re&limit=100');
    assert.ok(
      prefix.body.data.length > 0 && prefix.body.data.every((p) => p.code.startsWith('lab.re')),
    );
    // Regex metacharacters in user text are matched literally, never interpreted.
    const meta = await clients.adminA.get('/api/v1/permissions?q=.*');
    assert.equal(meta.body.data.length, 0);
  });
});
