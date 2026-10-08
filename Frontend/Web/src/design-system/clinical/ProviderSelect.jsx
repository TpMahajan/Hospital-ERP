import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { SelectField } from '../components/Form.jsx';

/**
 * Providers the caller may use at a facility department (active clinicians holding `clinical.write` there — the server
 * decides). `scheduledOnly` limits booking screens to people who actually have a working pattern.
 */
export function useProviders({ facilityId, departmentId, scheduledOnly = false }) {
  const enabled = Boolean(facilityId && departmentId);
  const { data, loading, error, reload } = useApiGet(
    '/api/v1/schedules/providers',
    { facilityId, departmentId, scheduledOnly: scheduledOnly ? 'true' : undefined },
    { enabled, staleTime: REFERENCE_TTL },
  );
  return { providers: data?.items ?? [], loading: enabled && loading, error, reload, enabled };
}

export function ProviderSelect({
  facilityId,
  departmentId,
  value,
  onChange,
  scheduledOnly = false,
  label = 'Provider',
  placeholder = 'Select a provider',
  allowPool = false,
  poolLabel = 'Any available doctor',
  error: fieldError,
  required = true,
}) {
  const { providers, loading, error, enabled } = useProviders({
    facilityId,
    departmentId,
    scheduledOnly,
  });
  if (enabled && error)
    return (
      <p className="field__error" role="alert">
        Could not load providers: {error.message}
      </p>
    );
  const options = [
    ...(allowPool ? [{ value: '', label: poolLabel }] : []),
    ...providers.map((p) => ({
      value: p.id,
      label: p.designation ? `${p.displayName} — ${p.designation}` : p.displayName,
    })),
  ];
  return (
    <>
      <SelectField
        label={label}
        required={required && !allowPool}
        disabled={!enabled || loading}
        value={value ?? ''}
        error={fieldError}
        onChange={(e) => onChange(e.target.value)}
        placeholder={allowPool ? undefined : loading ? 'Loading providers…' : placeholder}
        options={options}
      />
      {enabled && !loading && providers.length === 0 && (
        <p className="field__hint" role="status">
          {scheduledOnly
            ? 'No provider has a working schedule in this department yet. Ask an administrator to set one up.'
            : 'No providers are set up for this department.'}
        </p>
      )}
    </>
  );
}
