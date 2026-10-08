import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request context carried through async calls so services, the audit writer and the
 * logger can read requestId / actor / network info without threading `req` everywhere.
 *
 * Shape: { requestId, ip, userAgent, clientType, actor?: { userId, sessionId, organizationId } }
 */
const storage = new AsyncLocalStorage();

export function runWithContext(ctx, fn) {
  return storage.run(ctx, fn);
}

export function getContext() {
  return storage.getStore();
}

export function getRequestId() {
  return storage.getStore()?.requestId;
}

/** Mutates the current context (used by authenticate once the actor is known). */
export function setContextActor(actor) {
  const ctx = storage.getStore();
  if (ctx) ctx.actor = actor;
}
