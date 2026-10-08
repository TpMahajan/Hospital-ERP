/**
 * Scope footprint of a user — the set of (organization, facility, department) places a user holds
 * authority or belongs to. Pure functions; used for three things:
 *   1. who may manage whom (an administrator must cover a user's WHOLE footprint to modify them),
 *   2. the denormalised `scopeIndex` on users (index-friendly "which users can I see" queries),
 *   3. validating that an assignment's scope is canonical.
 *
 * Element shapes (org `null` = platform-wide):
 *   { organizationId: null }
 *   { organizationId }                        whole organization
 *   { organizationId, facilityId }            one facility
 *   { organizationId, facilityId, departmentId }
 *
 * Canonical assignment scope (enforced by validation): departmentIds ⇒ exactly one facility, and
 * every department belongs to it. Then the (facility, department) pairs are known without a lookup.
 */
const str = (v) => (v === null || v === undefined ? null : String(v));

export function scopeElements(scope = {}) {
  const org = str(scope.organizationId);
  if (org === null) return [{ organizationId: null }];
  const facilities = (scope.facilityIds ?? []).map(String);
  const departments = (scope.departmentIds ?? []).map(String);
  if (departments.length) {
    // Canonical form has one facility; if not, be conservative and use every combination.
    return facilities.flatMap((facilityId) =>
      departments.map((departmentId) => ({ organizationId: org, facilityId, departmentId })),
    );
  }
  if (facilities.length)
    return facilities.map((facilityId) => ({ organizationId: org, facilityId }));
  return [{ organizationId: org }];
}

export function footprintElements({ organizationId, roleAssignments = [], staffProfile } = {}) {
  const elements = roleAssignments.flatMap((a) => scopeElements(a.scope));
  if (staffProfile?.facilityId && organizationId) {
    elements.push({
      organizationId: str(organizationId),
      facilityId: str(staffProfile.facilityId),
      ...(staffProfile.departmentId ? { departmentId: str(staffProfile.departmentId) } : {}),
    });
  }
  // A user with no scoped information belongs to their home organization as a whole.
  if (elements.length === 0) elements.push({ organizationId: str(organizationId) });
  return dedupe(elements);
}

export function dedupe(elements) {
  const seen = new Set();
  return elements.filter((e) => {
    const key = `${e.organizationId}|${e.facilityId ?? ''}|${e.departmentId ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function computeScopeIndex(user) {
  const elements = footprintElements(user);
  const uniq = (xs) => [...new Set(xs)];
  return {
    platform: elements.some((e) => e.organizationId === null),
    organizationIds: uniq(elements.map((e) => e.organizationId).filter(Boolean)),
    facilityIds: uniq(elements.map((e) => e.facilityId).filter(Boolean)),
    departmentIds: uniq(elements.map((e) => e.departmentId).filter(Boolean)),
  };
}

/** Is `scope` in canonical form? Returns a list of problems (empty = canonical). */
export function scopeProblems(scope = {}) {
  const problems = [];
  const facilities = scope.facilityIds ?? [];
  const departments = scope.departmentIds ?? [];
  if (scope.organizationId === null || scope.organizationId === undefined) {
    if (facilities.length || departments.length) {
      problems.push('A platform-wide scope cannot name facilities or departments');
    }
    return problems;
  }
  if (departments.length && facilities.length !== 1) {
    problems.push(
      'A department scope must name exactly one facility (the facility that owns those departments)',
    );
  }
  if (new Set(facilities.map(String)).size !== facilities.length)
    problems.push('Duplicate facilities in scope');
  if (new Set(departments.map(String)).size !== departments.length)
    problems.push('Duplicate departments in scope');
  return problems;
}
