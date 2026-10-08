import { Role } from './rbac.models.js';
import { buildAccessContext } from './access.js';
import { inList } from '../../core/db/query.js';

/**
 * Loads role documents for a user's assignments and builds the AccessContext.
 * Always reads the database: permissions are never cached or embedded in tokens, so a role
 * change or deactivation applies to the very next request (authorization is security data —
 * see the `restricted` cache classification).
 */
export function createRbacService() {
  async function loadAccessContext(user) {
    const assignments = user.roleAssignments ?? [];
    const ids = [...new Set(assignments.map((a) => String(a.roleId)))];
    const roles = ids.length ? await Role.find({ _id: inList(ids), status: 'active' }).lean() : [];
    const rolesById = new Map(roles.map((r) => [String(r._id), r]));
    return buildAccessContext(user._id, assignments, rolesById);
  }
  return { loadAccessContext };
}
