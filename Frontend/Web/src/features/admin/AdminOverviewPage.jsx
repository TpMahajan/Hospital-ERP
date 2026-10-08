import { Link } from 'react-router';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../design-system/components/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';

const SECURITY_LABELS = {
  AUTH_LOGIN_FAILED: 'Failed sign-ins',
  AUTH_ACCOUNT_LOCKED: 'Accounts locked',
  ACCESS_DENIED: 'Access denied',
  AUTH_TOKEN_REUSE_DETECTED: 'Token reuse detected',
};

function Stat({ label, value, detail, to }) {
  const body = (
    <div className="stat">
      <span className="stat__value">{value}</span>
      <span className="stat__label">{label}</span>
      {detail && <span className="field__hint">{detail}</span>}
    </div>
  );
  return <Card>{to ? <Link to={to}>{body}</Link> : body}</Card>;
}

/**
 * Phase 1 administration overview. Only foundation facts the API can actually state: structure, people,
 * roles, recent administrative activity, security events and configuration completeness. Operational and
 * clinical analytics belong to later phases and are intentionally absent rather than faked.
 */
export function AdminOverviewPage() {
  const { data, loading, error, reload } = useApiGet('/api/v1/admin/summary');

  return (
    <div className="stack">
      <PageHeader
        title="Administration"
        description="The state of your organization’s structure, people and access."
      />
      {error && <ErrorState title="Could not load the overview" error={error} onRetry={reload} />}
      {loading && (
        <div className="grid-cards" aria-busy="true">
          {[1, 2, 3, 4].map((n) => (
            <Card key={n}>
              <Skeleton height="3rem" />
            </Card>
          ))}
        </div>
      )}
      {data && (
        <>
          <div className="grid-cards">
            {data.organizations && (
              <Stat
                label="Organizations"
                value={data.organizations.total}
                detail={`${data.organizations.active} active`}
                to="/admin/organization"
              />
            )}
            {data.facilities && (
              <Stat
                label="Facilities"
                value={data.facilities.total}
                detail={`${data.facilities.active} active`}
                to="/admin/facilities"
              />
            )}
            {data.departments && (
              <Stat
                label="Departments"
                value={data.departments.total}
                detail={`${data.departments.active} active`}
                to="/admin/departments"
              />
            )}
            {data.users && (
              <Stat
                label="Users"
                value={data.users.total}
                detail={`${data.users.active} active · ${data.users.inactive} inactive`}
                to="/admin/users"
              />
            )}
            {data.roles && (
              <Stat
                label="Roles"
                value={data.roles.total}
                detail={`${data.roles.system} system · ${data.roles.custom} custom`}
                to="/admin/roles"
              />
            )}
            {data.sessions && (
              <Stat label="Active sessions" value={data.sessions.active} to="/admin/sessions" />
            )}
          </div>

          <div className="grid-cards">
            <Card title="Configuration status">
              {data.configuration.checklist.length === 0 ? (
                <p>Nothing to configure with your access.</p>
              ) : (
                <>
                  <p>
                    {data.configuration.complete ? (
                      <Badge tone="success">Complete</Badge>
                    ) : (
                      <Badge tone="warning">Setup incomplete</Badge>
                    )}
                  </p>
                  <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                    {data.configuration.checklist.map((item) => (
                      <li key={item.key}>
                        <span aria-hidden="true">{item.done ? '✓' : '○'}</span>{' '}
                        <Link to={item.href}>{item.label}</Link>
                        <span className="visually-hidden">
                          {item.done ? ' (done)' : ' (to do)'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>

            {data.securityEvents && (
              <Card title={`Security events · last ${data.securityEvents.windowHours} h`}>
                <dl className="kv">
                  {Object.entries(data.securityEvents.counts).map(([event, n]) => (
                    <div key={event} style={{ display: 'contents' }}>
                      <dt>{SECURITY_LABELS[event] ?? event}</dt>
                      <dd>
                        <Badge tone={n > 0 ? 'warning' : 'neutral'}>{n}</Badge>
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            )}
          </div>

          {data.recentActivity && (
            <Card title="Recent administrative activity">
              {data.recentActivity.length === 0 ? (
                <EmptyState
                  title="No administrative activity yet"
                  description="Changes to facilities, departments, users and roles appear here."
                />
              ) : (
                <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {data.recentActivity.map((e) => (
                    <li key={e.id}>
                      <span className="mono">{e.event}</span>{' '}
                      {e.outcome !== 'success' && <Badge tone="danger">{e.outcome}</Badge>}
                      <span className="field__hint"> · {formatDateTime(e.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p style={{ marginTop: 'var(--space-3)' }}>
                <Link to="/admin/audit">Open the audit log</Link>
              </p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
