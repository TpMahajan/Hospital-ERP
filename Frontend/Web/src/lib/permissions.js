/**
 * Permission helpers for UX ONLY (visibility of nav items and buttons). The backend re-checks
 * every request — never treat these as security.
 */
export function makePermissionChecker(permissions = []) {
  const set = new Set(permissions);
  return {
    can: (permission) => set.has(permission),
    canAny: (list = []) => list.length === 0 || list.some((p) => set.has(p)),
    canAll: (list = []) => list.every((p) => set.has(p)),
  };
}
