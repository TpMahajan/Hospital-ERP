import { conflict } from '../../core/errors/app-error.js';

/**
 * "Something was documented" gate for completing a visit (ADR-0028). A visit with no complaint, no assessment and no diagnosis is an
 * empty record; completing it would put a blank entry in the chart. The doctor is told exactly what is missing.
 */
export function createDocumentationGuard({ diagnoses }) {
  return async function documentationGuard({ encounter, session }) {
    const c = encounter.consultation ?? {};
    if (c.chiefComplaint?.trim() || c.assessment?.trim() || c.plan?.trim()) return;
    if (await diagnoses.hasActive(encounter._id, session)) return;
    throw conflict(
      'Document the consultation before completing the visit — add a chief complaint, an assessment or a diagnosis',
      {
        details: [
          {
            path: 'consultation',
            message: 'Nothing documented yet',
            code: 'incomplete_documentation',
          },
        ],
      },
    );
  };
}
