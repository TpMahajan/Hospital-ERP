import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { startTestApp, createUser, createOrg, TEST_PASSWORD } from '../helpers/harness.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Credential, User } from '../../src/modules/users/user.model.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';

let app;
let org;
before(async () => {
  app = await startTestApp({ LOGIN_MAX_FAILED_ATTEMPTS: '3', REFRESH_REUSE_GRACE_SECONDS: '10' });
  org = await createOrg('AUTH');
});
after(() => app.stop());

let n = 0;
const uniqueEmail = (p = 'u') => `${p}${++n}@auth.example`;
const makeUser = (extra = {}) =>
  createUser(app.hasher, {
    email: uniqueEmail(),
    roleKey: 'receptionist',
    scope: { organizationId: org.org._id, facilityIds: [org.facility._id] },
    organizationId: org.org._id,
    ...extra,
  });
const auditEvents = (event) => AuditLog.find({ event }).lean();

describe('login', () => {
  test('web login returns an access token and sets an HttpOnly SameSite=Strict refresh cookie', async () => {
    const u = await makeUser();
    const c = app.client({ clientType: 'web' });
    const res = await c.login(u.email);
    assert.equal(res.status, 200);
    const d = res.body.data;
    assert.equal(d.tokenType, 'Bearer');
    assert.ok(d.accessToken.split('.').length === 3);
    assert.equal(d.expiresIn, 900);
    assert.equal(d.refreshToken, undefined, 'web must never receive the refresh token in the body');
    assert.equal(d.user.email, u.email);
    assert.ok(d.permissions.includes('patient.read'));
    assert.ok(!JSON.stringify(res.body).includes('passwordHash'));
    const setCookie = res.headers.getSetCookie().find((x) => x.startsWith('hms_rt='));
    assert.ok(setCookie, 'refresh cookie missing');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.match(setCookie, /Path=\/api\/v1\/auth/);
  });

  test('mobile login returns the refresh token in the body and sets no cookie', async () => {
    const u = await makeUser();
    const c = app.client({ clientType: 'mobile', origin: null });
    const res = await c.login(u.email, TEST_PASSWORD, {
      device: { name: 'Pixel', platform: 'android', appVersion: '1.0.0' },
    });
    assert.equal(res.status, 200);
    assert.ok(res.body.data.refreshToken);
    assert.equal(res.headers.getSetCookie().length, 0);
    const session = await Session.findById(res.body.data.sessionId);
    assert.equal(session.device.platform, 'android');
    assert.ok(!('refreshToken' in session.toObject()), 'raw refresh token must not be stored');
  });

  test('X-Client-Type is required', async () => {
    const c = app.client();
    const res = await c.post(
      '/api/v1/auth/login',
      { email: 'a@b.co', password: 'x' },
      { headers: { 'X-Client-Type': 'robot' } },
    );
    assert.equal(res.status, 422);
  });

  test('wrong password and unknown user are indistinguishable', async () => {
    const u = await makeUser();
    const c = app.client();
    const wrong = await c.login(u.email, 'not-the-password-123');
    const unknown = await c.login('nobody@auth.example', 'not-the-password-123');
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');
    assert.deepEqual({ ...wrong.body, requestId: 0 }, { ...unknown.body, requestId: 0 });
  });

  test('email is case-insensitive and trimmed', async () => {
    const u = await makeUser();
    const res = await app.client().login(`  ${u.email.toUpperCase()} `);
    assert.equal(res.status, 200);
  });

  test('inactive accounts are refused only after the password is verified (no enumeration)', async () => {
    const u = await makeUser({ status: 'inactive' });
    const bad = await app.client().login(u.email, 'wrong-password-123');
    assert.equal(bad.body.error.code, 'INVALID_CREDENTIALS');
    const good = await app.client().login(u.email);
    assert.equal(good.status, 403);
    assert.equal(good.body.error.code, 'ACCOUNT_INACTIVE');
  });

  test('successful and failed logins are audited without secrets', async () => {
    const u = await makeUser();
    await app.client().login(u.email, 'wrong-password-123');
    await app.client().login(u.email);
    const ok = await AuditLog.findOne({ event: 'AUTH_LOGIN', 'actor.userId': u._id }).lean();
    const failed = await AuditLog.findOne({
      event: 'AUTH_LOGIN_FAILED',
      'actor.userId': u._id,
    }).lean();
    assert.ok(ok && failed);
    assert.equal(failed.outcome, 'failure');
    assert.equal(failed.metadata.reason, 'bad_password');
    assert.ok(ok.context.requestId);
    const dump = JSON.stringify([ok, failed]);
    assert.ok(!dump.includes(TEST_PASSWORD) && !dump.includes('wrong-password-123'));
  });

  test('failed attempts lock the account; the lock holds even for the right password', async () => {
    const u = await makeUser();
    const c = app.client();
    for (let i = 0; i < 3; i++)
      assert.equal((await c.login(u.email, 'wrong-password-123')).status, 401);
    const locked = await c.login(u.email);
    assert.equal(locked.status, 403);
    assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
    assert.equal(
      (await auditEvents('AUTH_ACCOUNT_LOCKED')).filter(
        (e) => String(e.actor.userId) === String(u._id),
      ).length,
      1,
    );

    // Lock expiry: move lockedUntil into the past and the correct password works again.
    await Credential.updateOne(
      { userId: u._id },
      { $set: { lockedUntil: new Date(Date.now() - 1000) } },
    );
    const after = await c.login(u.email);
    assert.equal(after.status, 200);
    const cred = await Credential.findOne({ userId: u._id });
    assert.equal(cred.failedLoginCount, 0);
    assert.equal(cred.lockedUntil, undefined);
  });

  test('a successful login resets the failed-attempt counter', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email, 'wrong-password-123');
    await c.login(u.email, 'wrong-password-123');
    assert.equal((await c.login(u.email)).status, 200);
    assert.equal((await Credential.findOne({ userId: u._id })).failedLoginCount, 0);
  });

  test('password hashes are scrypt, salted and never equal across users', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const [ca, cb] = await Promise.all([
      Credential.findOne({ userId: a._id }),
      Credential.findOne({ userId: b._id }),
    ]);
    assert.match(ca.passwordHash, /^scrypt\$\d+\$\d+\$\d+\$/);
    assert.notEqual(ca.passwordHash, cb.passwordHash);
    assert.ok(!ca.passwordHash.includes(TEST_PASSWORD));
  });
});

describe('access tokens and /auth/me', () => {
  test('protected routes reject missing, malformed and tampered tokens with 401', async () => {
    const c = app.client();
    assert.equal((await c.get('/api/v1/auth/me')).status, 401);
    assert.equal(
      (await c.get('/api/v1/auth/me', { headers: { Authorization: 'Basic abc' } })).status,
      401,
    );
    assert.equal((await c.get('/api/v1/auth/me', { token: 'garbage' })).status, 401);

    const u = await makeUser();
    await c.login(u.email);
    const tampered = c.token.slice(0, -3) + (c.token.endsWith('aaa') ? 'bbb' : 'aaa');
    const res = await c.get('/api/v1/auth/me', { token: tampered });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'UNAUTHENTICATED');
  });

  test('an expired access token yields TOKEN_EXPIRED so clients can refresh silently', async () => {
    const u = await makeUser();
    const c = app.client();
    const login = await c.login(u.email);
    const key = new TextEncoder().encode(app.config.auth.jwtSecret);
    const expired = await new SignJWT({ sid: login.body.data.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(u._id))
      .setIssuer(app.config.auth.issuer)
      .setAudience(app.config.auth.audience)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(key);
    const res = await c.get('/api/v1/auth/me', { token: expired });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'TOKEN_EXPIRED');
  });

  test('tokens signed with another secret, issuer, audience or alg are refused', async () => {
    const u = await makeUser();
    const c = app.client();
    const login = await c.login(u.email);
    const mk = (
      secret,
      { iss = app.config.auth.issuer, aud = app.config.auth.audience, alg = 'HS256' } = {},
    ) =>
      new SignJWT({ sid: login.body.data.sessionId })
        .setProtectedHeader({ alg })
        .setSubject(String(u._id))
        .setIssuer(iss)
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode(secret));
    const good = app.config.auth.jwtSecret;
    assert.equal((await c.get('/api/v1/auth/me', { token: await mk('x'.repeat(40)) })).status, 401);
    assert.equal(
      (await c.get('/api/v1/auth/me', { token: await mk(good, { iss: 'evil' }) })).status,
      401,
    );
    assert.equal(
      (await c.get('/api/v1/auth/me', { token: await mk(good, { aud: 'evil' }) })).status,
      401,
    );
    assert.equal(
      (await c.get('/api/v1/auth/me', { token: await mk(good, { alg: 'HS512' }) })).status,
      401,
    );
    assert.equal((await c.get('/api/v1/auth/me', { token: await mk(good) })).status, 200);
  });

  test('/auth/me returns identity and effective permissions, and never credentials', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    const res = await c.get('/api/v1/auth/me');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.email, u.email);
    assert.ok(res.body.data.permissions.includes('appointment.create'));
    assert.equal(res.body.data.grants[0].roleKey, 'receptionist');
    assert.deepEqual(res.body.data.grants[0].scope.facilityIds, [String(org.facility._id)]);
    assert.ok(!res.text.includes('passwordHash'));
  });

  test('deactivating a user takes effect on their very next request', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    assert.equal((await c.get('/api/v1/auth/me')).status, 200);
    await User.updateOne({ _id: u._id }, { $set: { status: 'inactive' } });
    const res = await c.get('/api/v1/auth/me');
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ACCOUNT_INACTIVE');
  });

  test('role removal takes effect immediately (permissions are never baked into tokens)', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    assert.ok((await c.get('/api/v1/auth/me')).body.data.permissions.length > 0);
    await User.updateOne({ _id: u._id }, { $set: { roleAssignments: [] } });
    assert.deepEqual((await c.get('/api/v1/auth/me')).body.data.permissions, []);
  });
});

describe('refresh tokens', () => {
  test('web refresh rotates the cookie and returns a fresh access token', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    const before = c.cookies.get('hms_rt');
    const res = await c.post('/api/v1/auth/refresh');
    assert.equal(res.status, 200);
    assert.ok(res.body.data.accessToken);
    assert.notEqual(c.cookies.get('hms_rt'), before, 'refresh token must rotate');
    c.token = res.body.data.accessToken;
    assert.equal((await c.get('/api/v1/auth/me')).status, 200);
  });

  test('web refresh requires an allow-listed Origin (CSRF defence in depth)', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    const evil = await c.post('/api/v1/auth/refresh', undefined, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evil.status, 403);
    assert.equal(evil.body.error.code, 'ORIGIN_NOT_ALLOWED');
    const none = new c.constructor(c.base, { origin: null });
    none.cookies = c.cookies;
    assert.equal((await none.post('/api/v1/auth/refresh')).status, 403);
  });

  test('mobile refresh rotates the body token; the web cookie path is not accepted for mobile', async () => {
    const u = await makeUser();
    const m = app.client({ clientType: 'mobile', origin: null });
    await m.login(u.email);
    const first = m.refreshToken;
    const res = await m.post('/api/v1/auth/refresh', { refreshToken: first });
    assert.equal(res.status, 200);
    assert.ok(res.body.data.refreshToken && res.body.data.refreshToken !== first);
    const none = await m.post('/api/v1/auth/refresh', {});
    assert.equal(none.status, 401);
    assert.equal(none.body.error.code, 'INVALID_REFRESH_TOKEN');
  });

  test('replaying a rotated-out token AFTER the grace window revokes the whole session', async () => {
    const u = await makeUser();
    const m = app.client({ clientType: 'mobile', origin: null });
    const login = await m.login(u.email);
    const stolen = m.refreshToken;
    const rotated = await m.post('/api/v1/auth/refresh', { refreshToken: stolen });
    const legit = rotated.body.data.refreshToken;
    // Age the rotation beyond the grace window.
    await Session.updateOne(
      { _id: login.body.data.sessionId },
      { $set: { rotatedAt: new Date(Date.now() - 60_000) } },
    );

    const replay = await m.post('/api/v1/auth/refresh', { refreshToken: stolen });
    assert.equal(replay.status, 401);
    // The legitimate (newest) token is now dead too: the session was revoked.
    const after = await m.post('/api/v1/auth/refresh', { refreshToken: legit });
    assert.equal(after.status, 401);
    const session = await Session.findById(login.body.data.sessionId);
    assert.equal(session.revokedReason, 'token_reuse');
    assert.equal((await auditEvents('AUTH_TOKEN_REUSE_DETECTED')).length >= 1, true);
    // And the access token tied to that session stops working immediately.
    assert.equal(
      (await m.get('/api/v1/auth/me', { token: login.body.data.accessToken })).status,
      401,
    );
  });

  test('a retry of the previous token inside the grace window succeeds (lost response)', async () => {
    const u = await makeUser();
    const m = app.client({ clientType: 'mobile', origin: null });
    await m.login(u.email);
    const t0 = m.refreshToken;
    assert.equal((await m.post('/api/v1/auth/refresh', { refreshToken: t0 })).status, 200);
    const retry = await m.post('/api/v1/auth/refresh', { refreshToken: t0 });
    assert.equal(retry.status, 200);
  });

  test('garbage, truncated and wrong-secret refresh tokens are rejected without revoking anything', async () => {
    const u = await makeUser();
    const m = app.client({ clientType: 'mobile', origin: null });
    const login = await m.login(u.email);
    for (const bad of [
      'nonsense',
      `${login.body.data.sessionId}.short`,
      `${login.body.data.sessionId}.${'a'.repeat(43)}`,
      '',
    ]) {
      const res = await m.post('/api/v1/auth/refresh', { refreshToken: bad });
      assert.equal(res.status, 401, bad);
    }
    assert.equal(
      (await m.post('/api/v1/auth/refresh', { refreshToken: m.refreshToken })).status,
      200,
    );
  });

  test('refresh fails once the session has expired or the user was deactivated', async () => {
    const u = await makeUser();
    const m = app.client({ clientType: 'mobile', origin: null });
    const login = await m.login(u.email);
    await Session.updateOne(
      { _id: login.body.data.sessionId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    assert.equal(
      (await m.post('/api/v1/auth/refresh', { refreshToken: m.refreshToken })).status,
      401,
    );

    const u2 = await makeUser();
    const m2 = app.client({ clientType: 'mobile', origin: null });
    await m2.login(u2.email);
    await User.updateOne({ _id: u2._id }, { $set: { status: 'inactive' } });
    const res = await m2.post('/api/v1/auth/refresh', { refreshToken: m2.refreshToken });
    assert.equal(res.status, 403);
  });

  test('idle expiry slides forward on refresh but never beyond the absolute lifetime', async () => {
    const u = await makeUser();
    const m = app.client({ clientType: 'mobile', origin: null });
    const login = await m.login(u.email);
    const id = login.body.data.sessionId;
    await Session.updateOne(
      { _id: id },
      { $set: { absoluteExpiresAt: new Date(Date.now() + 60_000) } },
    );
    await m.post('/api/v1/auth/refresh', { refreshToken: m.refreshToken });
    const s = await Session.findById(id);
    assert.ok(s.expiresAt <= s.absoluteExpiresAt);
  });
});

describe('logout and sessions', () => {
  test('web logout revokes the session, clears the cookie and kills the access token', async () => {
    const u = await makeUser();
    const c = app.client();
    const login = await c.login(u.email);
    const res = await c.post('/api/v1/auth/logout');
    assert.equal(res.status, 204);
    assert.equal(c.cookies.has('hms_rt'), false);
    assert.equal((await c.get('/api/v1/auth/me')).status, 401);
    assert.equal((await Session.findById(login.body.data.sessionId)).revokedReason, 'logout');
    assert.equal(
      (await auditEvents('AUTH_LOGOUT')).filter((e) => String(e.actor.userId) === String(u._id))
        .length,
      1,
    );
  });

  test('logout works with an expired access token (cookie alone identifies the session)', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    c.token = 'expired-or-missing';
    assert.equal((await c.post('/api/v1/auth/logout')).status, 204);
    assert.equal((await c.post('/api/v1/auth/refresh')).status, 401);
  });

  test('logout is idempotent and does not reveal whether a token was valid', async () => {
    const c = app.client();
    assert.equal((await c.post('/api/v1/auth/logout')).status, 204);
    const m = app.client({ clientType: 'mobile', origin: null });
    assert.equal((await m.post('/api/v1/auth/logout', { refreshToken: 'bogus' })).status, 204);
  });

  test('sessions list shows devices without secrets and marks the current one', async () => {
    const u = await makeUser();
    const web = app.client();
    const mob = app.client({ clientType: 'mobile', origin: null });
    await web.login(u.email);
    await mob.login(u.email, TEST_PASSWORD, { device: { name: 'iPhone', platform: 'ios' } });
    const res = await web.get('/api/v1/auth/sessions');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 2);
    assert.equal(res.body.data.filter((s) => s.current).length, 1);
    assert.ok(!res.text.includes('refreshTokenHash'));
  });

  test('a user can revoke another of their own sessions, and only their own', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const a1 = app.client();
    const a2 = app.client({ clientType: 'mobile', origin: null });
    const b1 = app.client();
    await a1.login(a.email);
    const a2Login = await a2.login(a.email);
    const b1Login = await b1.login(b.email);

    const cross = await a1.delete(`/api/v1/auth/sessions/${b1Login.body.data.sessionId}`);
    assert.equal(cross.status, 404, "must not reveal or revoke another user's session");
    assert.equal((await b1.get('/api/v1/auth/me')).status, 200);

    const own = await a1.delete(`/api/v1/auth/sessions/${a2Login.body.data.sessionId}`);
    assert.equal(own.status, 204);
    assert.equal((await a2.get('/api/v1/auth/me')).status, 401);
    assert.equal((await a1.get('/api/v1/auth/me')).status, 200);
  });

  test('logout-all keeps the current session and kills the rest', async () => {
    const u = await makeUser();
    const a = app.client();
    const b = app.client({ clientType: 'mobile', origin: null });
    await a.login(u.email);
    await b.login(u.email);
    const res = await a.post('/api/v1/auth/logout-all');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.revoked, 1);
    assert.equal((await a.get('/api/v1/auth/me')).status, 200);
    assert.equal((await b.get('/api/v1/auth/me')).status, 401);
  });
});

describe('change password', () => {
  test('requires the current password, enforces policy, revokes other sessions and audits', async () => {
    const u = await makeUser();
    const a = app.client();
    const b = app.client({ clientType: 'mobile', origin: null });
    await a.login(u.email);
    await b.login(u.email);

    const wrongCurrent = await a.post('/api/v1/auth/change-password', {
      currentPassword: 'nope-nope-nope',
      newPassword: 'A-brand-new-passphrase-1',
    });
    assert.equal(wrongCurrent.status, 422);
    assert.equal(wrongCurrent.body.error.details[0].path, 'currentPassword');

    const weak = await a.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'short',
    });
    assert.equal(weak.status, 422);
    assert.equal(weak.body.error.details[0].path, 'newPassword');

    const same = await a.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: TEST_PASSWORD,
    });
    assert.equal(same.status, 422);

    const ok = await a.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'A-brand-new-passphrase-1',
    });
    assert.equal(ok.status, 204);
    assert.equal((await a.get('/api/v1/auth/me')).status, 200, 'current session continues');
    assert.equal((await b.get('/api/v1/auth/me')).status, 401, 'other sessions are revoked');
    assert.equal((await app.client().login(u.email, TEST_PASSWORD)).status, 401);
    assert.equal((await app.client().login(u.email, 'A-brand-new-passphrase-1')).status, 200);
    const [audit] = await auditEvents('AUTH_PASSWORD_CHANGED');
    assert.ok(audit);
    assert.ok(!JSON.stringify(audit).includes('A-brand-new-passphrase-1'));
  });

  test('a bootstrap account must change its password before using anything else', async () => {
    const u = await makeUser({ mustChangePassword: true });
    const c = app.client();
    const login = await c.login(u.email);
    assert.equal(login.status, 200);
    assert.equal(login.body.data.mustChangePassword, true);

    const blocked = await c.get('/api/v1/roles');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal(
      (await c.get('/api/v1/auth/sessions')).body.error.code,
      'PASSWORD_CHANGE_REQUIRED',
    );

    const me = await c.get('/api/v1/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.data.mustChangePassword, true);

    const change = await c.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'Another-long-passphrase-2',
    });
    assert.equal(change.status, 204);
    assert.equal(
      (await c.get('/api/v1/auth/sessions')).status,
      200,
      'restriction lifted for this session',
    );
    assert.equal((await Credential.findOne({ userId: u._id })).mustChangePassword, false);
  });

  test('guessing the current password via change-password counts toward lockout', async () => {
    const u = await makeUser();
    const c = app.client();
    await c.login(u.email);
    for (let i = 0; i < 3; i++) {
      await c.post('/api/v1/auth/change-password', {
        currentPassword: 'wrong-wrong-wrong',
        newPassword: 'A-brand-new-passphrase-1',
      });
    }
    const res = await app.client().login(u.email);
    assert.equal(res.body.error.code, 'ACCOUNT_LOCKED');
  });
});
