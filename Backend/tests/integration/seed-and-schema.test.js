import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PERMISSIONS, ROLE_TEMPLATES, expandPermissionPatterns } from '@hospital-erp/shared';
import { startTestApp, TEST_PASSWORD } from '../helpers/harness.js';
import {
  seedFoundation,
  syncPermissions,
  seedDemoData,
} from '../../src/modules/seed/seed.service.js';
import { Permission, Role } from '../../src/modules/rbac/rbac.models.js';
import { User, Credential } from '../../src/modules/users/user.model.js';
import { Organization, Facility } from '../../src/modules/organizations/organization.model.js';
import { SystemSetting } from '../../src/modules/settings/setting.model.js';

let app;
before(async () => {
  app = await startTestApp();
});
after(() => app.stop());

const env = {
  SEED_SUPERADMIN_EMAIL: 'root@seed.example',
  SEED_SUPERADMIN_PASSWORD: TEST_PASSWORD,
  SEED_DEMO_DATA: 'true',
};

test('seeding is idempotent: permissions, system roles, super admin and demo data never duplicate', async () => {
  const run = () => seedFoundation({ hasher: app.hasher, config: app.config, env });
  await run();
  const counts = async () => ({
    permissions: await Permission.countDocuments(),
    roles: await Role.countDocuments(),
    users: await User.countDocuments(),
    credentials: await Credential.countDocuments(),
    orgs: await Organization.countDocuments(),
  });
  const first = await counts();
  await run();
  await run();
  assert.deepEqual(await counts(), first);
  assert.equal(first.permissions, PERMISSIONS.length);
  // system role templates + the demo organization's custom records-officer role (demo-only; templates are unchanged)
  assert.equal(first.roles, ROLE_TEMPLATES.length + 1);
});

test('system roles carry exactly the permissions their template expands to, and are flagged system', async () => {
  for (const t of ROLE_TEMPLATES) {
    const role = await Role.findOne({ organizationId: null, key: t.key }).lean();
    assert.ok(role, t.key);
    assert.equal(role.isSystem, true);
    assert.deepEqual([...role.permissions].sort(), expandPermissionPatterns(t.patterns));
  }
});

test('re-seeding re-syncs a drifted system role back to the code definition', async () => {
  await Role.updateOne(
    { organizationId: null, key: 'nurse' },
    { $set: { permissions: ['audit.read'] } },
  );
  await seedFoundation({ hasher: app.hasher, config: app.config, env: {} });
  const nurse = await Role.findOne({ organizationId: null, key: 'nurse' }).lean();
  assert.ok(nurse.permissions.includes('vitals.read') && !nurse.permissions.includes('audit.read'));
});

test('the bootstrap super admin must change the password at first login and never has it reset by re-seeding', async () => {
  const user = await User.findOne({ email: 'root@seed.example' });
  const cred = await Credential.findOne({ userId: user._id });
  assert.equal(cred.mustChangePassword, true);
  const hash = cred.passwordHash;
  await seedFoundation({
    hasher: app.hasher,
    config: app.config,
    env: { ...env, SEED_SUPERADMIN_PASSWORD: 'Totally-Different-Pw-77' },
  });
  assert.equal(
    (await Credential.findOne({ userId: user._id })).passwordHash,
    hash,
    'existing password untouched',
  );
  assert.equal(user.roleAssignments[0].scope.organizationId, null, 'platform-wide scope');
});

test('weak bootstrap passwords are refused', async () => {
  await assert.rejects(
    () =>
      seedFoundation({
        hasher: app.hasher,
        config: app.config,
        env: { SEED_SUPERADMIN_EMAIL: 'x@seed.example', SEED_SUPERADMIN_PASSWORD: 'short' },
      }),
    /rejected/,
  );
});

test('demo data is refused in production and creates scoped personas otherwise', async () => {
  await assert.rejects(
    () => seedDemoData({ hasher: app.hasher, password: TEST_PASSWORD, appEnv: 'production' }),
    /production/,
  );
  const reception = await User.findOne({ email: 'reception@demo.example' }).lean();
  assert.equal(reception.roleAssignments[0].scope.facilityIds.length, 1);
  const nurse = await User.findOne({ email: 'nurse@demo.example' }).lean();
  assert.equal(nurse.roleAssignments[0].scope.departmentIds.length, 1);
});

test('permissions removed from the catalog are deprecated, not deleted', async () => {
  await Permission.create({
    code: 'legacy.thing.read',
    domain: 'legacy',
    resource: 'thing',
    action: 'read',
    status: 'active',
  });
  const res = await syncPermissions();
  assert.equal(res.deprecated, 1);
  assert.equal((await Permission.findOne({ code: 'legacy.thing.read' })).status, 'deprecated');
});

// ----------------------------------------------------------------- schema guarantees

test('role validation rejects unknown or duplicate permission codes', async () => {
  const org = await Organization.findOne({ code: 'DEMO' });
  await assert.rejects(
    () =>
      Role.create({
        organizationId: org._id,
        key: 'bad_role',
        name: 'Bad',
        permissions: ['patient.read', 'made.up.perm'],
      }),
    /permissions/,
  );
  await assert.rejects(
    () =>
      Role.create({
        organizationId: org._id,
        key: 'dup_role',
        name: 'Dup',
        permissions: ['patient.read', 'patient.read'],
      }),
    /permissions/,
  );
  const ok = await Role.create({
    organizationId: org._id,
    key: 'custom_ok',
    name: 'Custom',
    permissions: ['patient.read', 'lab.result.write'],
  });
  assert.equal(ok.isSystem, false);
});

test('unique constraints: email, role key per owner, facility code per org', async () => {
  await assert.rejects(
    () => User.create({ email: 'ROOT@seed.example', name: { first: 'x' } }),
    (e) => e.code === 11000,
  );
  const org = await Organization.findOne({ code: 'DEMO' });
  await Role.create({ organizationId: org._id, key: 'same_key', name: 'A', permissions: [] });
  await assert.rejects(
    () => Role.create({ organizationId: org._id, key: 'same_key', name: 'B', permissions: [] }),
    (e) => e.code === 11000,
  );
  await Role.create({
    organizationId: null,
    key: 'same_key',
    name: 'sys-level same key allowed',
    permissions: [],
  });
  await assert.rejects(
    () => Facility.create({ organizationId: org._id, name: 'Dup', code: 'MAIN' }),
    (e) => e.code === 11000,
  );
});

test('strict schemas throw on unknown fields instead of silently dropping them', async () => {
  await assert.rejects(
    () => User.create({ email: 'typo@seed.example', name: { first: 'x' }, pasword: 'oops' }),
    /not in schema|strict/i,
  );
});

test('JSON serialisation exposes id and hides _id and __v', async () => {
  const user = await User.findOne({ email: 'root@seed.example' });
  const json = user.toJSON();
  assert.ok(json.id);
  assert.equal(json._id, undefined);
  assert.equal(json.__v, undefined);
});

test('system settings: unique per (organization, key)', async () => {
  await SystemSetting.create({ organizationId: null, key: 'appointment.slot_minutes', value: 15 });
  await assert.rejects(
    () =>
      SystemSetting.create({ organizationId: null, key: 'appointment.slot_minutes', value: 20 }),
    (e) => e.code === 11000,
  );
  await SystemSetting.create({
    organizationId: new mongoose.Types.ObjectId(),
    key: 'appointment.slot_minutes',
    value: 20,
  });
});

test('sessions carry a TTL index for physical purge', async () => {
  const idx = await mongoose.connection.collection('sessions').indexes();
  assert.ok(idx.some((i) => i.key.purgeAt === 1 && i.expireAfterSeconds === 0));
});

test('transactions work end-to-end (replica set) and roll back on error', async () => {
  const { db } = app.container;
  const code = `TX${Date.now() % 100000}`;
  await assert.rejects(() =>
    db.withTransaction(async (session) => {
      await Organization.create([{ name: 'Rolled back', code }], { session });
      throw new Error('abort');
    }),
  );
  assert.equal(await Organization.countDocuments({ code }), 0);
  await db.withTransaction((session) => Organization.create([{ name: 'Kept', code }], { session }));
  assert.equal(await Organization.countDocuments({ code }), 1);
});
