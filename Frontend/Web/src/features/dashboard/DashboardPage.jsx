import { Link } from 'react-router';
import {
  Badge,
  Card,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../design-system/components/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { NAV_SECTIONS } from '../../config/navigation.js';
import { useAuth } from '../auth/auth-context.js';

function describeScope(scope) {
  if (scope.organizationId === null) return 'Entire platform';
  const parts = ['One organization'];
  if (scope.facilityIds.length)
    parts.push(
      `${scope.facilityIds.length} facilit${scope.facilityIds.length === 1 ? 'y' : 'ies'}`,
    );
  if (scope.departmentIds.length)
    parts.push(
      `${scope.departmentIds.length} department${scope.departmentIds.length === 1 ? '' : 's'}`,
    );
  return parts.join(' · ');
}

/**
 * Phase 0 dashboard: who you are, what you can do, and whether the platform is reachable.
 * Deliberately NOT a business dashboard — those arrive with their modules (Phases 2–13).
 */
export function DashboardPage() {
  const { user, grants, permissions, canAny } = useAuth();
  const info = useApiGet('/api/v1');
  const shortcuts = NAV_SECTIONS.find((s) => s.key === 'administration').items.filter((i) =>
    canAny(i.permissions),
  );

  return (
    <div className="stack">
      <PageHeader
        title={`Welcome, ${user.name.first}`}
        description="Here is a summary of your access."
      />
      <div className="grid-cards">
        <Card title="Your access">
          {grants.length === 0 ? (
            <p>No roles are assigned to your account yet. Ask your administrator.</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
              {grants.map((g, i) => (
                <li key={`${g.roleId}-${i}`}>
                  <strong>{g.roleKey}</strong> — {describeScope(g.scope)}
                </li>
              ))}
            </ul>
          )}
          <p className="field__hint" style={{ marginTop: 'var(--space-3)' }}>
            {permissions.length} permission{permissions.length === 1 ? '' : 's'} granted
          </p>
        </Card>

        <Card title="Platform">
          {info.loading && <Skeleton width="60%" />}
          {info.error && (
            <ErrorState title="Cannot reach the API" error={info.error} onRetry={info.reload} />
          )}
          {info.data && (
            <dl className="kv">
              <dt>Status</dt>
              <dd>
                <Badge tone="success">Connected</Badge>
              </dd>
              <dt>API version</dt>
              <dd>{info.data.version}</dd>
            </dl>
          )}
        </Card>

        {shortcuts.length > 0 && (
          <Card title="Administration">
            <ul style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
              {shortcuts.map((s) => (
                <li key={s.key}>
                  <Link to={s.path}>{s.label}</Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
