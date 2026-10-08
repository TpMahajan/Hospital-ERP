/**
 * Real-time naming conventions (Socket.IO). See docs/ARCHITECTURE.md §Real-time.
 *
 * Events:  <domain>.<entity>.<verb>   e.g. notification.created, bed.status.changed
 *          Lowercase, dot-separated, past-tense verb. Server → client only in Phase 0.
 *
 * Rooms (built ONLY by the helpers below; ObjectIds are globally unique so ids need no nesting):
 *   user:{userId}        personal channel
 *   session:{sessionId}  lets the server drop a socket when its session is revoked
 *   <scope>#<channel>    permission-gated broadcast rooms, e.g. facility:{id}#bed
 *                        where scope is platform | org:{id} | facility:{id} | dept:{id}
 *
 * Clients never choose room names. The server joins a socket to `<scope>#<channel>` rooms only
 * for scopes where the user holds the channel's registered permission (see gateway.js).
 */
export const REALTIME_EVENTS = Object.freeze({
  CONNECTION_READY: 'connection.ready',
  NOTIFICATION_CREATED: 'notification.created',
  // Phase 3 (ADR-0027). Payloads are SIGNALS (ids, statuses, token label) — never names or clinical data;
  // clients refetch through the permission-checked REST API for anything more.
  QUEUE_CHANGED: 'queue.entry.changed',
  APPOINTMENT_CHANGED: 'appointment.status.changed',
  ENCOUNTER_CHANGED: 'encounter.status.changed',
  // Phase 4 (ADR-0036). Signals only — ids and statuses, never an investigation, a value or a finding.
  LAB_CHANGED: 'laboratory.item.changed',
  RADIOLOGY_CHANGED: 'radiology.study.changed',
  DIAGNOSTIC_RESULT_READY: 'diagnostic.result.ready',
});

/** Broadcast channels (room suffix) and the permission that gates each. Registered by the container. */
export const REALTIME_CHANNELS = Object.freeze({
  queue: 'queue.read',
  appointments: 'appointment.read',
  encounters: 'encounter.read',
  laboratory: 'lab.read',
  radiology: 'radiology.read',
  diagnostics: 'diagnostic.result.read',
});

export const EVENT_NAME_PATTERN = /^[a-z]+(\.[a-z_]+){1,2}$/;
export const CHANNEL_NAME_PATTERN = /^[a-z][a-z_]{1,30}$/;

export const rooms = Object.freeze({
  user: (userId) => `user:${userId}`,
  session: (sessionId) => `session:${sessionId}`,
  platform: () => 'platform',
  org: (orgId) => `org:${orgId}`,
  facility: (facilityId) => `facility:${facilityId}`,
  dept: (deptId) => `dept:${deptId}`,
  channel: (scopeRoom, channel) => `${scopeRoom}#${channel}`,
});
