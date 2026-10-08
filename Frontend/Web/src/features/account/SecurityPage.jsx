import { useState } from 'react';
import { Link } from 'react-router';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  PageHeader,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';

/** Own sessions/devices (Project Context §15 "Session/device management"). */
export function SecurityPage() {
  const toast = useToast();
  const { data, loading, error, reload } = useApiGet('/api/v1/auth/sessions');
  const [revoking, setRevoking] = useState(null); // session | 'others'
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    try {
      if (revoking === 'others') {
        const { data: r } = await api.post('/api/v1/auth/logout-all');
        toast.show({
          tone: 'success',
          title: 'Signed out other devices',
          message: `${r.revoked} session(s) ended.`,
        });
      } else {
        await api.del(`/api/v1/auth/sessions/${revoking.id}`);
        toast.show({ tone: 'success', title: 'Session ended' });
      }
      setRevoking(null);
      reload();
    } catch (err) {
      toast.show({ tone: 'error', title: 'Could not end the session', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: 'device',
      header: 'Device',
      render: (s) => (
        <span>
          {s.device?.name ?? s.device?.platform ?? 'Unknown device'}{' '}
          {s.current && <Badge tone="success">This device</Badge>}
        </span>
      ),
    },
    { key: 'client', header: 'Client', render: (s) => s.device?.clientType },
    { key: 'ip', header: 'IP address', render: (s) => <span className="mono">{s.ip ?? '—'}</span> },
    { key: 'lastUsedAt', header: 'Last active', render: (s) => formatDateTime(s.lastUsedAt) },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (s) =>
        s.current ? null : (
          <Button variant="secondary" size="sm" onClick={() => setRevoking(s)}>
            Sign out
          </Button>
        ),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Sessions & security"
        description="Devices currently signed in to your account."
        actions={
          <>
            <Link className="btn btn--secondary" to="/account/password">
              Change password
            </Link>
            <Button
              variant="danger"
              onClick={() => setRevoking('others')}
              disabled={(data?.length ?? 0) < 2}
            >
              Sign out other devices
            </Button>
          </>
        }
      />
      <DataTable
        caption="Active sessions"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
      />
      <ConfirmDialog
        open={Boolean(revoking)}
        title={revoking === 'others' ? 'Sign out all other devices?' : 'Sign out this device?'}
        message="Those devices will need to sign in again."
        confirmLabel="Sign out"
        loading={busy}
        onConfirm={confirm}
        onCancel={() => setRevoking(null)}
      />
    </div>
  );
}
