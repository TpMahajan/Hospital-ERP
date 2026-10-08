import { config } from '../config/env.js';

/**
 * Socket.IO client manager (foundation). Authenticates with the current access token via the
 * `auth` payload (never the URL), and recovers when the token expires:
 *   - handshake refused with TOKEN_EXPIRED / UNAUTHENTICATED → refresh the session, reconnect;
 *   - server drops the socket at token expiry ('io server disconnect') → refresh, reconnect;
 *   - SESSION_REVOKED / ACCOUNT_INACTIVE / PASSWORD_CHANGE_REQUIRED → stay disconnected.
 * Status: 'idle' | 'connecting' | 'connected' | 'disconnected'.
 */
// `socket.io-client` (~40 kB) is loaded on first use instead of with the main bundle: sign-in and the first screen never wait
// for it, and the connection is established as soon as it arrives.
export function createSocketManager({ api, onStatus = () => {}, onEvent = () => {}, ioImpl }) {
  let socket = null;
  let wanted = false;
  // The server sends SIGNALS only (ids, statuses, token labels); screens refetch through the permission-checked REST API.
  const EVENTS = [
    'notification.created',
    'queue.entry.changed',
    'appointment.status.changed',
    'encounter.status.changed',
  ];

  async function recover() {
    if (!wanted) return;
    try {
      await api.refreshSession();
      socket?.connect();
    } catch {
      onStatus('disconnected');
    }
  }

  let starting = false;

  async function start() {
    wanted = true;
    if (socket || starting) return;
    starting = true;
    onStatus('connecting');
    let io = ioImpl;
    try {
      io ??= (await import('socket.io-client')).io;
    } catch {
      starting = false;
      if (wanted) onStatus('disconnected');
      return;
    }
    starting = false;
    if (!wanted) return; // stopped (sign-out) while the library was loading
    socket = io(config.apiBaseUrl || undefined, {
      path: '/socket.io',
      withCredentials: true,
      auth: (cb) => cb({ token: api.getAccessToken() }),
    });
    socket.on('connect', () => onStatus('connected'));
    socket.on('connection.ready', () => onStatus('connected'));
    socket.on('disconnect', (reason) => {
      onStatus('disconnected');
      if (reason === 'io server disconnect') recover();
    });
    socket.on('connect_error', (err) => {
      onStatus('disconnected');
      if (err?.message === 'TOKEN_EXPIRED' || err?.message === 'UNAUTHENTICATED') recover();
    });
    for (const name of EVENTS) socket.on(name, (payload) => onEvent(name, payload));
  }

  function stop() {
    wanted = false;
    socket?.removeAllListeners();
    socket?.disconnect();
    socket = null;
    onStatus('idle');
  }

  return { start, stop };
}
