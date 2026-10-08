import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { forbidden, notFound } from '../../core/errors/app-error.js';
import { getContext } from '../../core/http/context.js';

/**
 * Record-level authorization shared by the administration services.
 *
 * Pattern for every mutation of an existing record at scope `target`:
 *   1. visible?   `access.can(readPermission, target)` — if not, the record "does not exist" (404):
 *                 never confirm that a record in another organization/facility is real.
 *   2. allowed?   `access.can(writePermission, target)` — if not, 403 AND an ACCESS_DENIED audit entry.
 *
 * Identifiers coming from the client (organizationId, facilityId, departmentId …) are NEVER trusted: the
 * target is always derived from the loaded record (or from an authorized parent) before these run.
 */
export function createGuards({ audit }) {
  async function deny(permission, target, extra = {}) {
    await audit.record({
      event: AUDIT_EVENTS.ACCESS_DENIED,
      outcome: 'denied',
      actor: getContext()?.actor,
      organizationId: target?.organizationId ?? null,
      facilityId: target?.facilityId,
      metadata: { required: [permission], target: target ?? null, ...extra },
    });
    throw forbidden(undefined, {
      details: [{ path: permission, message: 'Not permitted for this scope', code: 'scope' }],
    });
  }

  /** Throws 403 (with audit) when the actor lacks `permission` at `target`. */
  async function requireAt(access, permission, target, extra) {
    if (!access.can(permission, target)) await deny(permission, target, extra);
  }

  /** Visible (read) else 404; writable else 403 + audit. */
  async function visibleThenWritable(access, { read, write, target, what = 'Resource' }) {
    if (!access.can(read, target)) throw notFound(`${what} not found`);
    if (!access.can(write, target)) await deny(write, target);
  }

  return { deny, requireAt, visibleThenWritable };
}
