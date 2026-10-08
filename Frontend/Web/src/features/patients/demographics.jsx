import { SelectField, TextField } from '../../design-system/components/index.js';
import { BLOOD_GROUPS } from './common.jsx';

/** API field path → flat form field, so server validation lands next to the right input. */
export const PATH_TO_FIELD = {
  facilityId: 'facilityId',
  'name.first': 'firstName',
  'name.middle': 'middleName',
  'name.last': 'lastName',
  'name.preferred': 'preferredName',
  gender: 'gender',
  bloodGroup: 'bloodGroup',
  dobPrecision: 'dobMode',
  dateOfBirth: 'dateOfBirth',
  approximateAgeYears: 'approximateAge',
  'contact.mobile': 'mobile',
  'contact.alternatePhone': 'alternatePhone',
  'contact.email': 'email',
  'identifiers.0.type': 'idType',
  'identifiers.0.value': 'idValue',
  'contacts.0.name': 'emergencyName',
  'contacts.0.phone': 'emergencyPhone',
  'contacts.0.relationship': 'emergencyRelationship',
};
export const mapPath = (path) => PATH_TO_FIELD[path] ?? path;

export const demographicsInitial = (p) => ({
  firstName: p?.name.first ?? '',
  middleName: p?.name.middle ?? '',
  lastName: p?.name.last ?? '',
  preferredName: p?.name.preferred ?? '',
  gender: p?.gender ?? '',
  bloodGroup: p?.bloodGroup ?? '',
  dobMode: p?.dobPrecision ?? 'exact',
  dateOfBirth: p?.dateOfBirth ?? '',
  approximateAge: p?.dobPrecision === 'approximate' && p.age ? String(p.age.years) : '',
  mobile: p?.contact?.mobile ?? '',
  alternatePhone: p?.contact?.alternatePhone ?? '',
  email: p?.contact?.email ?? '',
  line1: p?.contact?.address?.line1 ?? '',
  line2: p?.contact?.address?.line2 ?? '',
  city: p?.contact?.address?.city ?? '',
  state: p?.contact?.address?.state ?? '',
  postalCode: p?.contact?.address?.postalCode ?? '',
  country: p?.contact?.address?.country ?? '',
});

const nz = (v) => (v && v.trim() ? v.trim() : undefined);
const nullable = (v) => (v && v.trim() ? v.trim() : null);

/** Date-of-birth input → API fields. Age is never sent next to a date. */
export function dobFields(v) {
  if (v.dobMode === 'unknown') return { dobPrecision: 'unknown' };
  if (v.dobMode === 'approximate')
    return { dobPrecision: 'approximate', approximateAgeYears: Number(v.approximateAge) };
  return { dobPrecision: 'exact', dateOfBirth: v.dateOfBirth };
}

/** For registration: empty optional fields are simply omitted. */
export function registrationBody(v) {
  const address = {
    line1: nz(v.line1),
    line2: nz(v.line2),
    city: nz(v.city),
    state: nz(v.state),
    postalCode: nz(v.postalCode),
    country: nz(v.country),
  };
  const hasAddress = Object.values(address).some(Boolean);
  const body = {
    name: {
      first: v.firstName.trim(),
      middle: nz(v.middleName),
      last: nz(v.lastName),
      preferred: nz(v.preferredName),
    },
    gender: v.gender,
    bloodGroup: nz(v.bloodGroup),
    ...dobFields(v),
    contact: {
      mobile: nz(v.mobile),
      alternatePhone: nz(v.alternatePhone),
      email: nz(v.email),
      ...(hasAddress ? { address } : {}),
    },
  };
  if (v.facilityId) body.facilityId = v.facilityId;
  if (nz(v.idType) && nz(v.idValue))
    body.identifiers = [{ type: v.idType, value: v.idValue.trim() }];
  if (nz(v.emergencyName) && nz(v.emergencyPhone)) {
    body.contacts = [
      {
        kind: 'emergency',
        name: v.emergencyName.trim(),
        relationship: v.emergencyRelationship || 'other',
        phone: v.emergencyPhone.trim(),
      },
    ];
  }
  if (nz(v.insuranceProvider)) {
    body.insurance = [
      {
        provider: v.insuranceProvider.trim(),
        policyNumber: nz(v.insurancePolicy),
        memberId: nz(v.insuranceMember),
      },
    ];
  }
  return body;
}

/** For an update: empty optional fields CLEAR the value (null). */
export function updateBody(v) {
  const address = {
    line1: nullable(v.line1),
    line2: nullable(v.line2),
    city: nullable(v.city),
    state: nullable(v.state),
    postalCode: nullable(v.postalCode),
    country: nullable(v.country),
  };
  return {
    name: {
      first: v.firstName.trim(),
      middle: nullable(v.middleName),
      last: nullable(v.lastName),
      preferred: nullable(v.preferredName),
    },
    gender: v.gender,
    bloodGroup: nullable(v.bloodGroup),
    ...dobFields(v),
    contact: {
      mobile: nullable(v.mobile),
      alternatePhone: nullable(v.alternatePhone),
      email: nullable(v.email),
      address: Object.values(address).some(Boolean) ? address : null,
    },
  };
}

export function validateDemographics(
  v,
  { requireReachable = true, hasEmergencyPhone = false } = {},
) {
  const errors = {};
  if (!v.firstName.trim()) errors.firstName = 'Enter the first name';
  if (!v.gender) errors.gender = 'Choose a gender';
  if (v.dobMode === 'exact') {
    if (!v.dateOfBirth)
      errors.dateOfBirth = 'Enter the date of birth, or say it is approximate/unknown';
    else if (v.dateOfBirth > new Date().toISOString().slice(0, 10))
      errors.dateOfBirth = 'Date of birth cannot be in the future';
  } else if (v.dobMode === 'approximate') {
    const n = Number(v.approximateAge);
    if (v.approximateAge === '' || !Number.isInteger(n) || n < 0 || n > 150)
      errors.approximateAge = 'Enter the approximate age in whole years (0–150)';
  }
  if (v.mobile.trim() && !/^\+?[\d\s().-]{7,20}$/.test(v.mobile.trim()))
    errors.mobile = 'Enter a valid mobile number';
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim()))
    errors.email = 'Enter a valid e-mail address';
  if (requireReachable && !v.mobile.trim() && !hasEmergencyPhone)
    errors.mobile = 'Enter a mobile number, or an emergency contact the hospital can call';
  return errors;
}

/** Personal information + date of birth + contact + address. `genders`: [{code,label}] from the server. */
export function DemographicsFields({ form, genders }) {
  const f = form.field;
  return (
    <>
      <fieldset className="fieldset">
        <legend>Personal information</legend>
        <div className="form-grid">
          <TextField label="First name" required autoComplete="off" {...f('firstName')} />
          <TextField label="Middle name" autoComplete="off" {...f('middleName')} />
          <TextField label="Last name" autoComplete="off" {...f('lastName')} />
          <TextField label="Preferred name" autoComplete="off" {...f('preferredName')} />
          <SelectField
            label="Gender"
            required
            placeholder="Choose…"
            options={(genders ?? []).map((g) => ({ value: g.code, label: g.label }))}
            {...f('gender')}
          />
          <SelectField
            label="Blood group"
            placeholder="Not recorded"
            options={BLOOD_GROUPS.map((b) => ({ value: b, label: b }))}
            {...f('bloodGroup')}
          />
          <SelectField
            label="Date of birth is"
            options={[
              { value: 'exact', label: 'Known' },
              { value: 'approximate', label: 'Approximate' },
              { value: 'unknown', label: 'Unknown' },
            ]}
            {...f('dobMode')}
          />
          {form.values.dobMode === 'exact' && (
            <TextField label="Date of birth" type="date" required {...f('dateOfBirth')} />
          )}
          {form.values.dobMode === 'approximate' && (
            <TextField
              label="Approximate age (years)"
              type="number"
              min="0"
              max="150"
              required
              hint="Age is calculated from the date of birth afterwards — it is never stored separately."
              {...f('approximateAge')}
            />
          )}
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Contact</legend>
        <div className="form-grid">
          <TextField label="Mobile" type="tel" autoComplete="off" {...f('mobile')} />
          <TextField
            label="Alternate phone"
            type="tel"
            autoComplete="off"
            {...f('alternatePhone')}
          />
          <TextField label="E-mail" type="email" autoComplete="off" {...f('email')} />
          <TextField label="Address line 1" {...f('line1')} />
          <TextField label="Address line 2" {...f('line2')} />
          <TextField label="City" {...f('city')} />
          <TextField label="State" {...f('state')} />
          <TextField label="Postal code" {...f('postalCode')} />
          <TextField label="Country" {...f('country')} />
        </div>
      </fieldset>
    </>
  );
}
