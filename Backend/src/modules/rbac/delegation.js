import { isDelegationRestricted } from '@hospital-erp/shared';

/**
 * Authority checks for administrative actions (ADR-0017). All pure over an AccessContext.
 *
 *  - covers():          may `permission` be exercised on this footprint element?  (platform elements
 *                       need a platform-wide grant of that permission)
 *  - uncovered():       the elements the actor does NOT cover → used for "manage the whole user" checks
 *  - missingDelegation():   which administrative/export permissions in a role the actor does not hold at the
 *                       target elements → blocks privilege escalation (assigning or creating a role that
 *                       would grant authority the actor lacks)
 */
export function covers(access, permission, element) {
  if (element.organizationId === null) return access.scopesFor(permission).all;
  return access.can(permission, element);
}

export const uncovered = (access, permission, elements) =>
  elements.filter((e) => !covers(access, permission, e));

export const coversAll = (access, permission, elements) =>
  uncovered(access, permission, elements).length === 0;
export const coversAny = (access, permission, elements) =>
  elements.some((e) => covers(access, permission, e));

export const restrictedPermissions = (codes) => codes.filter(isDelegationRestricted);

/** Restricted permissions of `codes` that the actor does not hold on every element → escalation. */
export function missingDelegation(access, codes, elements) {
  const missing = new Set();
  for (const code of restrictedPermissions(codes)) {
    for (const element of elements) {
      if (!covers(access, code, element)) missing.add(code);
    }
  }
  return [...missing].sort();
}

/**
 * Does the actor hold `permission` anywhere inside `organizationId` (at any level — organization, facility or
 * department)? Used to decide whether an organization may be mentioned at all; the precise placement is then
 * checked element by element with covers()/uncovered().
 */
export function holdsInOrganization(access, permission, organizationId) {
  const { all, scopes } = access.scopesFor(permission);
  return all || scopes.some((s) => String(s.organizationId) === String(organizationId));
}

/**
 * Does the actor hold `permission` somewhere inside facility `facilityId` of `organizationId` — at facility level or
 * for some department of it? Used to decide whether a facility may be mentioned at all (otherwise "not found");
 * the precise placement is then checked with can()/covers() against the exact element.
 */
export function holdsInFacility(access, permission, organizationId, facilityId) {
  const { all, scopes } = access.scopesFor(permission);
  return (
    all ||
    scopes.some(
      (s) =>
        String(s.organizationId) === String(organizationId) &&
        (s.facilityIds.length === 0 || s.facilityIds.map(String).includes(String(facilityId))),
    )
  );
}
