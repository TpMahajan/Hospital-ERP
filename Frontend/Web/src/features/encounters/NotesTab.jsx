import { useState } from 'react';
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
  NOTE_TYPE,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { useAuth } from '../auth/auth-context.js';

function NoteEditor({ initial, encounter, allowedTypes, onDone, onCancel }) {
  const toast = useToast();
  const [type, setType] = useState(initial?.type ?? allowedTypes[0]);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  const run = async (finalize) => {
    if (!content.trim()) return setError('Write the note first.');
    setBusy(finalize ? 'final' : 'draft');
    setError(null);
    try {
      let note;
      if (initial) {
        ({ data: note } = await api.patch(`/api/v1/clinical/notes/${initial.id}`, {
          revision: initial.revision,
          content: content.trim(),
          title: title.trim(),
        }));
        if (finalize)
          ({ data: note } = await api.post(`/api/v1/clinical/notes/${note.id}/finalize`, {
            revision: note.revision,
          }));
      } else {
        ({ data: note } = await api.post(`/api/v1/encounters/${encounter.id}/notes`, {
          type,
          content: content.trim(),
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(finalize ? { finalize: true } : {}),
        }));
      }
      toast.show({
        tone: 'success',
        title: finalize || type === 'addendum' ? 'Note signed' : 'Draft saved',
      });
      onDone(note);
    } catch (err) {
      setError(
        err.details?.[0]?.code === 'stale_revision'
          ? 'This note was changed elsewhere — reload before saving.'
          : err.message,
      );
      setBusy(null);
    }
  };
  const signed = type === 'addendum';
  return (
    <div className="panel stack">
      <FormError>{error}</FormError>
      <div className="form-grid">
        {!initial && (
          <SelectField
            label="Type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            options={allowedTypes.map((t) => ({ value: t, label: NOTE_TYPE[t] }))}
          />
        )}
        <TextField
          label="Title (optional)"
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <TextAreaField
        label="Note"
        required
        rows={6}
        maxLength={10000}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        hint={
          signed
            ? 'An addendum is signed as soon as you save it.'
            : 'Save as a draft while you work; sign it when final. A signed note can only be amended, with a reason.'
        }
      />
      <div className="row">
        {!signed && (
          <Button variant="secondary" onClick={() => run(false)} loading={busy === 'draft'}>
            Save draft
          </Button>
        )}
        <Button onClick={() => run(true)} loading={busy === 'final'}>
          {signed ? 'Save addendum' : 'Sign note'}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={Boolean(busy)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function AmendForm({ note, onDone, onCancel }) {
  const [content, setContent] = useState(note.content);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!content.trim() || content.trim() === note.content)
      return setError('Change the text before amending.');
    if (reason.trim().length < 3) return setError('Say why the note is being amended.');
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post(`/api/v1/clinical/notes/${note.id}/amend`, {
        revision: note.revision,
        content: content.trim(),
        reason: reason.trim(),
      });
      onDone(data);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      <FormError>{error}</FormError>
      <p className="banner banner--warning">
        Amending a signed note. The original text stays on record in the amendment trail.
      </p>
      <TextAreaField
        label="Corrected note"
        rows={6}
        maxLength={10000}
        value={content}
        onChange={(e) => setContent(e.target.value)}
      />
      <TextField
        label="Reason for the amendment"
        required
        value={reason}
        maxLength={300}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="row">
        <Button onClick={submit} loading={busy}>
          Save amendment
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Clinical notes: draft → signed (read-only) → amended with a reason and a trail. Addenda may be added after completion. */
export function NotesTab({ encounter, editable }) {
  const { user } = useAuth();
  const { data, loading, error, reload } = useApiGet(`/api/v1/encounters/${encounter.id}/notes`);
  const [mode, setMode] = useState(null); // 'new' | { edit: id } | { amend: id }
  const items = data?.items ?? [];
  const completed = encounter.status === 'completed';
  const canWrite = encounter.permissions.clinicalWrite;
  const types = completed ? ['addendum'] : ['progress', 'procedure', 'addendum'];
  const canAdd = canWrite && (editable || completed);
  const done = () => {
    setMode(null);
    reload();
  };
  return (
    <ClinicalSection
      title="Clinical notes"
      description={
        completed
          ? 'The visit is complete — add an addendum for anything new.'
          : 'Narrative notes for this visit.'
      }
      actions={
        canAdd &&
        mode !== 'new' && (
          <Button size="sm" onClick={() => setMode('new')}>
            {completed ? 'Add addendum' : 'New note'}
          </Button>
        )
      }
    >
      {mode === 'new' && (
        <NoteEditor
          encounter={encounter}
          allowedTypes={types}
          onDone={done}
          onCancel={() => setMode(null)}
        />
      )}
      {loading && !data ? (
        <Skeleton height="4rem" />
      ) : error ? (
        <ErrorState title="Could not load notes" error={error} onRetry={reload} />
      ) : items.length === 0 && mode !== 'new' ? (
        <p className="muted">No notes for this visit.</p>
      ) : (
        <ul className="list-plain">
          {items.map((n) => (
            <li key={n.id} className="dxcard">
              {mode?.edit === n.id ? (
                <NoteEditor
                  initial={n}
                  encounter={encounter}
                  allowedTypes={[n.type]}
                  onDone={done}
                  onCancel={() => setMode(null)}
                />
              ) : mode?.amend === n.id ? (
                <AmendForm note={n} onDone={done} onCancel={() => setMode(null)} />
              ) : (
                <>
                  <div className="row row--between">
                    <strong className="wrap-anywhere">{n.title || NOTE_TYPE[n.type]}</strong>
                    <span className="row">
                      <Badge tone="neutral">{NOTE_TYPE[n.type]}</Badge>
                      <ClinicalStatusBadge status={n.status} />
                    </span>
                  </div>
                  <p className="muted">
                    {n.author.displayName} · {formatDateTime(n.finalizedAt ?? n.createdAt)}
                  </p>
                  <p className="wrap-anywhere" style={{ whiteSpace: 'pre-wrap' }}>
                    {n.content}
                  </p>
                  {n.amendments.length > 0 && (
                    <details>
                      <summary>
                        Amended {n.amendments.length} time{n.amendments.length === 1 ? '' : 's'} —
                        view trail
                      </summary>
                      <ol className="list-plain" style={{ marginTop: 'var(--space-2)' }}>
                        {n.amendments.map((a, i) => (
                          <li key={i} className="panel">
                            <p>
                              <strong>{a.by.displayName ?? 'Staff'}</strong> ·{' '}
                              {formatDateTime(a.at)} — <em>{a.reason}</em>
                            </p>
                            <p className="muted">Replaced text:</p>
                            <p className="wrap-anywhere" style={{ whiteSpace: 'pre-wrap' }}>
                              {a.previousContent}
                            </p>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                  <div className="row">
                    {n.status === 'draft' && canWrite && n.author.id === user?.id && (
                      <Button size="sm" variant="secondary" onClick={() => setMode({ edit: n.id })}>
                        Edit draft
                      </Button>
                    )}
                    {n.status === 'final' && canWrite && n.author.id === user?.id && (
                      <Button size="sm" variant="ghost" onClick={() => setMode({ amend: n.id })}>
                        Amend
                      </Button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </ClinicalSection>
  );
}
