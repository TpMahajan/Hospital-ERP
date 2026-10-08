import { useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  DataTable,
  FormError,
  Modal,
  SelectField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { ActionDialog } from '../admin/common.jsx';
import { usePatient } from './common.jsx';

const CLASSIFICATIONS = [
  ['identity', 'Identity document'],
  ['referral', 'Referral'],
  ['consent', 'Consent'],
  ['external_report', 'External report'],
  ['insurance', 'Insurance'],
  ['profile_photo', 'Profile photo'],
  ['other', 'Other'],
];
const MAX_MB = 10;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx,.dcm';
const kb = (n) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;

function UploadForm({ patient, onDone, onCancel }) {
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [classification, setClassification] = useState('other');
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!file) return setError('Choose a file to upload.');
    if (file.size > MAX_MB * 1024 * 1024) return setError(`The file is larger than ${MAX_MB} MB.`);
    setBusy(true);
    try {
      await api.upload(`/api/v1/patients/${patient.id}/documents`, file, {
        query: { filename: file.name, classification, title: title.trim() || undefined },
      });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{error}</FormError>
      <div className="field">
        <label className="field__label" htmlFor="doc-file">
          File *
        </label>
        <input
          id="doc-file"
          ref={input}
          className="input"
          type="file"
          accept={ACCEPT}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <span className="field__hint">
          PDF, image, text, Office or DICOM — up to {MAX_MB} MB. The file’s content is checked on
          the server, not just its name.
        </span>
      </div>
      <SelectField
        label="Kind of document"
        options={CLASSIFICATIONS.map(([value, label]) => ({ value, label }))}
        value={classification}
        onChange={(e) => setClassification(e.target.value)}
      />
      <TextField
        label="Title (optional)"
        maxLength={150}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          Upload
        </Button>
      </div>
    </form>
  );
}

export function DocumentsTab() {
  const { patient } = usePatient();
  const toast = useToast();
  const docs = useApiGet(`/api/v1/patients/${patient.id}/documents`);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(null);
  const cap = patient.capabilities;

  const open = async (doc) => {
    try {
      const { data } = await api.get(`/api/v1/patients/${patient.id}/documents/${doc.id}/url`);
      // The signed URL is short-lived and authorizes only this file; open it without leaking the referrer.
      window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.show({ tone: 'error', title: 'Could not open the document', message: err.message });
    }
  };

  const columns = [
    {
      key: 'title',
      header: 'Document',
      render: (d) => (
        <div>
          <strong>{d.title ?? d.filename}</strong>
          {d.title && <div className="field__hint">{d.filename}</div>}
        </div>
      ),
    },
    {
      key: 'classification',
      header: 'Kind',
      render: (d) => <Badge>{d.classification.replace('_', ' ')}</Badge>,
    },
    { key: 'size', header: 'Size', render: (d) => kb(d.size) },
    { key: 'createdAt', header: 'Uploaded', render: (d) => formatDateTime(d.createdAt) },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (d) => (
        <span style={{ display: 'inline-flex', gap: 'var(--space-2)' }}>
          <Button size="sm" variant="secondary" onClick={() => open(d)}>
            View
          </Button>
          {cap.canDeleteDocuments && (
            <Button size="sm" variant="danger" onClick={() => setRemoving(d)}>
              Remove
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <Card title="Documents">
      <div className="stack">
        <DataTable
          caption="Patient documents"
          columns={columns}
          rows={docs.data ?? []}
          loading={docs.loading}
          error={docs.error}
          onRetry={docs.reload}
          emptyTitle="No documents"
          emptyDescription="Referral letters, consent forms, identity documents and external reports appear here."
        />
        {cap.canUploadDocuments && (
          <div>
            <Button onClick={() => setUploading(true)}>Upload document</Button>
          </div>
        )}
        <p className="field__hint">
          Documents are stored encrypted in object storage and opened through short-lived links;
          every access is audited.
        </p>
      </div>
      <Modal open={uploading} onClose={() => setUploading(false)} title="Upload document">
        <UploadForm
          patient={patient}
          onCancel={() => setUploading(false)}
          onDone={() => {
            setUploading(false);
            toast.show({ tone: 'success', title: 'Document uploaded' });
            docs.reload();
          }}
        />
      </Modal>
      <ActionDialog
        open={Boolean(removing)}
        title="Remove this document?"
        message="It is removed from the patient’s record and can no longer be opened. The stored file is retained for compliance."
        confirmLabel="Remove document"
        askReason
        onConfirm={async (reason) => {
          await api.del(`/api/v1/patients/${patient.id}/documents/${removing.id}`, {
            body: reason ? { reason } : {},
          });
          setRemoving(null);
          toast.show({ tone: 'success', title: 'Document removed' });
          docs.reload();
        }}
        onClose={() => setRemoving(null)}
      />
    </Card>
  );
}
