import { useState } from 'react';
import {
  Button,
  Card,
  ErrorState,
  FormError,
  Modal,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
  useFormState,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { formatDateTime } from '../../lib/format.js';
import { Can } from '../auth/guards.jsx';
import { ActionDialog, StatusBadge, TIMEZONES, orNull } from './common.jsx';

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD'];

const toForm = (o) => ({
  name: o?.name ?? '',
  code: o?.code ?? '',
  legalName: o?.legalName ?? '',
  timezone: o?.timezone ?? 'Asia/Kolkata',
  locale: o?.locale ?? 'en-IN',
  currency: o?.currency ?? 'INR',
  displayName: o?.branding?.displayName ?? '',
  primaryColor: o?.branding?.primaryColor ?? '',
  tagline: o?.branding?.tagline ?? '',
  email: o?.contact?.email ?? '',
  phone: o?.contact?.phone ?? '',
  website: o?.contact?.website ?? '',
  line1: o?.address?.line1 ?? '',
  line2: o?.address?.line2 ?? '',
  city: o?.address?.city ?? '',
  state: o?.address?.state ?? '',
  postalCode: o?.address?.postalCode ?? '',
  country: o?.address?.country ?? '',
});

function toPayload(v, { creating }) {
  const payload = {
    name: v.name.trim(),
    legalName: orNull(v.legalName),
    timezone: v.timezone.trim(),
    locale: v.locale.trim(),
    currency: v.currency.trim().toUpperCase(),
    branding: {
      displayName: orNull(v.displayName),
      primaryColor: orNull(v.primaryColor),
      tagline: orNull(v.tagline),
    },
    contact: { email: orNull(v.email), phone: orNull(v.phone), website: orNull(v.website) },
    address: {
      line1: orNull(v.line1),
      line2: orNull(v.line2),
      city: orNull(v.city),
      state: orNull(v.state),
      postalCode: orNull(v.postalCode),
      country: orNull(v.country),
    },
  };
  if (creating) payload.code = v.code.trim();
  return payload;
}

function OrganizationForm({ organization, onDone, onCancel }) {
  const creating = !organization;
  const form = useFormState(toForm(organization));
  const submit = form.handleSubmit(
    (v) => ({
      name: v.name.trim().length >= 2 ? undefined : 'Enter the organization name (2+ characters)',
      code:
        creating && !/^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/.test(v.code.trim())
          ? '2–20 letters, digits, "-" or "_"'
          : undefined,
      timezone: v.timezone.trim() ? undefined : 'Choose a timezone',
      locale: v.locale.trim() ? undefined : 'Enter a locale such as en-IN',
      currency: /^[A-Za-z]{3}$/.test(v.currency.trim())
        ? undefined
        : 'Use a 3-letter currency code',
      primaryColor:
        !v.primaryColor.trim() || /^#[0-9a-fA-F]{6}$/.test(v.primaryColor.trim())
          ? undefined
          : 'Use a 6-digit hex colour such as #0f766e',
    }),
    async (v) => {
      const payload = toPayload(v, { creating });
      const { data } = creating
        ? await api.post('/api/v1/organizations', payload)
        : await api.patch(`/api/v1/organizations/${organization.id}`, payload);
      onDone(data);
    },
  );
  const f = form.field;

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      <div className="form-grid">
        <TextField label="Organization name" required {...f('name')} />
        {creating ? (
          <TextField label="Code" required hint="Permanent, e.g. ABC" {...f('code')} />
        ) : (
          <TextField
            label="Code"
            value={organization.code}
            disabled
            readOnly
            hint="Cannot be changed"
          />
        )}
        <TextField label="Legal name" {...f('legalName')} />
      </div>
      <fieldset className="fieldset">
        <legend>Locale &amp; currency</legend>
        <div className="form-grid">
          <TextField label="Timezone" required list="timezones" {...f('timezone')} />
          <datalist id="timezones">
            {TIMEZONES.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <TextField label="Locale" required hint="e.g. en-IN" {...f('locale')} />
          <SelectField
            label="Currency"
            required
            options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            {...f('currency')}
          />
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Branding</legend>
        <div className="form-grid">
          <TextField label="Display name" {...f('displayName')} />
          <TextField label="Primary colour" placeholder="#0f766e" {...f('primaryColor')} />
          <TextField label="Tagline" {...f('tagline')} />
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Contact</legend>
        <div className="form-grid">
          <TextField label="Email" type="email" {...f('email')} />
          <TextField label="Phone" {...f('phone')} />
          <TextField label="Website" placeholder="https://" {...f('website')} />
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Address</legend>
        <div className="form-grid">
          <TextField label="Address line 1" {...f('line1')} />
          <TextField label="Address line 2" {...f('line2')} />
          <TextField label="City" {...f('city')} />
          <TextField label="State" {...f('state')} />
          <TextField label="Postal code" {...f('postalCode')} />
          <TextField label="Country" {...f('country')} />
        </div>
      </fieldset>
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          {creating ? 'Create organization' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

function OrganizationDetails({ id, onChanged }) {
  const toast = useToast();
  const { data, loading, error, reload } = useApiGet(`/api/v1/organizations/${id}`);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState(null); // 'activate' | 'deactivate'

  if (loading) return <Skeleton height="12rem" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const o = data;
  const addr = [
    o.address?.line1,
    o.address?.line2,
    o.address?.city,
    o.address?.state,
    o.address?.postalCode,
    o.address?.country,
  ]
    .filter(Boolean)
    .join(', ');

  const changeStatus = async (reason) => {
    await api.post(`/api/v1/organizations/${o.id}/${status}`, reason ? { reason } : {});
    toast.show({
      tone: 'success',
      title: status === 'deactivate' ? 'Organization deactivated' : 'Organization activated',
    });
    setStatus(null);
    reload();
    onChanged();
  };

  return (
    <>
      <Card title={o.name}>
        <div className="stack">
          <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
            <StatusBadge status={o.status} />
            <span className="mono">{o.code}</span>
            <span className="field__hint">
              {o.counts.activeFacilities} of {o.counts.facilities} facilities active
            </span>
          </div>
          <dl className="kv">
            <dt>Legal name</dt>
            <dd>{o.legalName ?? '—'}</dd>
            <dt>Timezone</dt>
            <dd>{o.timezone}</dd>
            <dt>Locale</dt>
            <dd>{o.locale}</dd>
            <dt>Currency</dt>
            <dd>{o.currency}</dd>
            <dt>Display name</dt>
            <dd>{o.branding?.displayName ?? '—'}</dd>
            <dt>Primary colour</dt>
            <dd>
              {o.branding?.primaryColor ? (
                <>
                  <span
                    aria-hidden="true"
                    style={{
                      display: 'inline-block',
                      width: '0.9em',
                      height: '0.9em',
                      background: o.branding.primaryColor,
                      borderRadius: '2px',
                      marginRight: '0.4em',
                    }}
                  />
                  {o.branding.primaryColor}
                </>
              ) : (
                '—'
              )}
            </dd>
            <dt>Tagline</dt>
            <dd>{o.branding?.tagline ?? '—'}</dd>
            <dt>Email</dt>
            <dd>{o.contact?.email ?? '—'}</dd>
            <dt>Phone</dt>
            <dd>{o.contact?.phone ?? '—'}</dd>
            <dt>Website</dt>
            <dd>{o.contact?.website ?? '—'}</dd>
            <dt>Address</dt>
            <dd>{addr || '—'}</dd>
            <dt>Last updated</dt>
            <dd>{formatDateTime(o.updatedAt)}</dd>
            {o.status === 'inactive' && (
              <>
                <dt>Deactivated</dt>
                <dd>
                  {formatDateTime(o.statusChangedAt)}
                  {o.statusReason ? ` — ${o.statusReason}` : ''}
                </dd>
              </>
            )}
          </dl>
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <Can permission="organization.update">
              <Button onClick={() => setEditing(true)}>Edit organization</Button>
            </Can>
            <Can permission="organization.deactivate">
              {o.status === 'active' ? (
                <Button variant="danger" onClick={() => setStatus('deactivate')}>
                  Deactivate
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => setStatus('activate')}>
                  Activate
                </Button>
              )}
            </Can>
          </div>
        </div>
      </Card>

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit organization">
        <OrganizationForm
          organization={o}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            toast.show({ tone: 'success', title: 'Organization updated' });
            reload();
            onChanged();
          }}
        />
      </Modal>
      <ActionDialog
        open={Boolean(status)}
        title={status === 'deactivate' ? 'Deactivate organization?' : 'Activate organization?'}
        message={
          status === 'deactivate'
            ? 'Everyone in this organization is signed out immediately and cannot sign in until it is activated again. All facilities must already be inactive.'
            : 'Members will be able to sign in again.'
        }
        confirmLabel={status === 'deactivate' ? 'Deactivate' : 'Activate'}
        tone={status === 'deactivate' ? 'danger' : 'primary'}
        askReason
        onConfirm={changeStatus}
        onClose={() => setStatus(null)}
      />
    </>
  );
}

/** /admin/organization — view and configure the organization (platform operators can also create/deactivate). */
export function OrganizationPage() {
  const toast = useToast();
  const list = useApiGet(
    '/api/v1/organizations',
    { limit: 100, sort: 'name' },
    { staleTime: REFERENCE_TTL },
  );
  const [picked, setPicked] = useState('');
  const [creating, setCreating] = useState(false);

  const orgs = list.data ?? [];
  const selectedId = orgs.some((o) => o.id === picked) ? picked : orgs[0]?.id;

  return (
    <div className="stack">
      <PageHeader
        title="Organization"
        description="Hospital identity, locale, branding and contact details."
        actions={
          <Can permission="organization.create">
            <Button onClick={() => setCreating(true)}>New organization</Button>
          </Can>
        }
      />
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.loading && <Skeleton height="12rem" />}
      {!list.loading && !list.error && orgs.length === 0 && (
        <Card>
          <p>No organization is visible to your account.</p>
        </Card>
      )}
      {orgs.length > 1 && (
        <SelectField
          label="Organization"
          value={selectedId}
          onChange={(e) => setPicked(e.target.value)}
          options={orgs.map((o) => ({ value: o.id, label: `${o.name} (${o.code})` }))}
        />
      )}
      {selectedId && (
        <OrganizationDetails key={selectedId} id={selectedId} onChanged={list.reload} />
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="New organization">
        <OrganizationForm
          onCancel={() => setCreating(false)}
          onDone={(created) => {
            setCreating(false);
            toast.show({ tone: 'success', title: 'Organization created' });
            setPicked(created.id);
            list.reload();
          }}
        />
      </Modal>
    </div>
  );
}
