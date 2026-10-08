import { addDays, formatClock, formatDay } from '../../lib/time.js';

/** "Mon, 12 Oct · 9:30 AM" — the appointment's own local date and clock time (the organization's calendar, not the browser's). */
export const whenText = (a) => `${formatDay(a.localDate)} · ${formatClock(a.startTime)}`;

export const DATE_PRESETS = (today) => [
  { key: 'today', label: 'Today', from: today, to: today },
  { key: 'tomorrow', label: 'Tomorrow', from: addDays(today, 1), to: addDays(today, 1) },
  { key: 'week', label: 'Next 7 days', from: today, to: addDays(today, 6) },
];

export const STATUS_FILTERS = [
  { value: 'scheduled,confirmed', label: 'Upcoming (scheduled & confirmed)' },
  { value: 'checked_in,in_progress', label: 'Here now (checked in & in progress)' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled,no_show,rescheduled', label: 'Cancelled, missed & moved' },
];
