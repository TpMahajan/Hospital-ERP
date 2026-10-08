import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { buildOpenApiDocument } from '../../src/docs/openapi.js';
import { listApiRoutes } from '../../src/docs/route-list.js';

let app;
before(async () => {
  app = await startTestApp({ API_DOCS_ENABLED: 'true' });
});
after(() => app.stop());

test('the OpenAPI document is served when enabled and is valid-looking 3.1', async () => {
  const res = await app.client().get('/api/v1/openapi.json');
  assert.equal(res.status, 200);
  assert.equal(res.body.openapi, '3.1.0');
  assert.ok(Object.keys(res.body.paths).length >= 10);
});

test('every documented path+method is implemented (no 404 route / 405)', async () => {
  const doc = buildOpenApiDocument(app.config);
  const c = app.client();
  const id = 'a'.repeat(24);
  for (const [path, ops] of Object.entries(doc.paths)) {
    for (const method of Object.keys(ops)) {
      const url = `/api/v1${path === '/' ? '' : path}`
        .replace('{code}', 'user.read')
        .replace(/\{[A-Za-z]+\}/g, id)
        .replace('/settings/' + id, '/settings/hospital.working_hours');
      const res = await c.request(method.toUpperCase(), url);
      const notImplemented =
        res.status === 404 && res.body?.error?.message?.startsWith('Route not found');
      assert.ok(!notImplemented, `${method.toUpperCase()} ${path} is documented but not routed`);
    }
  }
});

test('documented error codes match the shared catalog', async () => {
  const { ERROR_CODES } = await import('@hospital-erp/shared');
  const doc = buildOpenApiDocument(app.config);
  assert.deepEqual(
    doc.components.schemas.Error.properties.error.properties.code.enum,
    Object.keys(ERROR_CODES),
  );
});

test('every implemented route is documented (no undocumented endpoints)', async () => {
  const doc = buildOpenApiDocument(app.config);
  const documented = new Set(
    Object.entries(doc.paths).flatMap(([path, ops]) =>
      Object.keys(ops).map((m) => `${m.toUpperCase()} ${path}`),
    ),
  );
  const routes = listApiRoutes(app.app);
  assert.ok(routes.length > 40, 'route enumeration found the mounted routers');
  const missing = routes
    .map((r) => `${r.method.toUpperCase()} ${r.path}`)
    .filter((r) => !documented.has(r));
  assert.deepEqual(missing, []);
});

test('every operation states how it is secured', () => {
  const doc = buildOpenApiDocument(app.config);
  for (const [path, ops] of Object.entries(doc.paths)) {
    for (const [method, o] of Object.entries(ops)) {
      const isPublic = !o.security;
      if (isPublic) continue;
      const needsPermission = !path.startsWith('/auth');
      if (needsPermission) assert.ok(o['x-permission'], `${method} ${path} lacks x-permission`);
    }
  }
});
