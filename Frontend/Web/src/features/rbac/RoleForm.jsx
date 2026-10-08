import { useState } from 'react';
import {
  Button,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
  useFormState,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { orNull, orgOptions, useOrganizations } from '../admin/common.jsx';
import { PermissionPicker } from './PermissionPicker.jsx';

const SCOPES = [
  { value: 'organization', label: 'Whole organization' },
  { value: 'facility', label: 'Facility' },
  { value: 'department', label: 'Department' },
];

/** Create (no `role`) or edit a custom role. System roles are never edited here — the API refuses it. */
export function RoleForm({ role, onDone, onCancel }) {
  const creating = !role;
  const { platform, organizations } = useOrganizations();
  const form = useFormState({
    organizationId: '',
    name: role?.name ?? '',
    description: role?.description ?? '',
    defaultScope: role?.defaultScope ?? 'facility',
  });
  const [permissions, setPermissions] = useState(role?.permissions ?? []);
  const [permError, setPermError] = useState(null);
  const f = form.field;

  const submit = form.handleSubmit(
    (v) => ({
      organizationId:
        creating && platform && !v.organizationId ? 'Choose the organization' : undefined,
      name: v.name.trim().length >= 2 ? undefined : 'Enter a role name (2+ characters)',
    }),
    async (v) => {
      setPermError(null);
      if (permissions.length === 0) {
        setPermError('Choose at least one permission');
        return;
      }
      const body = {
        name: v.name.trim(),
        description: orNull(v.description),
        defaultScope: v.defaultScope,
        permissions,
      };
      const { data } = creating
        ? await api.post('/api/v1/roles', {
            ...body,
            ...(platform ? { organizationId: v.organizationId } : {}),
          })
        : await api.patch(`/api/v1/roles/${role.id}`, body);
      onDone(data);
    },
  );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      {creating && platform && (
        <SelectField
          label="Organization"
          required
          placeholder="Choose…"
          options={orgOptions(organizations)}
          {...f('organizationId')}
        />
      )}
      <div className="form-grid">
        <TextField label="Role name" required {...f('name')} />
        <SelectField
          label="Usually assigned at"
          hint="Guidance for the assignment screen — the actual scope is chosen per assignment."
          options={SCOPES}
          {...f('defaultScope')}
        />
      </div>
      <TextAreaField label="Description" maxLength={500} {...f('description')} />
      <PermissionPicker value={permissions} onChange={setPermissions} error={permError} />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          {creating ? 'Create role' : 'Save role'}
        </Button>
      </div>
    </form>
  );
}
