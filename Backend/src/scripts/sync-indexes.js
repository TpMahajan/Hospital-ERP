import { loadConfig } from '../config/index.js';
import { createLogger } from '../core/logging/logger.js';
import { createDatabase } from '../core/db/database.js';
import '../models.js';

/**
 * `npm run db:indexes` — create/refresh indexes declared in the schemas. Run at deploy time
 * (production keeps MONGODB_AUTO_INDEX=false so index builds never happen during a request burst).
 * NOTE: syncIndexes() also DROPS indexes that are not in the schema — review the output.
 */
const config = loadConfig();
const db = createDatabase(config, createLogger(config));
try {
  await db.connect();
  const result = await db.syncIndexes();
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error('index sync failed:', err.message);
  process.exitCode = 1;
} finally {
  await db.disconnect();
}
