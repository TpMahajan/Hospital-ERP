import { inList } from '../../core/db/query.js';

/**
 * Turn the scopes a user holds for a permission into a MongoDB filter, so list endpoints can
 * only ever return records inside the caller's authorization scope.
 *
 *   const scope = scopeFilter(req.access, 'audit.read');
 *   Model.find({ $and: [scope, userFilters] })
 *
 * Returns:
 *   {}                                  platform-wide grant (no restriction)
 *   { $or: [ …per-grant clauses… ] }    scoped grants
 *   { _id: { $in: [] } }                no grant → matches nothing (fail closed)
 *
 * Always combine with user-supplied filters via `$and` so a user filter can never replace or
 * widen the scope clause.
 */
export function scopeFilter(access, permission, fields = {}) {
  // A field name of `null` means "this collection has no such level" (e.g. organizations have no
  // facility; facilities have no department): that restriction is skipped for the collection.
  const {
    organizationField = 'organizationId',
    facilityField = 'facilityId',
    departmentField = 'departmentId',
  } = fields;
  const { all, scopes } = access.scopesFor(permission);
  if (all) return {};
  if (scopes.length === 0) return { _id: inList([]) };

  const clauses = scopes.map((scope) => {
    const clause = organizationField ? { [organizationField]: scope.organizationId } : {};
    if (facilityField && scope.facilityIds.length)
      clause[facilityField] = inList(scope.facilityIds);
    if (departmentField && scope.departmentIds.length) {
      clause[departmentField] = inList(scope.departmentIds);
    }
    return clause;
  });
  return { $or: clauses };
}
