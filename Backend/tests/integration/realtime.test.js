import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startTestApp, createUser, createOrg, WEB_ORIGIN } from '../helpers/harness.js';

let app;
let org;
const open = [];

before(async () => {
  app = await startTestApp();
  org = await createOrg('RT');
  const scope = { organizationId: org.org._id, facilityIds: [org.facility._id] };
  await createUser(app.hasher, {
    email: 'nurse@rt.example',
    roleKey: 'nurse',
    scope,
    organizationId: org.org._id,
  });
  await createUser(app.hasher, {
    email: 'recep@rt.example',
    roleKey: 'receptionist',
    scope,
    organizationId: org.org._id,
  });
  // A channel secured by a permission the nurse has and the receptionist lacks.
  app.container.realtime.registerChannel('bed', 'ipd.bed.read');
});
after(async () => {
  open.forEach((s) => s.close());
  await app.stop();
});

const connect = (token, opts = {}) => {
  const socket = io(app.base, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: WEB_ORIGIN },
    ...opts,
  });
  open.push(socket);
  return socket;
};
const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
const login = async (email) => {
  const c = app.client();
  await c.login(email);
  return c;
};

test('a valid access token connects and receives connection.ready', async () => {
  const c = await login('nurse@rt.example');
  const socket = connect(c.token);
  const ready = await once(socket, 'connection.ready');
  assert.ok(ready.serverTime);
  assert.equal(app.container.realtime.connectionCount() >= 1, true);
});

test('missing, malformed and forged tokens are refused at the handshake', async () => {
  for (const token of [undefined, '', 'garbage', 'a.b.c']) {
    const socket = connect(token);
    const err = await once(socket, 'connect_error');
    assert.equal(err.message, 'UNAUTHENTICATED', String(token));
  }
});

test('tokens in the query string are ignored (only the auth payload counts)', async () => {
  const c = await login('nurse@rt.example');
  const socket = connect(undefined, { query: { token: c.token } });
  const err = await once(socket, 'connect_error');
  assert.equal(err.message, 'UNAUTHENTICATED');
});

test('logout drops the live socket immediately', async () => {
  const c = await login('nurse@rt.example');
  const socket = connect(c.token);
  await once(socket, 'connection.ready');
  const gone = once(socket, 'disconnect');
  await c.post('/api/v1/auth/logout');
  assert.equal(await gone, 'io server disconnect');
});

test('a revoked session cannot reconnect', async () => {
  const c = await login('nurse@rt.example');
  const token = c.token;
  await c.post('/api/v1/auth/logout');
  const err = await once(connect(token), 'connect_error');
  assert.ok(['SESSION_REVOKED', 'UNAUTHENTICATED'].includes(err.message), err.message);
});

test('personal events reach only that user', async () => {
  const a = await login('nurse@rt.example');
  const b = await login('recep@rt.example');
  const sa = connect(a.token);
  const sb = connect(b.token);
  await Promise.all([once(sa, 'connection.ready'), once(sb, 'connection.ready')]);
  let leaked = false;
  sb.on('notification.created', () => (leaked = true));
  const got = once(sa, 'notification.created');
  const me = await a.get('/api/v1/auth/me');
  app.container.realtime.emitToUser(me.body.data.user.id, 'notification.created', { id: 'n1' });
  assert.deepEqual(await got, { id: 'n1' });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(leaked, false);
});

test('channel broadcasts reach only users who hold the channel permission in scope', async () => {
  const nurse = await login('nurse@rt.example');
  const recep = await login('recep@rt.example');
  const sn = connect(nurse.token);
  const sr = connect(recep.token);
  await Promise.all([once(sn, 'connection.ready'), once(sr, 'connection.ready')]);
  // The nurse template is department-scoped in production; here assigned at facility scope.
  let receptionistGot = false;
  sr.on('bed.status.changed', () => (receptionistGot = true));
  const nurseGot = once(sn, 'bed.status.changed');
  app.container.realtime.emitToChannel(
    'bed',
    { organizationId: String(org.org._id), facilityId: String(org.facility._id) },
    'bed.status.changed',
    { bed: 12 },
  );
  assert.deepEqual(await nurseGot, { bed: 12 });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(receptionistGot, false);
});

test('other facilities and other organizations do not receive the broadcast', async () => {
  const nurse = await login('nurse@rt.example');
  const sn = connect(nurse.token);
  await once(sn, 'connection.ready');
  let got = false;
  sn.on('bed.status.changed', () => (got = true));
  app.container.realtime.emitToChannel(
    'bed',
    { organizationId: String(org.org._id), facilityId: String(org.facility2._id) },
    'bed.status.changed',
    {},
  );
  app.container.realtime.emitToChannel(
    'bed',
    { organizationId: 'f'.repeat(24), facilityId: 'f'.repeat(24) },
    'bed.status.changed',
    {},
  );
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(got, false);
});

test('clients cannot join rooms or inject events', async () => {
  const recep = await login('recep@rt.example');
  const sr = connect(recep.token);
  await once(sr, 'connection.ready');
  let got = false;
  sr.on('bed.status.changed', () => (got = true));
  sr.emit('join', `facility:${org.facility._id}#bed`);
  sr.emit('subscribe', 'bed');
  await new Promise((r) => setTimeout(r, 100));
  app.container.realtime.emitToChannel(
    'bed',
    { organizationId: String(org.org._id), facilityId: String(org.facility._id) },
    'bed.status.changed',
    {},
  );
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(got, false);
});

test('event and channel names are validated server-side', () => {
  const rt = app.container.realtime;
  assert.throws(() => rt.emitToUser('u', 'BadName', {}), /Invalid realtime event name/);
  assert.throws(() => rt.emitToChannel('unregistered', {}, 'a.b.c', {}), /Unregistered/);
  assert.throws(() => rt.registerChannel('Bad Name', 'x'), /Invalid channel name/);
  assert.throws(() => rt.registerChannel('bed', 'ipd.bed.read'), /already registered/);
});

test('a user who must change their password cannot open a socket', async () => {
  await createUser(app.hasher, {
    email: 'fresh@rt.example',
    roleKey: 'nurse',
    scope: { organizationId: org.org._id },
    organizationId: org.org._id,
    mustChangePassword: true,
  });
  const c = await login('fresh@rt.example');
  const err = await once(connect(c.token), 'connect_error');
  assert.equal(err.message, 'PASSWORD_CHANGE_REQUIRED');
});
