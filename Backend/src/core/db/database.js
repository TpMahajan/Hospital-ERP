import mongoose from 'mongoose';

/**
 * MongoDB connection lifecycle + transaction utility.
 *
 * - One shared default mongoose connection per process.
 * - `sanitizeFilter` makes mongoose treat user-supplied `$` keys in filters as literals.
 * - Index creation is explicit (`syncIndexes`, run by seed/deploy) in production rather than
 *   at every boot; dev/test may enable MONGODB_AUTO_INDEX.
 * - `withTransaction` requires a replica set / sharded cluster. If transactions are disabled
 *   by config (only allowed outside staging/production) the callback runs without a session
 *   and `session` is undefined — callers must pass it through to every operation.
 */
export function createDatabase(config, logger) {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);
  mongoose.set('autoIndex', config.mongo.autoIndex);

  let connected = false;
  let closing = false;

  mongoose.connection.on('disconnected', () => {
    // An intentional shutdown is not an incident; an unexpected drop is.
    if (!closing) logger.warn('mongodb disconnected');
  });
  mongoose.connection.on('reconnected', () => logger.info('mongodb reconnected'));
  mongoose.connection.on('error', (err) => logger.error({ err }, 'mongodb connection error'));

  async function connect() {
    await mongoose.connect(config.mongo.uri, {
      maxPoolSize: config.mongo.maxPoolSize,
      serverSelectionTimeoutMS: config.mongo.serverSelectionTimeoutMs,
      appName: config.service.name,
    });
    connected = true;
    logger.info({ db: mongoose.connection.name }, 'mongodb connected');
  }

  async function disconnect() {
    if (!connected) return;
    closing = true;
    await mongoose.disconnect();
    connected = false;
  }

  /** readyState 1 = connected. A ping proves the server is actually answering. */
  async function ping() {
    if (mongoose.connection.readyState !== 1) return { ok: false, detail: 'not connected' };
    try {
      await mongoose.connection.db.admin().ping();
      return { ok: true };
    } catch (err) {
      return { ok: false, detail: err.message };
    }
  }

  async function withTransaction(fn) {
    if (!config.mongo.transactionsEnabled) return fn(undefined);
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async function syncIndexes() {
    const results = {};
    for (const name of mongoose.modelNames()) {
      const model = mongoose.model(name);
      await model.init();
      const dropped = await model.syncIndexes();
      results[model.collection.collectionName] = { dropped };
    }
    return results;
  }

  return { connect, disconnect, ping, withTransaction, syncIndexes, mongoose };
}
