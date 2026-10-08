import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { createUser, testEnv, TEST_PASSWORD } from '../helpers/harness.js';
import { createLogger } from '../../src/core/logging/logger.js';
import { loadConfig } from '../../src/config/index.js';
import mongoose from 'mongoose';
import { start } from '../../src/bootstrap.js';
import { syncPermissions, syncSystemRoles } from '../../src/modules/seed/seed.service.js';
import { createPasswordHasher } from '../../src/core/crypto/password.js';

// Own boot (not startTestApp) so the logger can write to an in-memory sink at info level.
const lines = [];
const sink = new Writable({
  write(chunk, _enc, cb) {
    lines.push(chunk.toString());
    cb();
  },
});

let app;
let base;
before(async () => {
  const config = loadConfig(testEnv({ LOG_LEVEL: 'info' }));
  app = await start(config, { logger: createLogger(config, sink) });
  await app.container.db.syncIndexes();
  await syncPermissions();
  await syncSystemRoles();
  base = `http://127.0.0.1:${app.port}`;
  await createUser(createPasswordHasher(config.auth.password.scrypt), {
    email: 'log@example.test',
    roleKey: 'super_admin',
  });
});
after(async () => {
  await mongoose.connection.dropDatabase().catch(() => {});
  await app.stop();
});

test('request logs carry requestId, method, path and status — and never secrets', async () => {
  const login = await fetch(`${base}/api/v1/auth/login?token=QUERYSECRET`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Type': 'mobile' },
    body: JSON.stringify({ email: 'log@example.test', password: TEST_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const { data } = await login.json();
  // Authenticated request with a bearer token + a wrong-password attempt (both must stay out of the logs).
  await fetch(`${base}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${data.accessToken}` },
  });
  await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Type': 'mobile' },
    body: JSON.stringify({ email: 'log@example.test', password: 'WRONG-PASSWORD-SENTINEL-1' }), // secret-scan:allow (test sentinel)
  });
  await new Promise((r) => setTimeout(r, 50));

  const text = lines.join('');
  const parsed = lines.flatMap((l) => l.split('\n').filter(Boolean)).map((l) => JSON.parse(l));
  const requests = parsed.filter((l) => l.http);

  assert.ok(requests.length >= 3, 'one structured line per request');
  for (const r of requests) {
    assert.ok(r.requestId, 'every request line has a requestId');
    assert.ok(r.http.method && r.http.path && r.http.status);
  }
  const loginLine = requests.find(
    (r) => r.http.path === '/api/v1/auth/login' && r.http.status === 200,
  );
  assert.ok(loginLine, 'path is logged without the query string');

  for (const secret of [
    TEST_PASSWORD,
    'WRONG-PASSWORD-SENTINEL-1',
    data.accessToken,
    data.refreshToken,
    data.refreshToken.split('.')[1],
    'QUERYSECRET',
  ]) {
    assert.ok(!text.includes(secret), `a secret leaked into the logs: ${secret.slice(0, 8)}…`);
  }
  assert.ok(!/authorization/i.test(text), 'Authorization header is never logged');
});

test('every log line is valid JSON with service metadata', () => {
  for (const line of lines.flatMap((l) => l.split('\n').filter(Boolean))) {
    const obj = JSON.parse(line);
    assert.equal(obj.service, 'hospital-erp-api');
    assert.ok(obj.time && obj.level);
  }
});
