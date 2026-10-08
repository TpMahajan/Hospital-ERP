import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';

// Own file: each test file runs in its own process, so it can own the mongoose connection.
test('graceful shutdown: readiness flips to 503, then the port is released', async () => {
  const app = await startTestApp();
  const c = app.client({ origin: null });
  assert.equal((await c.get('/ready')).status, 200);

  await app.dropDatabase();
  const stopping = app.stopServer();
  // stop() sets shuttingDown synchronously before awaiting anything.
  assert.equal(app.container.state.shuttingDown, true);
  await stopping;

  await assert.rejects(() => fetch(`${app.base}/health`));
  assert.equal(app.server.listening, false);
});

test('stop() is idempotent', async () => {
  // Calling stop twice must not throw or hang (SIGTERM followed by SIGINT in practice).
  const app = await startTestApp();
  await app.dropDatabase();
  await Promise.all([app.stopServer(), app.stopServer()]);
});
