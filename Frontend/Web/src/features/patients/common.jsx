import { useOutletContext } from 'react-router';
import { Badge } from '../../design-system/components/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';

const TONES = {
  active: 'success',
  inactive: 'neutral',
  deceased: 'danger',
  merged: 'warning',
  archived: 'warning',
};

export const STATUS_LABEL = {
  active: 'Active',
  inactive: 'Inactive',
  deceased: 'Deceased',
  merged: 'Merged',
  archived: 'Archived',
};

export function PatientStatusBadge({ status }) {
  return <Badge tone={TONES[status] ?? 'neutral'}>{STATUS_LABEL[status] ?? status}</Badge>;
}

/** "36 y", "~40 y" (approximate) or "Age unknown" — age is always computed by the API from the date of birth. */
export const ageText = (p) => p?.age?.display ?? 'Age unknown';

export const genderLabel = (code, options) =>
  options?.find((g) => g.code === code)?.label ??
  (code ? code.charAt(0).toUpperCase() + code.slice(1).replace(/_/g, ' ') : '—');

export const DOB_NOTE = {
  exact: '',
  approximate: ' (approximate)',
  unknown: '',
};

export const dobText = (p) => {
  if (p.dobPrecision === 'unknown' || !p.dateOfBirth) return 'Unknown';
  return `${p.dateOfBirth}${DOB_NOTE[p.dobPrecision] ?? ''}`;
};

export const RELATIONSHIP_LABEL = {
  spouse: 'Spouse',
  parent: 'Parent',
  child: 'Child',
  sibling: 'Sibling',
  grandparent: 'Grandparent',
  relative: 'Relative',
  friend: 'Friend',
  guardian: 'Guardian',
  attendant: 'Attendant',
  other: 'Other',
};
export const CONTACT_KIND_LABEL = {
  emergency: 'Emergency contact',
  guardian: 'Guardian',
  attendant: 'Attendant',
};
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/** Controlled lists (genders, identifier types) and registrable facilities, straight from the server. */
export function useFormOptions(facilityId) {
  const { data, loading, error, reload } = useApiGet(
    '/api/v1/patients/form-options',
    { facilityId: facilityId || undefined },
    { staleTime: REFERENCE_TTL },
  );
  return { options: data, loading, error, reload };
}

/** The patient workspace shares the loaded record with its tabs through the router outlet. */
export const usePatient = () => useOutletContext();

export const addressLine = (a) =>
  [a?.line1, a?.line2, a?.city, a?.state, a?.postalCode, a?.country].filter(Boolean).join(', ');
