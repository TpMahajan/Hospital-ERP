import { useState } from 'react';
import {
  Button,
  CheckboxField,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from '../../design-system/components/index.js';
import { Drawer, PlaceFields, ProviderSelect } from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { minutesOf } from '../../lib/time.js';

const DAYS = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
];
const SLOT_OPTIONS = [5, 10, 15, 20, 30, 45, 60].map((m) => ({
  value: String(m),
  label: `${m} minutes`,
}));

const emptyWeek = () =>
  Object.fromEntries(
    DAYS.map(([d]) => [d, { on: false, ranges: [{ start: '09:00', end: '13:00' }] }]),
  );
const fromSchedule = (s) => {
  const week = emptyWeek();
  for (const d of s?.weekly ?? [])
    week[d.day] = { on: true, ranges: d.ranges.map((r) => ({ ...r })) };
  return week;
};

/** Problems with the pattern the browser can spot immediately (the API validates the same rules). */
function weekProblems(week) {
  const out = [];
  for (const [day, label] of DAYS) {
    const d = week[day];
    if (!d.on) continue;
    const sorted = [...d.ranges].sort((a, b) => a.start.localeCompare(b.start));
    sorted.forEach((r, i) => {
      if (!r.start || !r.end) out.push(`${label}: fill in both times.`);
      else if (minutesOf(r.start) >= minutesOf(r.end))
        out.push(`${label}: ${r.start}–${r.end} must start before it ends.`);
      else if (i > 0 && sorted[i - 1].end > r.start) out.push(`${label}: two sessions overlap.`);
    });
  }
  if (!DAYS.some(([d]) => week[d].on)) out.push('Choose at least one working day.');
  return out;
}

/** Create or edit a provider's weekly pattern. Place and provider are fixed once created (a new place is a new schedule). */
export function ScheduleDrawer({ schedule, onClose, onSaved }) {
  const editing = Boolean(schedule);
  const [place, setPlace] = useState({
    facilityId: schedule?.facilityId ?? '',
    departmentId: schedule?.departmentId ?? '',
  });
  const [providerId, setProviderId] = useState(schedule?.providerId ?? '');
  const [slot, setSlot] = useState(String(schedule?.slotMinutes ?? 15));
  const [week, setWeek] = useState(() => fromSchedule(schedule));
  const [validFrom, setValidFrom] = useState(schedule?.validFrom ?? '');
  const [validTo, setValidTo] = useState(schedule?.validTo ?? '');
  const [notes, setNotes] = useState(schedule?.notes ?? '');
  const [errors, setErrors] = useState([]);
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  const setDay = (day, patch) => setWeek((w) => ({ ...w, [day]: { ...w[day], ...patch } }));
  const setRange = (day, i, patch) =>
    setDay(day, { ranges: week[day].ranges.map((r, idx) => (idx === i ? { ...r, ...patch } : r)) });
  const copyFirstToAll = () => {
    const first = DAYS.find(([d]) => week[d].on);
    if (!first) return;
    const src = week[first[0]];
    setWeek((w) =>
      Object.fromEntries(
        DAYS.map(([d]) => [
          d,
          w[d].on ? { on: true, ranges: src.ranges.map((r) => ({ ...r })) } : w[d],
        ]),
      ),
    );
  };

  const submit = async () => {
    const problems = weekProblems(week);
    if (!editing && (!place.facilityId || !place.departmentId || !providerId))
      problems.unshift('Choose the facility, department and provider.');
    if (validFrom && validTo && validFrom > validTo)
      problems.push('The end date must not be before the start date.');
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    setFormError(null);
    const weekly = DAYS.filter(([d]) => week[d].on).map(([d]) => ({
      day: d,
      ranges: week[d].ranges.map((r) => ({ start: r.start, end: r.end })),
    }));
    try {
      const body = {
        slotMinutes: Number(slot),
        weekly,
        validFrom: validFrom || (editing ? null : undefined),
        validTo: validTo || (editing ? null : undefined),
        notes: notes.trim() || (editing ? null : undefined),
      };
      const { data } = editing
        ? await api.patch(`/api/v1/schedules/${schedule.id}`, body)
        : await api.post('/api/v1/schedules', { ...place, providerId, ...body });
      onSaved(data);
    } catch (err) {
      setFormError(err.message);
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        editing
          ? `Edit schedule — ${schedule.provider?.displayName ?? ''}`
          : 'New provider schedule'
      }
      width="44rem"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {editing ? 'Save schedule' : 'Create schedule'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{formError}</FormError>
        {errors.length > 0 && (
          <div className="form-error" role="alert">
            <ul className="list-plain">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        {editing ? (
          <p className="banner">
            {schedule.provider?.displayName} · {schedule.departmentName}, {schedule.facilityName}.
            To move a provider to another place, create a new schedule there.
          </p>
        ) : (
          <div className="form-grid">
            <PlaceFields
              permission="schedule.manage"
              value={place}
              onChange={(p) => {
                setPlace(p);
                setProviderId('');
              }}
            />
            <ProviderSelect
              facilityId={place.facilityId}
              departmentId={place.departmentId}
              value={providerId}
              onChange={setProviderId}
            />
          </div>
        )}
        <SelectField
          label="Appointment length"
          value={slot}
          onChange={(e) => setSlot(e.target.value)}
          options={SLOT_OPTIONS}
          hint="Each appointment takes one slot of this length."
        />
        <fieldset className="fieldset">
          <legend>Working days and hours</legend>
          <div className="stack">
            {DAYS.map(([d, label]) => (
              <div key={d} className="sched-day">
                <CheckboxField
                  label={label}
                  checked={week[d].on}
                  onChange={(e) => setDay(d, { on: e.target.checked })}
                />
                {week[d].on && (
                  <div className="stack" style={{ gap: 'var(--space-2)' }}>
                    {week[d].ranges.map((r, i) => (
                      <div key={i} className="row">
                        <TextField
                          label={`${label} session ${i + 1} start`}
                          type="time"
                          value={r.start}
                          onChange={(e) => setRange(d, i, { start: e.target.value })}
                        />
                        <TextField
                          label={`${label} session ${i + 1} end`}
                          type="time"
                          value={r.end}
                          onChange={(e) => setRange(d, i, { end: e.target.value })}
                        />
                        {week[d].ranges.length > 1 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setDay(d, { ranges: week[d].ranges.filter((_, idx) => idx !== i) })
                            }
                            aria-label={`Remove ${label} session ${i + 1}`}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    ))}
                    {week[d].ranges.length < 4 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDay(d, {
                            ranges: [...week[d].ranges, { start: '14:00', end: '17:00' }],
                          })
                        }
                      >
                        + Add a session (e.g. afternoon)
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
            <Button variant="secondary" size="sm" onClick={copyFirstToAll}>
              Copy the first working day’s hours to all selected days
            </Button>
          </div>
        </fieldset>
        <div className="form-grid">
          <TextField
            label="Valid from (optional)"
            type="date"
            value={validFrom}
            onChange={(e) => setValidFrom(e.target.value)}
          />
          <TextField
            label="Valid until (optional)"
            type="date"
            value={validTo}
            min={validFrom || undefined}
            onChange={(e) => setValidTo(e.target.value)}
          />
        </div>
        <TextAreaField
          label="Notes (optional)"
          maxLength={300}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </Drawer>
  );
}
