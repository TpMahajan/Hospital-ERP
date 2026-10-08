import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  DataTable,
  FormError,
  Modal,
  SelectField,
  TextField,
  useFormState,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog, StatusBadge, orNull } from '../admin/common.jsx';
import { CONTACT_KIND_LABEL, RELATIONSHIP_LABEL, useFormOptions, usePatient } from './common.jsx';

const KINDS = Object.entries(CONTACT_KIND_LABEL).map(([value, label]) => ({ value, label }));
const RELATIONSHIPS = Object.entries(RELATIONSHIP_LABEL).map(([value, label]) => ({
  value,
  label,
}));
const PHONE = /^\+?[\d\s().-]{7,20}$/;

function ContactForm({ patient, contact, onDone, onCancel }) {
  const editing = Boolean(contact);
  const form = useFormState({
    kind: contact?.kind ?? 'emergency',
    name: contact?.name ?? '',
    relationship: contact?.relationship ?? 'relative',
    phone: contact?.phone ?? '',
    alternatePhone: contact?.alternatePhone ?? '',
    priority: String(contact?.priority ?? ''),
    isLegalGuardian: Boolean(contact?.isLegalGuardian),
  });
  const f = form.field;
  const submit = form.handleSubmit(
    (v) => ({
      name: v.name.trim().length >= 2 ? undefined : 'Enter the contact’s name',
      phone: PHONE.test(v.phone.trim()) ? undefined : 'Enter a valid phone number',
      alternatePhone:
        !v.alternatePhone.trim() || PHONE.test(v.alternatePhone.trim())
          ? undefined
          : 'Enter a valid phone number',
    }),
    async (v) => {
      const body = {
        name: v.name.trim(),
        relationship: v.relationship,
        phone: v.phone.trim(),
        alternatePhone: editing ? orNull(v.alternatePhone) : v.alternatePhone.trim() || undefined,
        ...(v.priority ? { priority: Number(v.priority) } : {}),
        isLegalGuardian: v.isLegalGuardian,
      };
      if (editing) await api.patch(`/api/v1/patients/${patient.id}/contacts/${contact.id}`, body);
      else await api.post(`/api/v1/patients/${patient.id}/contacts`, { ...body, kind: v.kind });
      onDone();
    },
  );
  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      <div className="form-grid">
        {editing ? (
          <TextField label="Type" value={CONTACT_KIND_LABEL[contact.kind]} disabled readOnly />
        ) : (
          <SelectField label="Type" options={KINDS} {...f('kind')} />
        )}
        <TextField label="Name" required autoComplete="off" {...f('name')} />
        <SelectField label="Relationship" options={RELATIONSHIPS} {...f('relationship')} />
        <TextField label="Phone" type="tel" required autoComplete="off" {...f('phone')} />
        <TextField label="Alternate phone" type="tel" autoComplete="off" {...f('alternatePhone')} />
        <TextField
          label="Priority"
          type="number"
          min="1"
          max="99"
          hint="1 = call first"
          {...f('priority')}
        />
      </div>
      <CheckboxField
        label="Legal guardian"
        checked={form.values.isLegalGuardian}
        onChange={f('isLegalGuardian').onChange}
      />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          {editing ? 'Save contact' : 'Add contact'}
        </Button>
      </div>
    </form>
  );
}

function IdentifierForm({ patient, onDone, onCancel }) {
  const { options } = useFormOptions();
  const form = useFormState({ type: '', value: '' });
  const f = form.field;
  const submit = form.handleSubmit(
    (v) => ({
      type: v.type ? undefined : 'Choose the identification type',
      value: v.value.trim().length >= 3 ? undefined : 'Enter the identifier (3+ characters)',
    }),
    async (v) => {
      const { data } = await api.post(`/api/v1/patients/${patient.id}/identifiers`, {
        type: v.type,
        value: v.value.trim(),
      });
      onDone(data);
    },
  );
  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      <SelectField
        label="Type"
        required
        placeholder="Choose…"
        options={(options?.identifierTypes ?? []).map((t) => ({ value: t.code, label: t.label }))}
        {...f('type')}
      />
      <TextField label="Identifier" required autoComplete="off" {...f('value')} />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          Add identifier
        </Button>
      </div>
    </form>
  );
}

function InsuranceEditor({ patient, onSaved }) {
  const toast = useToast();
  const [rows, setRows] = useState(() =>
    patient.insurance.map((i) => ({
      provider: i.provider,
      policyNumber: i.policyNumber ?? '',
      memberId: i.memberId ?? '',
    })),
  );
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (i, patch) => setRows((r) => r.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  const save = async () => {
    setError(null);
    if (rows.some((r) => !r.provider.trim()))
      return setError('Every insurance reference needs a provider.');
    setBusy(true);
    try {
      const { data } = await api.put(`/api/v1/patients/${patient.id}/insurance`, {
        insurance: rows.map((r) => ({
          provider: r.provider.trim(),
          policyNumber: orNull(r.policyNumber) ?? undefined,
          memberId: orNull(r.memberId) ?? undefined,
        })),
      });
      toast.show({ tone: 'success', title: 'Insurance references saved' });
      onSaved(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      <FormError>{error}</FormError>
      {rows.length === 0 && <p className="field__hint">No insurance references.</p>}
      {rows.map((r, i) => (
        <div key={i} className="form-grid">
          <TextField
            label="Provider"
            value={r.provider}
            onChange={(e) => set(i, { provider: e.target.value })}
          />
          <TextField
            label="Policy number"
            value={r.policyNumber}
            onChange={(e) => set(i, { policyNumber: e.target.value })}
          />
          <TextField
            label="Member ID"
            value={r.memberId}
            onChange={(e) => set(i, { memberId: e.target.value })}
          />
          <div style={{ alignSelf: 'end' }}>
            <Button variant="ghost" onClick={() => setRows((x) => x.filter((_, idx) => idx !== i))}>
              Remove
            </Button>
          </div>
        </div>
      ))}
      <div className="modal__actions" style={{ justifyContent: 'flex-start' }}>
        {rows.length < 5 && (
          <Button
            variant="secondary"
            onClick={() => setRows((x) => [...x, { provider: '', policyNumber: '', memberId: '' }])}
          >
            Add reference
          </Button>
        )}
        <Button onClick={save} loading={busy}>
          Save insurance references
        </Button>
      </div>
      <p className="field__hint">
        References only — claims and pre-authorization are a later module.
      </p>
    </div>
  );
}

/** Emergency contacts / guardians / attendants, identification records and insurance references. */
export function ContactsTab() {
  const { patient, setPatient } = usePatient();
  const { can } = useAuth();
  const toast = useToast();
  const canEdit = patient.capabilities.canUpdate && can('patient.update');
  const contacts = useApiGet(`/api/v1/patients/${patient.id}/contacts`);
  const [editing, setEditing] = useState(null); // contact | 'new'
  const [addingId, setAddingId] = useState(false);
  const [deactivating, setDeactivating] = useState(null);
  const [idRemoving, setIdRemoving] = useState(null);

  const contactColumns = [
    { key: 'name', header: 'Name', render: (c) => <strong>{c.name}</strong> },
    { key: 'kind', header: 'Type', render: (c) => CONTACT_KIND_LABEL[c.kind] },
    {
      key: 'relationship',
      header: 'Relationship',
      render: (c) => RELATIONSHIP_LABEL[c.relationship] ?? c.relationship,
    },
    { key: 'phone', header: 'Phone', render: (c) => <span className="mono">{c.phone}</span> },
    { key: 'priority', header: 'Priority', render: (c) => c.priority },
    { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (c) =>
        canEdit && (
          <span style={{ display: 'inline-flex', gap: 'var(--space-2)' }}>
            <Button size="sm" variant="secondary" onClick={() => setEditing(c)}>
              Edit
            </Button>
            {c.status === 'active' ? (
              <Button size="sm" variant="secondary" onClick={() => setDeactivating(c)}>
                Deactivate
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await api.patch(`/api/v1/patients/${patient.id}/contacts/${c.id}`, {
                    status: 'active',
                  });
                  contacts.reload();
                }}
              >
                Reactivate
              </Button>
            )}
          </span>
        ),
    },
  ];
  const idColumns = [
    { key: 'type', header: 'Type', render: (i) => i.type.replace(/_/g, ' ') },
    { key: 'value', header: 'Identifier', render: (i) => <span className="mono">{i.value}</span> },
    { key: 'status', header: 'Status', render: (i) => <StatusBadge status={i.status} /> },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (i) =>
        canEdit &&
        i.status === 'active' && (
          <Button size="sm" variant="secondary" onClick={() => setIdRemoving(i)}>
            Deactivate
          </Button>
        ),
    },
  ];

  return (
    <div className="stack">
      <Card title="Emergency contacts, guardians & attendants">
        <div className="stack">
          <DataTable
            caption="Contacts"
            columns={contactColumns}
            rows={contacts.data ?? []}
            loading={contacts.loading}
            error={contacts.error}
            onRetry={contacts.reload}
            emptyTitle="No contacts recorded"
          />
          {canEdit && (
            <div>
              <Button onClick={() => setEditing('new')}>Add contact</Button>
            </div>
          )}
        </div>
      </Card>
      <Card title="Identification">
        <div className="stack">
          <DataTable
            caption="Identifiers"
            columns={idColumns}
            rows={patient.identifiers}
            emptyTitle="No identification recorded"
          />
          <p className="field__hint">Sensitive numbers are always shown masked.</p>
          {canEdit && (
            <div>
              <Button variant="secondary" onClick={() => setAddingId(true)}>
                Add identifier
              </Button>
            </div>
          )}
        </div>
      </Card>
      <Card title="Insurance references">
        {canEdit ? (
          <InsuranceEditor
            key={JSON.stringify(patient.insurance.map((i) => i.id))}
            patient={patient}
            onSaved={(insurance) => setPatient((cur) => ({ ...cur, insurance }))}
          />
        ) : patient.insurance.length ? (
          <ul style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
            {patient.insurance.map((i) => (
              <li key={i.id}>
                {i.provider} {i.policyNumber ? `· ${i.policyNumber}` : ''}{' '}
                {i.status === 'inactive' && <Badge>inactive</Badge>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="field__hint">None recorded.</p>
        )}
      </Card>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add contact' : 'Edit contact'}
      >
        {editing && (
          <ContactForm
            patient={patient}
            contact={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onDone={() => {
              setEditing(null);
              toast.show({ tone: 'success', title: 'Contact saved' });
              contacts.reload();
            }}
          />
        )}
      </Modal>
      <Modal open={addingId} onClose={() => setAddingId(false)} title="Add identifier">
        <IdentifierForm
          patient={patient}
          onCancel={() => setAddingId(false)}
          onDone={(identifiers) => {
            setAddingId(false);
            setPatient((cur) => ({ ...cur, identifiers }));
            toast.show({ tone: 'success', title: 'Identifier added' });
          }}
        />
      </Modal>
      <ActionDialog
        open={Boolean(deactivating)}
        title="Deactivate this contact?"
        message="The contact is kept for history but is no longer shown as reachable."
        confirmLabel="Deactivate"
        onConfirm={async () => {
          await api.patch(`/api/v1/patients/${patient.id}/contacts/${deactivating.id}`, {
            status: 'inactive',
          });
          setDeactivating(null);
          contacts.reload();
        }}
        onClose={() => setDeactivating(null)}
      />
      <ActionDialog
        open={Boolean(idRemoving)}
        title="Deactivate this identifier?"
        message="Identifiers are never erased. A deactivated unique identifier can be used by another patient."
        confirmLabel="Deactivate"
        onConfirm={async () => {
          const { data } = await api.del(
            `/api/v1/patients/${patient.id}/identifiers/${idRemoving.id}`,
          );
          setIdRemoving(null);
          setPatient((cur) => ({ ...cur, identifiers: data }));
        }}
        onClose={() => setIdRemoving(null)}
      />
    </div>
  );
}
