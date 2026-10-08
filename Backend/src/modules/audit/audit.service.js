import { AUDIT_CATEGORIES, AUDIT_EVENTS } from '@hospital-erp/shared';
import { AuditLog } from './audit.model.js';
import { getContext } from '../../core/http/context.js';
import { redactSensitive } from '../../core/security/redact.js';

const CATEGORY_BY_EVENT = Object.fromEntries(
  Object.entries(AUDIT_CATEGORIES).flatMap(([category, events]) =>
    events.map((e) => [e, category]),
  ),
);

/**
 * Reusable audit writer.
 *
 *   await audit.record({ event: AUDIT_EVENTS.USER_CREATED, target: {type:'User', id}, organizationId })
 *
 * Actor / requestId / ip / userAgent default from the request context, so call sites only
 * state what happened. Sensitive keys are redacted from `metadata` and `changes`.
 *
 * Failure policy: by default an audit write failure is logged at error level and counted but
 * does NOT fail the user's request (a degraded audit store must not take the hospital offline).
 * Callers that must not proceed without an audit trail (e.g. a refund approval in Phase 10) pass
 * `{ strict: true }` — and, where atomicity matters, `{ session }` to write inside the
 * business transaction.
 */
export function createAuditService({ config, logger }) {
  const stats = { written: 0, failed: 0 };

  async function record(entry, { strict = false, session } = {}) {
    if (!config.audit.enabled) return null;
    try {
      if (!AUDIT_EVENTS[entry.event]) throw new Error(`Unknown audit event "${entry.event}"`);
      const ctx = getContext() ?? {};
      const actor = entry.actor ?? ctx.actor ?? {};
      const doc = {
        event: entry.event,
        category: CATEGORY_BY_EVENT[entry.event],
        outcome: entry.outcome ?? 'success',
        actor: {
          type: actor.userId ? 'user' : (entry.actor?.type ?? 'anonymous'),
          userId: actor.userId,
          sessionId: actor.sessionId,
        },
        organizationId: entry.organizationId ?? actor.organizationId ?? null,
        facilityId: entry.facilityId,
        target: entry.target
          ? { type: entry.target.type, id: entry.target.id ? String(entry.target.id) : undefined }
          : undefined,
        reason: entry.reason,
        metadata: entry.metadata ? redactSensitive(entry.metadata) : undefined,
        changes: entry.changes
          ? {
              before: redactSensitive(entry.changes.before),
              after: redactSensitive(entry.changes.after),
            }
          : undefined,
        context: {
          requestId: ctx.requestId,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          clientType: ctx.clientType,
        },
      };
      const [saved] = await AuditLog.create([doc], session ? { session } : undefined);
      stats.written += 1;
      return saved;
    } catch (err) {
      stats.failed += 1;
      logger.error({ err, auditEvent: entry?.event }, 'audit write failed');
      if (strict) throw err;
      return null;
    }
  }

  async function list({ filter, sort, page, limit }) {
    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .sort(Object.fromEntries(sort))
        .skip((page - 1) * limit)
        .limit(limit)
        .lean({ virtuals: false }),
      AuditLog.countDocuments(filter),
    ]);
    return { items: items.map(toDto), total };
  }

  return { record, list, stats };
}

function toDto(doc) {
  const { _id, __v, ...rest } = doc;
  return { id: String(_id), ...serializeIds(rest) };
}

function serializeIds(obj) {
  return JSON.parse(JSON.stringify(obj));
}
