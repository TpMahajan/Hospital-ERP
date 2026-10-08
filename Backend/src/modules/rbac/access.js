/**
 * Authorization engine — pure functions, no I/O. This is the authoritative decision point;
 * frontend visibility is UX only.
 *
 *   User → role assignments → (role.permissions, scope) → AccessContext
 *
 * Decision rules (deny by default):
 *  1. A permission is only ever granted by an active role the user is assigned.
 *  2. A grant applies inside its scope. A scope is a path in the hierarchy:
 *       organizationId === null           platform-wide: covers every target
 *       organizationId = O                covers targets with organizationId O …
 *         facilityIds   non-empty         … and only those facilities
 *         departmentIds non-empty         … and only those departments
 *     Empty lists mean "everything below", never "nothing".
 *  3. A target that does not state its organization cannot be proven to be inside a scoped
 *     grant, so scoped grants never cover it. Likewise a facility/department-restricted grant
 *     never covers a target that omits facilityId/departmentId (an org-level resource).
 *
 * Two query shapes — use the right one:
 *   hasPermission(code)       "does the user hold this anywhere?"  → route-level gate, UI hints
 *   can(code, target)         "may the user do this to THIS record?" → mandatory for any
 *                             handler that reads/writes a specific scoped record
 *   scopesFor(code)           feeds list queries (see scope-filter.js)
 */

const toId = (v) => (v === null || v === undefined ? null : String(v));

function normalizeScope(scope = {}) {
  return {
    organizationId: toId(scope.organizationId),
    facilityIds: (scope.facilityIds ?? []).map(String),
    departmentIds: (scope.departmentIds ?? []).map(String),
  };
}

export function scopeCovers(scope, target) {
  if (scope.organizationId === null) return true;
  const org = toId(target?.organizationId);
  if (org === null || org !== scope.organizationId) return false;
  if (scope.facilityIds.length) {
    const f = toId(target.facilityId);
    if (f === null || !scope.facilityIds.includes(f)) return false;
  }
  if (scope.departmentIds.length) {
    const d = toId(target.departmentId);
    if (d === null || !scope.departmentIds.includes(d)) return false;
  }
  return true;
}

export class AccessContext {
  /**
   * @param {string} userId
   * @param {Array<{roleId:string, roleKey:string, permissions:Set<string>, scope:object}>} grants
   */
  constructor(userId, grants) {
    this.userId = String(userId);
    this.grants = grants;
    this.permissions = [...new Set(grants.flatMap((g) => [...g.permissions]))].sort();
    this._set = new Set(this.permissions);
  }

  /** Held anywhere, in any scope. NOT sufficient to touch a specific scoped record. */
  hasPermission(code) {
    return this._set.has(code);
  }

  hasAnyPermission(codes) {
    return codes.some((c) => this._set.has(c));
  }

  /** May the user perform `code` on a record located at `target` ({organizationId, facilityId?, departmentId?})? */
  can(code, target) {
    if (target === undefined || target === null) {
      throw new TypeError(
        `can("${code}") requires a target scope; use hasPermission() for a route-level check`,
      );
    }
    return this.grants.some((g) => g.permissions.has(code) && scopeCovers(g.scope, target));
  }

  /**
   * Scopes in which `code` is granted: { all: true } for a platform-wide grant,
   * otherwise the list of scoped grants (possibly empty = nowhere).
   */
  scopesFor(code) {
    const matching = this.grants.filter((g) => g.permissions.has(code));
    if (matching.some((g) => g.scope.organizationId === null)) return { all: true, scopes: [] };
    return { all: false, scopes: matching.map((g) => g.scope) };
  }

  /** True if any grant is platform-wide (super-admin style). */
  get isPlatformWide() {
    return this.grants.some((g) => g.scope.organizationId === null);
  }

  /** Compact description for /auth/me. UX hint only. */
  summary() {
    return {
      permissions: this.permissions,
      grants: this.grants.map((g) => ({
        roleId: g.roleId,
        roleKey: g.roleKey,
        scope: g.scope,
      })),
    };
  }
}

/**
 * Build an AccessContext from a user's stored assignments and the role documents they point at.
 * Inactive or missing roles grant nothing (fail closed).
 */
export function buildAccessContext(userId, roleAssignments, rolesById) {
  const grants = [];
  for (const assignment of roleAssignments ?? []) {
    const role = rolesById.get(String(assignment.roleId));
    if (!role || role.status !== 'active') continue;
    grants.push({
      roleId: String(role._id ?? role.id),
      roleKey: role.key,
      permissions: new Set(role.permissions),
      scope: normalizeScope(assignment.scope),
    });
  }
  return new AccessContext(userId, grants);
}
