import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startTestApp } from '../helpers/harness.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { runWithContext } from '../../src/core/http/context.js';
import { AUDIT_EVENTS } from '@hospital-erp/shared';

let app;
let audit;
before(async () => {
  app = await startTestApp();
  audit = app.container.audit;
});
after(() => app.stop());

const oid = () => new mongoose.Types.ObjectId();

test('record() stores who/what/when/where and categorises the event', async () => {
  const actorId = oid();
  const org = oid();
  const doc = await runWithContext(
    { requestId: 'req-12345678', ip: '10.0.0.9', userAgent: 'jest', clientType: 'web' },
    () =>
      audit.record({
        event: AUDIT_EVENTS.USER_CREATED,
        actor: { userId: actorId, sessionId: oid() },
        organizationId: org,
        target: { type: 'User', id: oid() },
        reason: 'onboarding',
      }),
  );
  const row = await AuditLog.findById(doc._id).lean();
  assert.equal(row.category, 'administration');
  assert.equal(row.outcome, 'success');
  assert.equal(String(row.actor.userId), String(actorId));
  assert.equal(String(row.organizationId), String(org));
  assert.equal(row.context.requestId, 'req-12345678');
  assert.equal(row.context.ip, '10.0.0.9');
  assert.ok(row.createdAt instanceof Date);
  assert.equal(row.reason, 'onboarding');
});

test('actor defaults from the request context', async () => {
  const userId = oid();
  const doc = await runWithContext(
    { requestId: 'r-1234567', actor: { userId, organizationId: oid() } },
    () => audit.record({ event: AUDIT_EVENTS.RECORD_UPDATED, target: { type: 'Thing', id: 'x' } }),
  );
  assert.equal(String(doc.actor.userId), String(userId));
});

test('before/after snapshots and metadata are redacted — no passwords, tokens or secrets reach the audit trail', async () => {
  const doc = await audit.record({
    event: AUDIT_EVENTS.ROLE_CHANGED,
    actor: { userId: oid() },
    metadata: { note: 'x', refreshToken: 'RT-SECRET', nested: { password: 'PW-SECRET' } },
    changes: {
      before: { name: 'a', passwordHash: 'HASH-SECRET' },
      after: { name: 'b', apiKey: 'KEY-SECRET', accessToken: 'AT-SECRET' },
    },
  });
  const raw = JSON.stringify(await AuditLog.findById(doc._id).lean());
  for (const secret of ['RT-SECRET', 'PW-SECRET', 'HASH-SECRET', 'KEY-SECRET', 'AT-SECRET']) {
    assert.ok(!raw.includes(secret), `${secret} leaked`);
  }
  assert.ok(raw.includes('"name":"b"'), 'non-sensitive change data is preserved');
});

test('audit rows are append-only: updates and deletes are refused', async () => {
  const doc = await audit.record({ event: AUDIT_EVENTS.AUTH_LOGOUT, actor: { userId: oid() } });
  await assert.rejects(
    () => AuditLog.updateOne({ _id: doc._id }, { $set: { outcome: 'failure' } }),
    /append-only/,
  );
  await assert.rejects(() => AuditLog.deleteOne({ _id: doc._id }), /append-only/);
  await assert.rejects(() => AuditLog.deleteMany({}), /append-only/);
  await assert.rejects(
    () => AuditLog.findOneAndUpdate({ _id: doc._id }, { $set: { reason: 'x' } }),
    /append-only/,
  );
  const loaded = await AuditLog.findById(doc._id);
  loaded.reason = 'tampered';
  await assert.rejects(() => loaded.save(), /append-only/);
  assert.equal((await AuditLog.findById(doc._id).lean()).reason, undefined);
});

test('an unknown event name never breaks the caller by default, but strict mode throws', async () => {
  const failedBefore = audit.stats.failed;
  assert.equal(await audit.record({ event: 'NOT_A_REAL_EVENT' }), null);
  assert.equal(audit.stats.failed, failedBefore + 1);
  await assert.rejects(
    () => audit.record({ event: 'NOT_A_REAL_EVENT' }, { strict: true }),
    /Unknown audit event/,
  );
});

test('a database failure while auditing is contained (logged + counted), not thrown', async () => {
  const original = AuditLog.create;
  AuditLog.create = async () => {
    throw new Error('mongo down');
  };
  try {
    assert.equal(await audit.record({ event: AUDIT_EVENTS.AUTH_LOGOUT }), null);
    await assert.rejects(
      () => audit.record({ event: AUDIT_EVENTS.AUTH_LOGOUT }, { strict: true }),
      /mongo down/,
    );
  } finally {
    AuditLog.create = original;
  }
});

test('audit can be written inside a business transaction (strict + session) and rolls back with it', async () => {
  const { db } = app.container;
  const marker = `txn-${Date.now()}`;
  await assert.rejects(() =>
    db.withTransaction(async (session) => {
      await audit.record(
        { event: AUDIT_EVENTS.RECORD_CREATED, target: { type: 'T', id: marker } },
        { strict: true, session },
      );
      throw new Error('business step failed');
    }),
  );
  assert.equal(
    await AuditLog.countDocuments({ 'target.id': marker }),
    0,
    'rolled back with the transaction',
  );

  await db.withTransaction(async (session) => {
    await audit.record(
      { event: AUDIT_EVENTS.RECORD_CREATED, target: { type: 'T', id: marker } },
      { strict: true, session },
    );
  });
  assert.equal(await AuditLog.countDocuments({ 'target.id': marker }), 1);
});

test('indexes exist for the documented audit query patterns', async () => {
  const idx = await mongoose.connection.collection('audit_logs').indexes();
  const keys = idx.map((i) => Object.keys(i.key).join(','));
  for (const expected of [
    'organizationId,createdAt',
    'actor.userId,createdAt',
    'event,createdAt',
    'target.type,target.id,createdAt',
  ]) {
    assert.ok(keys.includes(expected), `${expected} missing from ${keys}`);
  }
});
