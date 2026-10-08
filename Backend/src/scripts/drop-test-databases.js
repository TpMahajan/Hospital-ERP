import mongoose from 'mongoose';

/**
 * `npm run test:cleanup -w Backend` — drops every `hospital_erp_test_*` database on the test MongoDB.
 * Each test file creates (and normally drops) its own database; an interrupted run can leave some behind,
 * and every database holds open files inside mongod. Safe: it only ever touches that name prefix.
 */
const url = process.env.TEST_MONGODB_URL ?? 'mongodb://localhost:27017';
try {
  await mongoose.connect(`${url}/?directConnection=true`, { serverSelectionTimeoutMS: 5000 });
  const { databases } = await mongoose.connection.getClient().db().admin().listDatabases();
  const stale = databases.map((d) => d.name).filter((n) => n.startsWith('hospital_erp_test_'));
  for (const name of stale) await mongoose.connection.useDb(name).dropDatabase();
  console.log(`dropped ${stale.length} stale test database(s)`);
} catch (err) {
  console.error('cleanup failed:', err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
