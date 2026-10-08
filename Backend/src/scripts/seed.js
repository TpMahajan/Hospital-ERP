import { loadConfig } from '../config/index.js';
import { createLogger } from '../core/logging/logger.js';
import { createDatabase } from '../core/db/database.js';
import { createPasswordHasher } from '../core/crypto/password.js';
import { seedFoundation } from '../modules/seed/seed.service.js';
import '../models.js';

/** `npm run seed` — idempotent: indexes, permissions, system roles, bootstrap admin (+ demo data). */
const config = loadConfig();
const logger = createLogger(config);
const db = createDatabase(config, logger);

try {
  await db.connect();
  await db.syncIndexes();
  console.log('indexes synced');
  await seedFoundation({
    hasher: createPasswordHasher(config.auth.password.scrypt),
    config,
    log: (m) => console.log(m),
  });
  console.log('seed complete');
} catch (err) {
  console.error('seed failed:', err.message);
  process.exitCode = 1;
} finally {
  await db.disconnect();
}
