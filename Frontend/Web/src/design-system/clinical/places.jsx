import { useEffect, useMemo } from 'react';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { SelectField } from '../components/Form.jsx';
import { Skeleton } from '../components/Loading.jsx';

/** Facilities and departments the caller can work in for `permission` (their OWN grants — see GET /schedules/places). */
export function usePlaces(permission) {
  const { data, loading, error, reload } = useApiGet(
    '/api/v1/schedules/places',
    { permission },
    { staleTime: REFERENCE_TTL },
  );
  return { facilities: data?.facilities ?? [], loading, error, reload };
}

/**
 * Facility + department pickers. A single choice is selected automatically (reception at one clinic never has to pick),
 * and the department list always follows the facility. `value` = { facilityId, departmentId }.
 */
export function PlaceFields({
  permission,
  value,
  onChange,
  required = true,
  allowAllDepartments = false,
  errors = {},
}) {
  const { facilities, loading, error } = usePlaces(permission);
  const facility = facilities.find((f) => f.id === value.facilityId);
  const departments = useMemo(() => facility?.departments ?? [], [facility]);

  useEffect(() => {
    if (loading || error) return;
    if (!value.facilityId && facilities.length === 1) {
      const only = facilities[0];
      onChange({
        facilityId: only.id,
        departmentId:
          !allowAllDepartments && only.departments.length === 1 ? only.departments[0].id : '',
      });
    } else if (
      facility &&
      !value.departmentId &&
      !allowAllDepartments &&
      departments.length === 1
    ) {
      onChange({ facilityId: value.facilityId, departmentId: departments[0].id });
    }
  }, [loading, error, facilities, facility, departments, value, onChange, allowAllDepartments]);

  if (loading) return <Skeleton height="4.5rem" />;
  if (error)
    return (
      <p className="field__error" role="alert">
        Could not load your facilities: {error.message}
      </p>
    );
  if (facilities.length === 0)
    return (
      <p className="banner" role="note">
        Your access does not include a facility where this can be done.
      </p>
    );
  return (
    <>
      <SelectField
        label="Facility"
        required={required}
        value={value.facilityId ?? ''}
        error={errors.facilityId}
        onChange={(e) => onChange({ facilityId: e.target.value, departmentId: '' })}
        placeholder="Select a facility"
        options={facilities.map((f) => ({ value: f.id, label: f.name }))}
      />
      <SelectField
        label="Department"
        required={required && !allowAllDepartments}
        value={value.departmentId ?? ''}
        error={errors.departmentId}
        disabled={!facility}
        onChange={(e) => onChange({ facilityId: value.facilityId, departmentId: e.target.value })}
        placeholder={allowAllDepartments ? 'All departments' : 'Select a department'}
        options={departments.map((d) => ({ value: d.id, label: d.name }))}
      />
    </>
  );
}
