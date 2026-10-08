import { CONSULTATION_SECTIONS } from '@hospital-erp/shared';
import { Button, TextAreaField, TextField } from '../../design-system/components/index.js';
import { ClinicalSection } from '../../design-system/clinical/index.js';
import { formatDateTime } from '../../lib/format.js';

const GROUPS = [
  {
    title: 'Presenting problem',
    keys: ['chiefComplaint', 'historyOfPresentIllness', 'pastHistory'],
  },
  { title: 'Findings', keys: ['examination'] },
  { title: 'Assessment & plan', keys: ['assessment', 'plan'] },
];
const HINTS = {
  chiefComplaint: 'In the patient’s words — a line is enough.',
  historyOfPresentIllness: 'Onset, duration, course, what makes it better or worse.',
  pastHistory: 'Relevant conditions, medications, family and social history.',
  examination: 'Findings on examination.',
  assessment: 'Your clinical impression. Record formal diagnoses in the Diagnosis tab.',
  plan: 'Treatment, investigations, advice.',
};

const STATE_TEXT = {
  idle: 'No changes',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'All changes saved',
  conflict: 'Edit conflict',
  error: 'Not saved',
};

export function SaveIndicator({ draft }) {
  return (
    <span className={`save-state save-state--${draft.state}`} role="status" aria-live="polite">
      {STATE_TEXT[draft.state]}
      {draft.state === 'saved' && draft.savedAt ? ` · ${formatDateTime(draft.savedAt)}` : ''}
    </span>
  );
}

/**
 * The structured consultation: chief complaint, history, examination, assessment, plan and follow-up. Sections keep the
 * work scannable (no single giant textarea); autosave runs quietly and "Save now" is always available. When the visit is
 * not editable (not started, completed, or not yours) the same content is shown read-only.
 */
export function ConsultationTab({ draft, editable }) {
  const conflict = draft.state === 'conflict';
  return (
    <div className="stack">
      {conflict && (
        <div className="banner banner--warning stack" role="alert">
          <strong>This consultation was changed somewhere else.</strong>
          <span>
            Your edits are still on this screen and were not saved. Nothing has been overwritten.
          </span>
          <span className="row">
            <Button variant="secondary" size="sm" onClick={draft.loadLatest}>
              Load the latest version (discard my edits)
            </Button>
            <Button size="sm" onClick={draft.overwrite}>
              Keep my version and save over it
            </Button>
          </span>
        </div>
      )}
      {draft.state === 'error' && (
        <p className="form-error" role="alert">
          Could not save: {draft.error?.message ?? 'unknown error'}. Your text is safe on this
          screen — try “Save now”.
        </p>
      )}
      {!editable && (
        <p className="banner" role="note">
          This consultation is read-only here.
        </p>
      )}
      {GROUPS.map((g) => (
        <ClinicalSection key={g.title} title={g.title}>
          {g.keys.map((k) => (
            <TextAreaField
              key={k}
              label={CONSULTATION_SECTIONS[k].label}
              hint={`${HINTS[k]} (${draft.values.sections[k].length}/${CONSULTATION_SECTIONS[k].max})`}
              rows={k === 'chiefComplaint' ? 2 : 4}
              maxLength={CONSULTATION_SECTIONS[k].max}
              readOnly={!editable}
              value={draft.values.sections[k]}
              onChange={(e) => draft.setSection(k, e.target.value)}
            />
          ))}
        </ClinicalSection>
      ))}
      <ClinicalSection title="Follow-up">
        <div className="form-grid">
          <TextField
            label="Follow-up date"
            type="date"
            readOnly={!editable}
            value={draft.values.followUp.date}
            onChange={(e) => draft.setFollowUp({ date: e.target.value })}
          />
          <TextAreaField
            label="Follow-up instructions"
            rows={2}
            maxLength={1000}
            readOnly={!editable}
            value={draft.values.followUp.instructions}
            onChange={(e) => draft.setFollowUp({ instructions: e.target.value })}
          />
        </div>
      </ClinicalSection>
      {editable && (
        <div className="row row--between">
          <SaveIndicator draft={draft} />
          <Button
            variant="secondary"
            onClick={draft.saveNow}
            loading={draft.state === 'saving'}
            disabled={!draft.dirty || conflict}
          >
            Save now
          </Button>
        </div>
      )}
    </div>
  );
}
