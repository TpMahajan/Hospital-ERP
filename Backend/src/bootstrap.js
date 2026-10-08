import http from 'node:http';
import { createContainer } from './container.js';
import { createApp } from './app.js';

/**
 * Starts the API: connect dependencies → build the app → listen. Returns a handle with `stop()`
 * so tests and the process entrypoint share one lifecycle.
 *
 * Graceful shutdown order (see docs/DEPLOYMENT.md):
 *   1. readiness flips to 503 so the load balancer stops sending traffic
 *   2. stop accepting connections, let in-flight requests finish (bounded by SHUTDOWN_TIMEOUT_MS)
 *   3. close sockets → Redis → MongoDB
 */
export async function start(config, { logger } = {}) {
  const container = createContainer(config, logger ? { logger } : undefined);
  const app = createApp(container);
  await container.start();

  const server = http.createServer(app);
  // Keep-alive above typical LB idle timeouts (AWS ALB default 60 s) to avoid sporadic 502s.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;

  container.realtime.attach(server, { authenticate: container.authService.authenticate });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.server.port, config.server.host, resolve);
  });
  const { port } = server.address();
  container.logger.info({ port, env: config.env }, 'api listening');

  let stopping;
  async function stop() {
    stopping ??= (async () => {
      container.state.shuttingDown = true;
      container.logger.info('shutting down');
      const force = setTimeout(() => {
        container.logger.error('graceful shutdown timed out; forcing close');
        server.closeAllConnections();
      }, config.server.shutdownTimeoutMs);
      force.unref();

      await closeServer(server);
      await container.stop();
      clearTimeout(force);
      container.logger.info('shutdown complete');
    })();
    return stopping;
  }

  return { app, server, container, port, stop };
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeIdleConnections();
  });
}
