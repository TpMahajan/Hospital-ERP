import { loadConfig, ConfigError } from './config/index.js';
import { start } from './bootstrap.js';

/** Process entrypoint: load config, start, wire signals. Keep this file thin. */
let config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

let app;
try {
  app = await start(config);
} catch (err) {
  console.error('Failed to start API:', err.message);
  process.exit(1);
}

const { logger } = app.container;
let exiting = false;
async function shutdown(reason, code = 0) {
  if (exiting) return;
  exiting = true;
  logger.info({ reason }, 'shutdown requested');
  try {
    await app.stop();
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
    code = 1;
  }
  process.exit(code);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'unhandled rejection');
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception');
  shutdown('uncaughtException', 1);
});
