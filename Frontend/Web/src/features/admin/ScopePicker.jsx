import { useMemo, useState } from 'react';
import {
  Button,
  CheckboxField,
  FormError,
  SelectField,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { useAuth } from '../auth/auth-context.js';

const LEVELS = {
  platform: 'Entire platform',
  organization: 'Whole organization',
  facility: 'Specific facilities',
  department: 'One department',
};

export const emptyScope = (level = 'facility') => ({ level, facilityIds: [], departmentIds: [] });

/**
 * Turn the picker value into the API's scope body, or explain what is missing.
 * `organizationId: null` is sent ONLY for the explicit platform level — the API treats an omitted
 * organization as invalid, so a missing choice can never widen access.
 */
export function buildScope(value, organizationId) {
  switch (value.level) {
    case 'platform':
      return { scope: { organizationId: null } };
    case 'organization':
      return organizationId
        ? { scope: { organizationId } }
        : { error: 'Choose the organization first' };
    case 'facility':
      if (!organizationId) return { error: 'Choose the organization first' };
      return value.facilityIds.length
        ? { scope: { organizationId, facilityIds: value.facilityIds } }
        : { error: 'Choose at least one facility' };
    case 'department':
      if (!organizationId) return { error: 'Choose the organization first' };
      if (value.facilityIds.length !== 1) return { error: 'Choose the facility of the department' };
      return value.departmentIds.length
        ? {
            scope: {
              organizationId,
              facilityIds: value.facilityIds,
              departmentIds: value.departmentIds,
            },
          }
        : { error: 'Choose at least one department' };
    default:
      return { error: 'Choose where this role applies' };
  }
}

/**
 * Where does a role apply? Organization-wide, selected facilities, or departments of one facility.
 * Hides levels the signed-in administrator cannot grant (UX only — the API refuses anything beyond their
 * own authority regardless of what is sent here).
 */
export function ScopePicker({ organizationId, value, onChange, error }) {
  const { grants } = useAuth();
  const platform = grants.some((g) => g.scope.organizationId === null);
  const orgWide =
    platform || grants.some((g) => g.scope.organizationId && !g.scope.facilityIds.length);

  const levels = useMemo(() => {
    if (!organizationId) return organizationId === null && platform ? ['platform'] : [];
    return ['organization', 'facility', 'department'].filter(
      (l) => l !== 'organization' || orgWide,
    );
  }, [organizationId, platform, orgWide]);

  const needsFacilities = value.level === 'facility' || value.level === 'department';
  const facilities = useApiGet(
    '/api/v1/facilities',
    { organizationId, status: 'active', limit: 100, sort: 'name' },
    { enabled: Boolean(organizationId) && needsFacilities, staleTime: REFERENCE_TTL },
  );
  const departments = useApiGet(
    '/api/v1/departments',
    { facilityId: value.facilityIds[0], status: 'active', limit: 100, sort: 'name' },
    {
      enabled: value.level === 'department' && value.facilityIds.length === 1,
      staleTime: REFERENCE_TTL,
    },
  );

  const toggle = (key, id) => {
    const current = value[key];
    onChange({
      ...value,
      [key]: current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    });
  };

  return (
    <fieldset className="fieldset">
      <legend>Where does this role apply?</legend>
      <div className="stack">
        <SelectField
          label="Applies to"
          value={value.level}
          onChange={(e) => onChange(emptyScope(e.target.value))}
          options={levels.map((l) => ({ value: l, label: LEVELS[l] }))}
          placeholder={levels.length ? undefined : 'Not available'}
        />
        {value.level === 'facility' && (
          <div role="group" aria-label="Facilities" className="stack">
            {facilities.loading && <span className="field__hint">Loading facilities…</span>}
            {(facilities.data ?? []).map((f) => (
              <CheckboxField
                key={f.id}
                label={`${f.name} (${f.code})`}
                checked={value.facilityIds.includes(f.id)}
                onChange={() => toggle('facilityIds', f.id)}
              />
            ))}
            {facilities.data?.length === 0 && (
              <span className="field__hint">No active facilities.</span>
            )}
          </div>
        )}
        {value.level === 'department' && (
          <>
            <SelectField
              label="Facility"
              value={value.facilityIds[0] ?? ''}
              placeholder="Choose…"
              onChange={(e) =>
                onChange({
                  ...value,
                  facilityIds: e.target.value ? [e.target.value] : [],
                  departmentIds: [],
                })
              }
              options={(facilities.data ?? []).map((f) => ({ value: f.id, label: f.name }))}
            />
            {value.facilityIds.length === 1 && (
              <div role="group" aria-label="Departments" className="stack">
                {departments.loading && <span className="field__hint">Loading departments…</span>}
                {(departments.data ?? []).map((d) => (
                  <CheckboxField
                    key={d.id}
                    label={`${d.name} (${d.code})`}
                    checked={value.departmentIds.includes(d.id)}
                    onChange={() => toggle('departmentIds', d.id)}
                  />
                ))}
                {departments.data?.length === 0 && (
                  <span className="field__hint">This facility has no active departments.</span>
                )}
              </div>
            )}
          </>
        )}
        <FormError>{error}</FormError>
      </div>
    </fieldset>
  );
}

/** Choose a role and where it applies; submit to add (or, with `assignment`, change the scope of) a role assignment. */
export function AssignmentForm({ user, assignment, onDone, onCancel }) {
  const changing = Boolean(assignment);
  const organizationId = user.organizationId;
  const roles = useApiGet(
    '/api/v1/roles',
    { status: 'active', limit: 100, sort: 'name' },
    { enabled: !changing, staleTime: REFERENCE_TTL },
  );
  const [roleId, setRoleId] = useState('');
  const [scope, setScope] = useState(() => {
    if (!changing) return emptyScope(organizationId === null ? 'platform' : 'facility');
    const s = assignment.scope;
    if (s.platformWide) return emptyScope('platform');
    if (s.departmentIds.length)
      return { level: 'department', facilityIds: s.facilityIds, departmentIds: s.departmentIds };
    if (s.facilityIds.length)
      return { level: 'facility', facilityIds: s.facilityIds, departmentIds: [] };
    return emptyScope('organization');
  });
  const [error, setError] = useState(null);
  const [scopeError, setScopeError] = useState(null);
  const [busy, setBusy] = useState(false);

  const assignable = (roles.data ?? []).filter((r) =>
    organizationId === null
      ? r.defaultScope === 'platform'
      : r.defaultScope !== 'platform' && (!r.organizationId || r.organizationId === organizationId),
  );

  const pickRole = (id) => {
    setRoleId(id);
    const role = assignable.find((r) => r.id === id);
    if (role?.defaultScope) setScope(emptyScope(role.defaultScope));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!changing && !roleId) {
      setError('Choose a role');
      return;
    }
    const { scope: body, error: problem } = buildScope(scope, organizationId);
    setScopeError(problem ?? null);
    if (problem) return;
    setBusy(true);
    try {
      if (changing) {
        await api.patch(`/api/v1/users/${user.id}/role-assignments/${assignment.id}`, {
          scope: body,
        });
      } else {
        await api.post(`/api/v1/users/${user.id}/role-assignments`, { roleId, scope: body });
      }
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{error}</FormError>
      {changing ? (
        <p>
          Role: <strong>{assignment.role.name}</strong>
        </p>
      ) : (
        <SelectField
          label="Role"
          required
          placeholder={roles.loading ? 'Loading…' : 'Choose…'}
          value={roleId}
          onChange={(e) => pickRole(e.target.value)}
          options={assignable.map((r) => ({
            value: r.id,
            label: `${r.name}${r.isSystem ? '' : ' (custom)'}`,
          }))}
        />
      )}
      <ScopePicker
        organizationId={organizationId}
        value={scope}
        onChange={setScope}
        error={scopeError}
      />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          {changing ? 'Save scope' : 'Assign role'}
        </Button>
      </div>
    </form>
  );
}
