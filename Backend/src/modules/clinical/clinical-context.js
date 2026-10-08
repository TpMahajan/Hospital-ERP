import { conflict } from '../../core/errors/app-error.js';

/**
 * Shared access rules for everything attached to an encounter (ADR-0028). One place, so vitals, diagnoses, notes,
 * prescriptions and orders cannot each invent a slightly different rule:
 *
 *   visible   the caller holds the READ permission at the encounter's place — otherwise the encounter does not exist (404);
 *   writable  the caller holds the WRITE permission there — otherwise 403 + ACCESS_DENIED audit;
 *   author    for clinician content, the caller is the encounter's ASSIGNED provider (a colleague with the same permission
 *             cannot write into somebody else's consultation);
 *   state     the encounter is in one of the allowed statuses (clinical content is frozen once a visit is completed,
 *             except addendum notes and voiding/cancelling with a reason).
 */
export function createClinicalContext({ encounters }) {
  async function open(access, encounterId, { read, write, author = false, allow }) {
    const e = await encounters.loadFor(access, encounterId, { read, write });
    if (author) await encounters.assertAuthor(access, e);
    if (allow && !allow.includes(e.status))
      throw conflict(
        `This visit is ${e.status.replace('_', ' ')}; ${
          allow.includes('in_consultation')
            ? 'that can only be done during the consultation'
            : 'that is not possible now'
        }`,
        {
          details: [{ path: 'status', message: `Visit is ${e.status}`, code: 'wrong_visit_state' }],
        },
      );
    return e;
  }

  /** Scope fields copied onto every clinical record so list queries and authorization never need a join. */
  const scopeOf = (e) => ({
    organizationId: e.organizationId,
    facilityId: e.facilityId,
    departmentId: e.departmentId,
    patientId: e.patientId,
    encounterId: e._id,
  });

  const targetOf = (r) => ({
    organizationId: r.organizationId,
    facilityId: r.facilityId,
    departmentId: r.departmentId,
  });

  return { open, scopeOf, targetOf };
}
