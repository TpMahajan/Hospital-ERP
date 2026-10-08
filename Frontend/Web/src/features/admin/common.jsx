import { useCallback, useState } from 'react';
import {
  Badge,
  Button,
  FormError,
  Modal,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import { toSortParam, useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { useAuth } from '../auth/auth-context.js';
import { useDebounced } from '../../lib/useDebounced.js';

/** Status → badge. Text always accompanies colour. */
export function StatusBadge({ status }) {
  const tone = status === 'active' ? 'success' : status === 'pending' ? 'warning' : 'neutral';
  return <Badge tone={tone}>{status}</Badge>;
}

/**
 * Server-driven list state: page, sort, debounced search and filters, all turned into API query params.
 * Changing any filter returns to page 1. Nothing is filtered or paginated in the browser.
 */
export function useListQuery({
  sort: initialSort = { field: 'name', direction: 'asc' },
  limit = 10,
  filters: initialFilters = {},
} = {}) {
  const [page, setPage] = useState(1);
  const [sort, setSortState] = useState(initialSort);
  const [q, setQState] = useState('');
  const [filters, setFilters] = useState(initialFilters);
  const search = useDebounced(q, 300);

  return {
    page,
    setPage,
    sort,
    setSort: (s) => {
      setSortState(s);
      setPage(1);
    },
    q,
    setQ: (value) => {
      setQState(value);
      setPage(1);
    },
    filters,
    setFilter: (key, value) => {
      setFilters((f) => ({ ...f, [key]: value }));
      setPage(1);
    },
    params: { page, limit, sort: toSortParam(sort), q: search || undefined, ...filters },
  };
}

/** Search box + select filters in one toolbar. `filters`: [{ key, label, options, placeholder }]. */
export function FilterBar({ list, searchLabel = 'Search', searchHint, filters = [] }) {
  return (
    <div className="toolbar">
      <TextField
        label={searchLabel}
        type="search"
        value={list.q}
        onChange={(e) => list.setQ(e.target.value)}
        placeholder={searchHint}
      />
      {filters.map((f) => (
        <SelectField
          key={f.key}
          label={f.label}
          value={list.filters[f.key] ?? ''}
          onChange={(e) => list.setFilter(f.key, e.target.value)}
          placeholder={f.placeholder}
          options={f.options}
        />
      ))}
    </div>
  );
}

/**
 * Run an API action with consistent feedback: a success toast, or an error toast carrying the server's
 * message (so a 403 reads "You do not have permission…", not a silent failure). Resolves { ok, error, result }.
 */
export function useAction() {
  const toast = useToast();
  return useCallback(
    async (fn, success) => {
      try {
        const result = await fn();
        if (success) toast.show({ tone: 'success', title: success });
        return { ok: true, result };
      } catch (error) {
        toast.show({
          tone: 'error',
          title: error?.status === 403 ? 'Not permitted' : 'Action failed',
          message: error?.message,
        });
        return { ok: false, error };
      }
    },
    [toast],
  );
}

function ActionBody({
  message,
  confirmLabel,
  tone,
  askReason,
  reasonRequired,
  reasonMin,
  onConfirm,
  onClose,
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    if (askReason && reasonRequired && reason.trim().length < reasonMin) {
      setError(`Please say why (at least ${reasonMin} characters).`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim() || undefined);
    } catch (err) {
      setError(err?.message ?? 'Something went wrong.');
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p>{message}</p>
      {askReason && (
        <TextAreaField
          label={reasonRequired ? 'Reason' : 'Reason (optional)'}
          required={reasonRequired}
          hint="Recorded in the audit log."
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <FormError>{error}</FormError>
      <div className="modal__actions">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant={tone} onClick={submit} loading={busy}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Confirmation for sensitive actions, with an optional audit reason. State resets on every open because
 * the Modal only renders its children while open. `onConfirm(reason)` may throw to show an inline error;
 * on success the caller closes the dialog.
 */
export function ActionDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  tone = 'danger',
  askReason = false,
  reasonRequired = false,
  reasonMin = 3,
  onConfirm,
  onClose,
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <ActionBody
        message={message}
        confirmLabel={confirmLabel}
        tone={tone}
        askReason={askReason}
        reasonRequired={reasonRequired}
        reasonMin={reasonMin}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    </Modal>
  );
}

/** One-time credential display (temporary passwords). Never persisted by the UI. */
export function TemporaryPasswordDialog({ open, title, subject, password, onClose }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="stack">
        <p>
          Give this temporary password to <strong>{subject}</strong>. It is shown{' '}
          <strong>only now</strong> and is never stored in readable form. They must choose a new
          password at first sign-in.
        </p>
        <p className="secret" data-testid="temporary-password">
          {password}
        </p>
        <div className="modal__actions">
          <Button variant="secondary" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button onClick={onClose}>I have saved it</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Human description of an assignment scope as returned by GET /users/:id. */
export function describeAssignmentScope(scope) {
  if (scope.platformWide) return 'Entire platform';
  const org = scope.organization?.name ?? 'Organization';
  if (scope.departments?.length) {
    const facility = scope.facilities?.[0]?.name ?? 'facility';
    return `${scope.departments.map((d) => d.name).join(', ')} · ${facility}`;
  }
  if (scope.facilities?.length) return scope.facilities.map((f) => f.name).join(', ');
  return `All of ${org}`;
}

/** Trim a form string; empty → null (clears optional API fields). */
export const orNull = (v) => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

export const compact = (obj) => {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out;
};

export const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'Australia/Sydney',
  'UTC',
];

/** True when the signed-in user holds any platform-wide grant (UX only — the API decides). */
export function useIsPlatform() {
  const { grants } = useAuth();
  return grants.some((g) => g.scope.organizationId === null);
}

/**
 * Organizations visible to the caller (small, bounded list). Only platform operators need to choose among
 * organizations; everyone else works inside their own, which the server infers.
 */
export function useOrganizations() {
  const platform = useIsPlatform();
  const { can } = useAuth();
  const result = useApiGet(
    '/api/v1/organizations',
    { limit: 100, sort: 'name' },
    { enabled: platform && can('organization.read'), staleTime: REFERENCE_TTL },
  );
  return { platform, organizations: result.data ?? [], loading: result.loading };
}

export const orgOptions = (organizations) =>
  organizations.map((o) => ({ value: o.id, label: `${o.name} (${o.code})` }));
