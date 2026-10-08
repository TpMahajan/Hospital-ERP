/**
 * Labels and tones for the clinical vocabulary. ONE place, so a status reads and is coloured the same way on the calendar,
 * the queue, the doctor's workspace and the patient's chart. Colour always accompanies text (Badge renders both).
 */
export const APPOINTMENT_STATUS = {
  scheduled: { label: 'Scheduled', tone: 'info' },
  confirmed: { label: 'Confirmed', tone: 'success' },
  checked_in: { label: 'Checked in', tone: 'warning' },
  in_progress: { label: 'In progress', tone: 'warning' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
  no_show: { label: 'No-show', tone: 'danger' },
  rescheduled: { label: 'Rescheduled', tone: 'neutral' },
};

export const QUEUE_STATUS = {
  waiting: { label: 'Waiting', tone: 'info' },
  called: { label: 'Called', tone: 'warning' },
  in_consultation: { label: 'In consultation', tone: 'success' },
  completed: { label: 'Completed', tone: 'neutral' },
  skipped: { label: 'Skipped', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const ENCOUNTER_STATUS = {
  registered: { label: 'Registered', tone: 'neutral' },
  waiting: { label: 'Waiting', tone: 'info' },
  in_consultation: { label: 'In consultation', tone: 'success' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

export const PRIORITY = {
  routine: { label: 'Routine', tone: 'neutral' },
  priority: { label: 'Priority', tone: 'info' },
  urgent: { label: 'Urgent', tone: 'warning' },
  emergency: { label: 'Emergency', tone: 'danger' },
};

export const APPOINTMENT_TYPE = {
  consultation: 'Consultation',
  follow_up: 'Follow-up',
  review: 'Review',
  other: 'Other',
};

export const APPOINTMENT_SOURCE = {
  reception: 'Front desk',
  phone: 'Phone',
  referral: 'Referral',
  online: 'Online',
};

export const ENCOUNTER_SOURCE = {
  appointment: 'Appointment',
  walk_in: 'Walk-in',
  direct: 'Direct (clinician)',
};

export const DIAGNOSIS_TYPE = { provisional: 'Provisional', confirmed: 'Confirmed' };
export const DIAGNOSIS_RANK = { primary: 'Primary', secondary: 'Secondary' };

export const ROUTE_LABEL = {
  oral: 'Oral',
  sublingual: 'Sublingual',
  topical: 'Topical',
  inhalation: 'Inhalation',
  nasal: 'Nasal',
  ophthalmic: 'Eye',
  otic: 'Ear',
  rectal: 'Rectal',
  subcutaneous: 'Subcutaneous',
  intramuscular: 'Intramuscular',
  intravenous: 'Intravenous',
  other: 'Other',
};

export const ORDER_TYPE = {
  lab: 'Laboratory',
  radiology: 'Radiology',
  pharmacy: 'Pharmacy',
  procedure: 'Procedure',
};
export const ORDER_PRIORITY = { routine: 'Routine', urgent: 'Urgent', stat: 'STAT' };
export const NOTE_TYPE = {
  progress: 'Progress note',
  procedure: 'Procedure note',
  addendum: 'Addendum',
  nursing: 'Nursing note',
};
