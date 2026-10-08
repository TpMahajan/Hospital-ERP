import { useState } from 'react';
import { ORDER_PRIORITIES, ORDER_TYPES } from '@hospital-erp/shared';
import {
  Badge,
  Button,
  ErrorState,
  FormError,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  ClinicalSection,
  ClinicalStatusBadge,
  ORDER_PRIORITY,
  ORDER_TYPE,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog } from '../admin/common.jsx';

/** Clinical orders — foundation only: request and cancel. Laboratory, radiology and pharmacy pick these up in their own phases. */
export function OrdersTab({ encounter, editable }) {
  const toast = useToast();
  const { user } = useAuth();
  const { data, loading, error, reload } = useApiGet(`/api/v1/encounters/${encounter.id}/orders`);
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState('lab');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('routine');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const items = data?.items ?? [];

  const submit = async (e) => {
    e.preventDefault();
    if (description.trim().length < 2) return setFormError('Describe what is being requested.');
    setBusy(true);
    setFormError(null);
    try {
      await api.post(`/api/v1/encounters/${encounter.id}/orders`, {
        type,
        description: description.trim(),
        priority,
        ...(notes.trim() ? { clinicalNotes: notes.trim() } : {}),
      });
      toast.show({ tone: 'success', title: 'Order requested' });
      setAdding(false);
      setDescription('');
      setNotes('');
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ClinicalSection
      title="Orders"
      description="Tests and procedures you request. They are recorded now; the owning department picks them up in a later release."
      actions={
        editable &&
        encounter.permissions.orderCreate &&
        !adding && (
          <Button size="sm" onClick={() => setAdding(true)}>
            New order
          </Button>
        )
      }
    >
      {adding && (
        <form className="panel form" onSubmit={submit} noValidate>
          <FormError>{formError}</FormError>
          <div className="form-grid">
            <SelectField
              label="Type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              options={ORDER_TYPES.map((t) => ({ value: t, label: ORDER_TYPE[t] }))}
            />
            <SelectField
              label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              options={ORDER_PRIORITIES.map((p) => ({ value: p, label: ORDER_PRIORITY[p] }))}
            />
          </div>
          <TextField
            label="What is requested"
            required
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Complete blood count"
          />
          <TextAreaField
            label="Clinical notes (optional)"
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="row">
            <Button type="submit" loading={busy}>
              Request order
            </Button>
            <Button variant="secondary" onClick={() => setAdding(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {loading && !data ? (
        <Skeleton height="4rem" />
      ) : error ? (
        <ErrorState title="Could not load orders" error={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <p className="muted">No orders for this visit.</p>
      ) : (
        <ul className="list-plain">
          {items.map((o) => (
            <li key={o.id} className="dxcard">
              <div className="row row--between">
                <strong className="wrap-anywhere">{o.description}</strong>
                <span className="row">
                  <Badge tone="info">{ORDER_TYPE[o.type]}</Badge>
                  {o.priority !== 'routine' && (
                    <Badge tone="warning">{ORDER_PRIORITY[o.priority]}</Badge>
                  )}
                  <ClinicalStatusBadge status={o.status} />
                </span>
              </div>
              <p className="muted">
                <span className="mono">{o.number}</span> · {o.orderedBy.displayName} ·{' '}
                {formatDateTime(o.requestedAt)}
              </p>
              {o.clinicalNotes && <p className="wrap-anywhere">{o.clinicalNotes}</p>}
              {o.cancelReason && <p className="muted">Cancelled: {o.cancelReason}</p>}
              {o.status === 'requested' && o.orderedBy.id === user?.id && editable && (
                <Button size="sm" variant="ghost" onClick={() => setCancelling(o)}>
                  Cancel order
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ActionDialog
        open={Boolean(cancelling)}
        title="Cancel this order?"
        message="The request is withdrawn. This is recorded with your reason."
        confirmLabel="Cancel order"
        tone="danger"
        askReason
        reasonRequired
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          await api.post(`/api/v1/clinical/orders/${cancelling.id}/cancel`, { reason });
          toast.show({ tone: 'success', title: 'Order cancelled' });
          setCancelling(null);
          reload();
        }}
      />
    </ClinicalSection>
  );
}
