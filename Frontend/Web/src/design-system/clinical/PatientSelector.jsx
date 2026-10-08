import { useCallback } from 'react';
import { api } from '../../lib/apiClient.js';
import { Button } from '../components/Button.jsx';
import { SearchSelect } from './SearchSelect.jsx';
import { Avatar } from './Avatar.jsx';
import { PatientIdentityHeader } from './PatientIdentityHeader.jsx';

const toIdentity = (p) => ({
  id: p.id,
  displayName: p.displayName,
  mrn: p.mrn,
  gender: p.gender,
  age: p.age,
  mobile: p.mobileMasked ?? null,
  status: p.status,
});

/**
 * Patient search for scheduling and registration. Search is server-side (GET /patients?q=), debounced and scoped to the
 * caller's access; nothing is preloaded. Only ACTIVE patients can be chosen, because only they can be booked or
 * registered. Once chosen, the identity header replaces the search box with a "Change" action.
 */
export function PatientSelector({
  value,
  onChange,
  error,
  label = 'Find a patient',
  autoFocus = false,
}) {
  const loadOptions = useCallback(async (q) => {
    const { data } = await api.get('/api/v1/patients', {
      query: { q, limit: 8, status: 'active', sort: 'name' },
    });
    return data ?? [];
  }, []);

  if (value)
    return (
      <PatientIdentityHeader
        patient={value}
        actions={
          <Button variant="secondary" size="sm" onClick={() => onChange(null)}>
            Change patient
          </Button>
        }
      />
    );
  return (
    <SearchSelect
      label={label}
      hint="Search by name, MRN, mobile number or e-mail."
      error={error}
      autoFocus={autoFocus}
      placeholder="Name, MRN, mobile…"
      loadOptions={loadOptions}
      emptyText="No active patient matches — check the spelling, or register the patient first."
      onSelect={(p) => onChange(toIdentity(p))}
      renderOption={(p) => (
        <span className="searchselect__patient">
          <Avatar name={p.displayName} size="sm" />
          <span>
            <strong>{p.displayName}</strong>
            <span className="searchselect__sub">
              <span className="mono">{p.mrn}</span> · {p.age?.display ?? 'Age unknown'}
              {p.mobileMasked ? ` · ${p.mobileMasked}` : ''}
            </span>
          </span>
        </span>
      )}
    />
  );
}
