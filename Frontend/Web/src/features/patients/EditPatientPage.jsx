import { useNavigate } from 'react-router';
import {
  Button,
  Card,
  FormError,
  PageHeader,
  useFormState,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useFormOptions, usePatient } from './common.jsx';
import {
  DemographicsFields,
  demographicsInitial,
  mapPath,
  updateBody,
  validateDemographics,
} from './demographics.jsx';

/** /patients/:id/edit — demographics only (identifiers, contacts, documents and medical information have their own tabs). */
export function EditPatientPage() {
  const { patient, setPatient } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const form = useFormState(demographicsInitial(patient), { mapPath });
  const { options } = useFormOptions();
  const hasContact = patient.contacts.some((c) => c.status === 'active');

  if (!patient.capabilities.canUpdate) {
    return (
      <Card title="Edit personal information">
        <p>
          Your access does not allow changing this record
          {patient.status === 'merged' || patient.status === 'archived'
            ? ` (it is ${patient.status})`
            : ''}
          .
        </p>
      </Card>
    );
  }

  const submit = form.handleSubmit(
    (v) => validateDemographics(v, { hasEmergencyPhone: hasContact }),
    async (v) => {
      const { data } = await api.patch(`/api/v1/patients/${patient.id}`, updateBody(v));
      setPatient((cur) => ({ ...cur, ...data, capabilities: cur.capabilities }));
      toast.show({ tone: 'success', title: 'Patient updated' });
      navigate(`/patients/${patient.id}/personal`);
    },
  );

  return (
    <div className="stack">
      <PageHeader
        title="Edit personal information"
        description="Changes are audited (the field names, not the values)."
      />
      <form className="form" onSubmit={submit} noValidate>
        <FormError>{form.formError}</FormError>
        <DemographicsFields
          form={form}
          genders={options?.genders ?? [{ code: patient.gender, label: patient.gender }]}
        />
        <div className="modal__actions" style={{ justifyContent: 'flex-start' }}>
          <Button
            variant="secondary"
            onClick={() => navigate(`/patients/${patient.id}`)}
            disabled={form.submitting}
          >
            Cancel
          </Button>
          <Button type="submit" loading={form.submitting}>
            Save changes
          </Button>
        </div>
      </form>
    </div>
  );
}
