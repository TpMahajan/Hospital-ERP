import { useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Button,
  Card,
  ErrorState,
  FormError,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
  useFormState,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useAuth } from '../auth/auth-context.js';
import { DuplicateReview } from './DuplicateReview.jsx';
import {
  DemographicsFields,
  demographicsInitial,
  mapPath,
  registrationBody,
  validateDemographics,
} from './demographics.jsx';
import { RELATIONSHIP_LABEL, useFormOptions } from './common.jsx';

const emptyForm = () => ({
  ...demographicsInitial(),
  facilityId: '',
  idType: '',
  idValue: '',
  emergencyName: '',
  emergencyRelationship: 'relative',
  emergencyPhone: '',
  insuranceProvider: '',
  insurancePolicy: '',
  insuranceMember: '',
});

/**
 * /patients/new — structured registration: validate → duplicate detection → review → confirm → create.
 * The server repeats every check; nothing here is the authority.
 */
export function RegisterPatientPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const form = useFormState(emptyForm(), { mapPath });
  const { options, loading, error, reload } = useFormOptions(form.values.facilityId);
  const [review, setReview] = useState(null); // { draft, result }
  const f = form.field;

  const facilities = options?.facilities ?? [];
  const multiFacility = facilities.length > 1;
  // A single facility is used by default (the server also infers it); several must be chosen.
  const facilityId = form.values.facilityId || (facilities.length === 1 ? facilities[0].id : '');

  const create = async (draft, duplicateReview, thenMerge) => {
    const body = { ...draft, ...(duplicateReview ? { duplicateReview } : {}) };
    const { data } = await api.post('/api/v1/patients', body);
    toast.show({ tone: 'success', title: 'Patient registered', message: `MRN ${data.mrn}` });
    const existing = review?.result.candidates[0];
    if (thenMerge && existing) navigate(`/patients/${existing.id}/merge?duplicate=${data.id}`);
    else navigate(`/patients/${data.id}`);
  };

  const submit = form.handleSubmit(
    (v) => ({
      ...validateDemographics(v, {
        hasEmergencyPhone: Boolean(v.emergencyName.trim() && v.emergencyPhone.trim()),
      }),
      facilityId: multiFacility && !v.facilityId ? 'Choose the facility' : undefined,
      idValue: v.idType && !v.idValue.trim() ? 'Enter the identifier' : undefined,
      idType: v.idValue.trim() && !v.idType ? 'Choose the identification type' : undefined,
      emergencyPhone:
        v.emergencyName.trim() && !v.emergencyPhone.trim()
          ? 'Enter the contact’s phone'
          : undefined,
      insuranceProvider:
        v.insurancePolicy.trim() && !v.insuranceProvider.trim()
          ? 'Enter the insurance provider'
          : undefined,
    }),
    async (v) => {
      const draft = registrationBody({ ...v, facilityId });
      const { data: check } = await api.post('/api/v1/patients/duplicate-check', draft);
      if (check.blocking || check.candidates.some((c) => c.level !== 'weak')) {
        setReview({ draft, result: check });
        return;
      }
      await create(draft);
    },
  );

  if (loading) return <Skeleton height="20rem" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (review) {
    return (
      <div className="stack">
        <PageHeader title="Review possible duplicates" description="Nothing has been saved yet." />
        <Card>
          <DuplicateReview
            draft={review.draft}
            result={review.result}
            canMerge={can('patient.merge')}
            onCancel={() => setReview(null)}
            onContinue={async (ack, thenMerge) => {
              try {
                await create(review.draft, ack, thenMerge);
              } catch (err) {
                // The data changed since the check (a new candidate appeared): show the fresh review.
                const d = err.details?.find((x) => x.code === 'possible_duplicate');
                if (d)
                  setReview({
                    draft: review.draft,
                    result: {
                      ...d,
                      identifierConflicts: [],
                      candidates: d.candidates,
                      hidden: d.hidden,
                      highestLevel: d.highestLevel,
                    },
                  });
                throw err;
              }
            }}
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="stack">
      <PageHeader
        title="Register patient"
        description="Fields marked * are required. The system checks for existing patients before saving."
      />
      <form className="form" onSubmit={submit} noValidate>
        <FormError>{form.formError}</FormError>
        {multiFacility && (
          <SelectField
            label="Registering at"
            required
            placeholder="Choose the facility…"
            options={facilities.map((x) => ({ value: x.id, label: x.name }))}
            {...f('facilityId')}
          />
        )}
        {options?.genders ? (
          <DemographicsFields form={form} genders={options.genders} />
        ) : (
          <p className="banner" role="note">
            Choose the facility to load the options that apply there.
          </p>
        )}
        <fieldset className="fieldset">
          <legend>Identification</legend>
          <div className="form-grid">
            <SelectField
              label="ID type"
              placeholder="None"
              options={(options?.identifierTypes ?? []).map((t) => ({
                value: t.code,
                label: t.label,
              }))}
              {...f('idType')}
            />
            <TextField
              label="ID number"
              autoComplete="off"
              hint="Stored securely; shown masked afterwards. A unique ID cannot belong to two patients."
              {...f('idValue')}
            />
          </div>
        </fieldset>
        <fieldset className="fieldset">
          <legend>Emergency contact</legend>
          <div className="form-grid">
            <TextField label="Name" autoComplete="off" {...f('emergencyName')} />
            <SelectField
              label="Relationship"
              options={Object.entries(RELATIONSHIP_LABEL).map(([value, label]) => ({
                value,
                label,
              }))}
              {...f('emergencyRelationship')}
            />
            <TextField label="Phone" type="tel" autoComplete="off" {...f('emergencyPhone')} />
          </div>
        </fieldset>
        <fieldset className="fieldset">
          <legend>Insurance reference (optional)</legend>
          <div className="form-grid">
            <TextField label="Provider" {...f('insuranceProvider')} />
            <TextField label="Policy number" {...f('insurancePolicy')} />
            <TextField label="Member ID" {...f('insuranceMember')} />
          </div>
        </fieldset>
        <div className="modal__actions" style={{ justifyContent: 'flex-start' }}>
          <Button
            variant="secondary"
            onClick={() => navigate('/patients')}
            disabled={form.submitting}
          >
            Cancel
          </Button>
          <Button type="submit" loading={form.submitting} disabled={!options?.genders}>
            Check for duplicates &amp; continue
          </Button>
        </div>
      </form>
    </div>
  );
}
