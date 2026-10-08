import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, WEB_ORIGIN } from '../helpers/harness.js';

let app;
let c;
before(async () => {
  app = await startTestApp();
  c = app.client({ origin: null });
});
after(() => app.stop());

test('application boots and /health reports liveness', async () => {
  const res = await c.get('/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.status, 'ok');
  assert.ok(res.body.requestId);
});

test('/ready checks MongoDB and reports Redis as disabled', async () => {
  const res = await c.get('/ready');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, {
    status: 'ready',
    checks: { mongodb: 'up', redis: 'disabled' },
  });
});

test('database connection is live and indexes were created', async () => {
  const { mongoose } = app.container.db;
  assert.equal(mongoose.connection.readyState, 1);
  const names = (await mongoose.connection.db.listCollections().toArray()).map((x) => x.name);
  for (const expected of [
    'users',
    'credentials',
    'roles',
    'permissions',
    'sessions',
    'audit_logs',
    'organizations',
  ]) {
    assert.ok(names.includes(expected), `${expected} collection missing`);
  }
  const userIndexes = await mongoose.connection.collection('users').indexes();
  assert.ok(userIndexes.some((i) => i.key.email === 1 && i.unique));
});

test('/api/v1 is a connectivity endpoint for clients', async () => {
  const res = await c.get('/api/v1');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.apiVersion, 'v1');
});

test('the OpenAPI document is not exposed unless API_DOCS_ENABLED is set', async () => {
  assert.equal((await c.get('/api/v1/openapi.json')).status, 404);
});

test('inbound X-Request-Id is honoured when well-formed and replaced when not', async () => {
  const good = await c.get('/health', { headers: { 'X-Request-Id': 'trace-abc-12345' } });
  assert.equal(good.headers.get('x-request-id'), 'trace-abc-12345');
  assert.equal(good.body.requestId, 'trace-abc-12345');
  const bad = await c.get('/health', { headers: { 'X-Request-Id': 'bad id <script>' } });
  assert.notEqual(bad.headers.get('x-request-id'), 'bad id <script>');
  assert.match(bad.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
});

test('unknown routes return the standard error envelope with a requestId', async () => {
  const res = await c.get('/api/v1/nope');
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, 'NOT_FOUND');
  assert.ok(Array.isArray(res.body.error.details));
  assert.ok(res.body.requestId);
});

test('security headers are set and the framework is not advertised', async () => {
  const res = await c.get('/api/v1');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('CORS: allow-listed origin is echoed with credentials, others get no CORS headers', async () => {
  const allowed = await c.get('/api/v1', { headers: { Origin: WEB_ORIGIN } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), WEB_ORIGIN);
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
  const denied = await c.get('/api/v1', { headers: { Origin: 'https://evil.example' } });
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('CORS preflight is answered for allowed origins', async () => {
  const res = await c.request('OPTIONS', '/api/v1/auth/login', {
    headers: {
      Origin: WEB_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-client-type',
    },
  });
  assert.equal(res.status, 204);
  assert.match(res.headers.get('access-control-allow-headers'), /X-Client-Type/i);
});

test('malformed JSON is a 400 BAD_REQUEST, not a 500', async () => {
  const res = await c.request('POST', '/api/v1/auth/login', {
    raw: '{"email": ',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'BAD_REQUEST');
});

test('non-JSON bodies are rejected with 415', async () => {
  const res = await c.request('POST', '/api/v1/auth/login', {
    raw: 'email=a',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(res.status, 415);
  assert.equal(res.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
});

test('oversized bodies are rejected with 413', async () => {
  const res = await c.post('/api/v1/auth/login', {
    email: 'a@b.co',
    password: 'x'.repeat(200_000),
  });
  assert.equal(res.status, 413);
  assert.equal(res.body.error.code, 'PAYLOAD_TOO_LARGE');
});

test('MongoDB operator keys in bodies are rejected', async () => {
  const res = await c.post('/api/v1/auth/login', { email: { $ne: null }, password: { $ne: null } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'BAD_REQUEST');
});

test('validation errors use 422 with per-field details', async () => {
  const res = await c.post('/api/v1/auth/login', { email: 'a', password: '' });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.ok(res.body.error.details.length >= 1);
  assert.ok(res.body.error.details[0].path);
});

test('unexpected errors never leak internals', async () => {
  // Force an internal failure through the container: a service that throws a plain Error.
  const original = app.container.authService.login;
  const { server } = app;
  assert.ok(server.listening);
  app.container.authService.login = async () => {
    throw new Error('boom: connection string mongodb://secret@host');
  };
  try {
    const res = await c.post('/api/v1/auth/login', { email: 'a@b.co', password: 'whatever-12345' });
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, 'INTERNAL_ERROR');
    assert.ok(!JSON.stringify(res.body).includes('secret@host'));
  } finally {
    app.container.authService.login = original;
  }
});
