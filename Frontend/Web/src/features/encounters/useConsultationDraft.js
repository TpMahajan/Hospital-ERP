import { useCallback, useEffect, useRef, useState } from 'react';
import { CONSULTATION_SECTION_KEYS } from '@hospital-erp/shared';
import { api } from '../../lib/apiClient.js';

const AUTOSAVE_MS = 2500;
const emptyValues = (c) => ({
  sections: Object.fromEntries(CONSULTATION_SECTION_KEYS.map((k) => [k, c?.sections?.[k] ?? ''])),
  followUp: { date: c?.followUp?.date ?? '', instructions: c?.followUp?.instructions ?? '' },
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The consultation draft: local edits, autosave, explicit save, and revision-conflict handling.
 *
 *  - Every save states the revision it was based on; the API refuses a stale one (409 `stale_revision`) and changes nothing,
 *    so two tabs or two colleagues can never overwrite each other silently. On conflict the draft stops autosaving and the
 *    user chooses: load the latest (dropping their edits) or keep theirs and save over it — an explicit decision.
 *  - Only the sections that changed are sent. Nothing is saved while the visit is not editable.
 *  - `dirty` is true until the server has acknowledged every local change; the workspace uses it to block navigation.
 *
 * state: 'idle' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'error'
 */
export function useConsultationDraft(encounterId, initial, { editable }) {
  const [values, setValues] = useState(() => emptyValues(initial));
  const [base, setBase] = useState(() => emptyValues(initial));
  const [revision, setRevision] = useState(initial?.revision ?? 0);
  const [state, setState] = useState('idle');
  const [error, setError] = useState(null);
  const [savedAt, setSavedAt] = useState(initial?.savedAt ?? null);
  const inflight = useRef(null);
  const latest = useRef({ values, base, revision });
  useEffect(() => {
    latest.current = { values, base, revision };
  });

  const dirty = !same(values, base);

  const diff = useCallback(() => {
    const { values: v, base: b } = latest.current;
    const sections = {};
    for (const k of CONSULTATION_SECTION_KEYS)
      if (v.sections[k] !== b.sections[k]) sections[k] = v.sections[k];
    const followUp = {};
    if (v.followUp.date !== b.followUp.date) followUp.date = v.followUp.date || null;
    if (v.followUp.instructions !== b.followUp.instructions)
      followUp.instructions = v.followUp.instructions || null;
    return { sections, followUp };
  }, []);

  const save = useCallback(
    async ({ autosave = false, overrideRevision } = {}) => {
      if (!editable) return true;
      if (inflight.current) return inflight.current;
      const { sections, followUp } = diff();
      const hasSections = Object.keys(sections).length > 0;
      const hasFollow = Object.keys(followUp).length > 0;
      if (!hasSections && !hasFollow) return true;
      const sent = JSON.parse(JSON.stringify(latest.current.values));
      setState('saving');
      setError(null);
      const run = (async () => {
        try {
          const { data } = await api.put(`/api/v1/encounters/${encounterId}/consultation`, {
            revision: overrideRevision ?? latest.current.revision,
            autosave,
            ...(hasSections ? { sections } : {}),
            ...(hasFollow ? { followUp } : {}),
          });
          setRevision(data.revision);
          setSavedAt(data.savedAt);
          // The server now holds what we sent; anything typed while saving stays dirty and is saved next.
          setBase((b) => ({
            sections: {
              ...b.sections,
              ...Object.fromEntries(Object.keys(sections).map((k) => [k, sent.sections[k]])),
            },
            followUp: hasFollow ? sent.followUp : b.followUp,
          }));
          setState('saved');
          return true;
        } catch (err) {
          const code = err.details?.[0]?.code;
          if (code === 'stale_revision') setState('conflict');
          else setState('error');
          setError(err);
          return false;
        } finally {
          inflight.current = null;
        }
      })();
      inflight.current = run;
      return run;
    },
    [diff, editable, encounterId],
  );

  // Autosave: a quiet period after the last keystroke.
  useEffect(() => {
    if (!editable || !dirty || state === 'conflict' || state === 'saving') return undefined;
    const t = setTimeout(() => save({ autosave: true }), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [values, dirty, editable, state, save]);

  const setSection = (key, value) =>
    setValues((v) => ({ ...v, sections: { ...v.sections, [key]: value } }));
  const setFollowUp = (patch) =>
    setValues((v) => ({ ...v, followUp: { ...v.followUp, ...patch } }));

  /** Conflict choice 1: take the server's latest and drop local edits. */
  const loadLatest = useCallback(async () => {
    const { data } = await api.get(`/api/v1/encounters/${encounterId}/consultation`);
    const fresh = emptyValues(data);
    setValues(fresh);
    setBase(fresh);
    setRevision(data.revision);
    setSavedAt(data.savedAt);
    setState('idle');
    setError(null);
  }, [encounterId]);

  /** Conflict choice 2: keep local edits and save them over the latest revision — only ever on explicit request. */
  const overwrite = useCallback(async () => {
    const { data } = await api.get(`/api/v1/encounters/${encounterId}/consultation`);
    setRevision(data.revision);
    setState('dirty');
    return save({ overrideRevision: data.revision });
  }, [encounterId, save]);

  // Typing after a save (or an error) shows as "unsaved" without any effect-driven state change.
  const shown =
    dirty && ['idle', 'saved', 'error'].includes(state)
      ? state === 'error'
        ? 'error'
        : 'dirty'
      : state;
  return {
    values,
    dirty,
    state: shown,
    error,
    savedAt,
    revision,
    setSection,
    setFollowUp,
    saveNow: () => save({ autosave: false }),
    loadLatest,
    overwrite,
  };
}
