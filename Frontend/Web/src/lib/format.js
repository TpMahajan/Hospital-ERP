const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : dateTime.format(d);
}

export const shortId = (id) => (id ? `${String(id).slice(0, 6)}…${String(id).slice(-4)}` : '—');

/** `<input type="date">` value (YYYY-MM-DD) → ISO instant at the start/end of that UTC day. */
export function dayBoundary(dateString, edge) {
  if (!dateString) return undefined;
  return new Date(
    `${dateString}T${edge === 'end' ? '23:59:59.999' : '00:00:00.000'}Z`,
  ).toISOString();
}
