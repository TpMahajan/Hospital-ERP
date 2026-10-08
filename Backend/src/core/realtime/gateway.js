import { Server } from 'socket.io';
import {
  REALTIME_EVENTS,
  EVENT_NAME_PATTERN,
  CHANNEL_NAME_PATTERN,
  rooms,
} from '@hospital-erp/shared';

/**
 * Socket.IO gateway — foundation only. No business events are emitted yet; modules emit through
 * this gateway (never via `io` directly) so naming, authorization and shutdown stay centralised.
 *
 * Security model:
 *  - The handshake MUST carry a valid access token in `auth.token` (never the query string, which
 *    ends up in logs). Verification is the same call the REST middleware uses, so revoked
 *    sessions and deactivated users are refused.
 *  - Sockets are joined ONLY to `user:` and `session:` rooms by default. Broadcast access is
 *    opt-in per CHANNEL: a module calls `registerChannel('bed', 'ipd.bed.read')`, and a socket
 *    joins `<scope>#bed` rooms only for scopes where its user holds that permission. Holding some
 *    role in an organization never, by itself, subscribes you to anything.
 *  - Clients cannot join rooms or send events (none are defined in Phase 0); they only listen.
 *  - A socket lives no longer than its access token; it is dropped at token expiry and the client
 *    reconnects with a refreshed token. Logout / session revocation / password change disconnect
 *    the affected session immediately.
 *  - Channel membership is computed at connect time; a role change takes effect on reconnect
 *    (≤ one access-token lifetime).
 *
 * Naming conventions live in @hospital-erp/shared.
 */
export function createRealtimeGateway({ config, logger }) {
  let io = null;
  const channels = new Map(); // channel name -> permission code

  function registerChannel(name, permission) {
    if (!CHANNEL_NAME_PATTERN.test(name)) throw new Error(`Invalid channel name "${name}"`);
    if (channels.has(name)) throw new Error(`Channel "${name}" already registered`);
    channels.set(name, permission);
  }

  function attach(httpServer, { authenticate }) {
    if (!config.realtime.enabled) return;
    io = new Server(httpServer, {
      path: '/socket.io',
      serveClient: false,
      cors: { origin: [...config.cors.allowedOrigins], credentials: true },
      maxHttpBufferSize: 10_000, // clients only listen in Phase 0
      connectTimeout: 10_000,
    });

    io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth?.token;
        if (typeof token !== 'string' || !token) return next(new Error('UNAUTHENTICATED'));
        const auth = await authenticate(token);
        if (auth.restricted) return next(new Error('PASSWORD_CHANGE_REQUIRED'));
        socket.data.auth = auth;
        next();
      } catch (err) {
        next(new Error(err?.code ?? 'UNAUTHENTICATED')); // only the stable code crosses the wire
      }
    });

    io.on('connection', (socket) => {
      const { userId, sessionId, access, tokenExpiresAt } = socket.data.auth;
      socket.join([
        rooms.user(userId),
        rooms.session(sessionId),
        ...channelRoomsFor(access, channels),
      ]);
      logger.debug({ userId, socketId: socket.id }, 'socket connected');

      const expiry = setTimeout(
        () => socket.disconnect(true),
        Math.max(0, tokenExpiresAt * 1000 - Date.now()),
      );
      expiry.unref?.();
      socket.on('disconnect', (reason) => {
        clearTimeout(expiry);
        logger.debug({ userId, socketId: socket.id, reason }, 'socket disconnected');
      });

      socket.emit(REALTIME_EVENTS.CONNECTION_READY, { serverTime: new Date().toISOString() });
    });
  }

  function emit(room, event, payload) {
    if (!EVENT_NAME_PATTERN.test(event)) throw new Error(`Invalid realtime event name "${event}"`);
    if (!io) return false;
    io.to(room).emit(event, payload);
    return true;
  }

  return {
    attach,
    registerChannel,
    get enabled() {
      return io !== null;
    },
    emitToUser: (userId, event, payload) => emit(rooms.user(userId), event, payload),
    /**
     * Broadcast on a registered channel for a record located at `target`. Delivered to every
     * room an authorized subscriber could be in: platform, org, facility and department.
     */
    emitToChannel(channel, target, event, payload) {
      if (!channels.has(channel)) throw new Error(`Unregistered realtime channel "${channel}"`);
      if (!io) return false;
      if (!EVENT_NAME_PATTERN.test(event))
        throw new Error(`Invalid realtime event name "${event}"`);
      const scopeRooms = [rooms.platform()];
      if (target.organizationId) scopeRooms.push(rooms.org(target.organizationId));
      if (target.facilityId) scopeRooms.push(rooms.facility(target.facilityId));
      if (target.departmentId) scopeRooms.push(rooms.dept(target.departmentId));
      io.to(scopeRooms.map((r) => rooms.channel(r, channel))).emit(event, payload);
      return true;
    },
    disconnectSession(sessionId) {
      io?.in(rooms.session(String(sessionId))).disconnectSockets(true);
    },
    disconnectUser(userId) {
      io?.in(rooms.user(String(userId))).disconnectSockets(true);
    },
    connectionCount() {
      return io ? io.engine.clientsCount : 0;
    },
    async close() {
      if (io) await new Promise((resolve) => io.close(resolve));
      io = null;
    },
  };
}

/**
 * `<scope>#<channel>` rooms the user is entitled to, derived from where they hold each
 * channel's permission. Pure function — unit tested.
 */
export function channelRoomsFor(access, channels) {
  const out = new Set();
  for (const [channel, permission] of channels) {
    const { all, scopes } = access.scopesFor(permission);
    if (all) {
      out.add(rooms.channel(rooms.platform(), channel));
      continue;
    }
    for (const scope of scopes) {
      const scopeRooms = scope.departmentIds.length
        ? scope.departmentIds.map(rooms.dept)
        : scope.facilityIds.length
          ? scope.facilityIds.map(rooms.facility)
          : [rooms.org(scope.organizationId)];
      scopeRooms.forEach((r) => out.add(rooms.channel(r, channel)));
    }
  }
  return [...out];
}
