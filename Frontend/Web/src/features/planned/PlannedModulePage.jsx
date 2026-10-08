import { useParams } from 'react-router';
import { Card, PageHeader } from '../../design-system/components/index.js';
import { findPlannedModule } from '../../config/navigation.js';
import { RequirePermission } from '../auth/guards.jsx';
import { NotFoundPage } from '../errors/ErrorPages.jsx';

/**
 * Honest placeholder for modules that are on the roadmap but not built. The route exists so the
 * navigation contract and RBAC wiring can be exercised; it contains no fake data or workflow.
 */
export function PlannedModulePage() {
  const { moduleKey } = useParams();
  const mod = findPlannedModule(moduleKey);
  if (!mod) return <NotFoundPage />;
  return (
    <RequirePermission anyOf={mod.permissions}>
      <div className="stack">
        <PageHeader title={mod.label} description={`Planned — Phase ${mod.planned.phase}`} />
        <Card>
          <p>{mod.planned.summary}</p>
          <p className="field__hint" style={{ marginTop: 'var(--space-3)' }}>
            This module is not built yet. It is tracked in PRODUCT_BACKLOG.md and will be delivered
            in Phase {mod.planned.phase}.
          </p>
        </Card>
      </div>
    </RequirePermission>
  );
}
