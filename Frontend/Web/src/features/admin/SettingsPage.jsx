import { useState } from 'react';
import { Link } from 'react-router';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ErrorState,
  FormError,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { useAuth } from '../auth/auth-context.js';
import { orgOptions, useOrganizations } from './common.jsx';

const DAYS = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
];
const KEY = 'hospital.working_hours';

const toRows = (value) =>
  Object.fromEntries(
    DAYS.map(([d]) => {
      const day = value?.[d] ?? { closed: true };
      return [
        d,
        { closed: Boolean(day.closed), open: day.open ?? '09:00', close: day.close ?? '17:00' },
      ];
    }),
  );
const toValue = (rows) =>
  Object.fromEntries(
    DAYS.map(([d]) => [
      d,
      rows[d].closed ? { closed: true } : { open: rows[d].open, close: rows[d].close },
    ]),
  );

function WorkingHoursEditor({ setting, scope, canEdit, onSaved }) {
  const toast = useToast();
  const [rows, setRows] = useState(() => toRows(setting.value));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const atFacility = Boolean(scope.facilityId);

  const set = (day, patch) => setRows((r) => ({ ...r, [day]: { ...r[day], ...patch } }));

  const save = async () => {
    setError(null);
    const bad = DAYS.find(
      ([d]) =>
        !rows[d].closed && (!rows[d].open || !rows[d].close || rows[d].open >= rows[d].close),
    );
    if (bad) {
      setError(`${bad[1]}: opening time must be before closing time (or mark the day closed).`);
      return;
    }
    setBusy(true);
    try {
      await api.put(`/api/v1/settings/${KEY}`, { ...scope, value: toValue(rows) });
      toast.show({ tone: 'success', title: 'Working hours saved' });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await api.del(`/api/v1/settings/${KEY}`, { query: scope });
      toast.show({ tone: 'success', title: 'Reverted to the inherited value' });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p>
        <Badge tone={setting.overriddenHere ? 'info' : 'neutral'}>
          {setting.source === 'default'
            ? 'Using the system default'
            : setting.overriddenHere
              ? atFacility
                ? 'Facility override'
                : 'Organization value'
              : 'Inherited from the organization'}
        </Badge>
      </p>
      <FormError>{error}</FormError>
      <div className="stack">
        {DAYS.map(([d, label]) => (
          <div key={d} className="toolbar" style={{ marginBottom: 0 }}>
            <strong style={{ width: '7rem' }}>{label}</strong>
            <CheckboxField
              label="Closed"
              checked={rows[d].closed}
              disabled={!canEdit}
              onChange={(e) => set(d, { closed: e.target.checked })}
            />
            <TextField
              label={`${label} opens`}
              type="time"
              value={rows[d].open}
              disabled={!canEdit || rows[d].closed}
              onChange={(e) => set(d, { open: e.target.value })}
            />
            <TextField
              label={`${label} closes`}
              type="time"
              value={rows[d].close}
              disabled={!canEdit || rows[d].closed}
              onChange={(e) => set(d, { close: e.target.value })}
            />
          </div>
        ))}
      </div>
      {canEdit && (
        <div className="modal__actions" style={{ justifyContent: 'flex-start' }}>
          <Button onClick={save} loading={busy}>
            Save working hours
          </Button>
          {setting.overriddenHere && (
            <Button variant="secondary" onClick={reset} disabled={busy}>
              {atFacility ? 'Use the organization value' : 'Reset to default'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function SecurityPolicy() {
  const { data, loading, error, reload } = useApiGet('/api/v1/settings/security-policy');
  if (loading) return <Skeleton height="8rem" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="stack">
      <p className="banner" role="note">
        {data.note} (Read-only — source: {data.source}.)
      </p>
      <dl className="kv">
        <dt>Minimum password length</dt>
        <dd>{data.password.minLength} characters</dd>
        <dt>Password hashing</dt>
        <dd>{data.password.hashing}</dd>
        <dt>Password rules</dt>
        <dd>{data.password.rules.join(' · ')}</dd>
        <dt>Account lockout</dt>
        <dd>
          After {data.lockout.maxFailedAttempts} failed attempts, for {data.lockout.durationMinutes}{' '}
          minutes
        </dd>
        <dt>Access token lifetime</dt>
        <dd>{data.session.accessTokenMinutes} minutes</dd>
        <dt>Idle session timeout</dt>
        <dd>{data.session.idleTimeoutDays} days</dd>
        <dt>Absolute session lifetime</dt>
        <dd>{data.session.absoluteLifetimeDays} days</dd>
      </dl>
    </div>
  );
}

/** /admin/settings — only settings that belong to Phase 1 (organization & facility configuration, access policy). */
export function SettingsPage() {
  const { user: me, can } = useAuth();
  const { platform, organizations } = useOrganizations();
  const [orgPick, setOrgPick] = useState('');
  const [facilityId, setFacilityId] = useState('');

  const organizationId = platform ? orgPick || organizations[0]?.id : me.organizationId;
  const facilities = useApiGet(
    '/api/v1/facilities',
    { organizationId, status: 'active', limit: 100, sort: 'name' },
    { enabled: Boolean(organizationId) && can('facility.read'), staleTime: REFERENCE_TTL },
  );
  const scope = { organizationId, ...(facilityId ? { facilityId } : {}) };
  const settings = useApiGet('/api/v1/settings', scope, { enabled: Boolean(organizationId) });
  const hours = settings.data?.find((s) => s.key === KEY);

  return (
    <div className="stack">
      <PageHeader
        title="Settings"
        description="Configuration that belongs to organization, facility and access management."
      />
      <div className="toolbar">
        {platform && (
          <SelectField
            label="Organization"
            value={organizationId ?? ''}
            onChange={(e) => {
              setOrgPick(e.target.value);
              setFacilityId('');
            }}
            options={orgOptions(organizations)}
          />
        )}
        {can('facility.read') && (
          <SelectField
            label="Apply to"
            value={facilityId}
            onChange={(e) => setFacilityId(e.target.value)}
            options={[
              { value: '', label: 'Whole organization (default for every facility)' },
              ...(facilities.data ?? []).map((f) => ({
                value: f.id,
                label: `Facility: ${f.name}`,
              })),
            ]}
          />
        )}
      </div>

      <div className="grid-cards">
        <Card title="Organization">
          <p>Name, branding, locale, timezone, currency and contact details.</p>
          <p>
            <Link to="/admin/organization">Open organization profile</Link>
          </p>
        </Card>
        <Card title="Facilities & departments">
          <p>Branches and the departments inside them.</p>
          <p>
            <Link to="/admin/facilities">Facilities</Link> ·{' '}
            <Link to="/admin/departments">Departments</Link>
          </p>
        </Card>
        <Card title="Roles & permissions">
          <p>Who can do what, and where it applies.</p>
          <p>
            <Link to="/admin/roles">Roles</Link> · <Link to="/admin/permissions">Permissions</Link>{' '}
            · <Link to="/admin/users">Users</Link>
          </p>
        </Card>
      </div>

      <Card title="Working hours">
        {!organizationId && <p>No organization is available.</p>}
        {settings.loading && <Skeleton height="10rem" />}
        {settings.error && <ErrorState error={settings.error} onRetry={settings.reload} />}
        {hours && (
          <WorkingHoursEditor
            key={`${organizationId}-${facilityId}-${JSON.stringify(hours.value)}-${hours.source}`}
            setting={hours}
            scope={scope}
            canEdit={can('settings.update')}
            onSaved={settings.reload}
          />
        )}
        {hours && !can('settings.update') && (
          <p className="field__hint">You can view these settings but not change them.</p>
        )}
      </Card>

      <Card title="Security policy">
        <SecurityPolicy />
      </Card>
    </div>
  );
}
