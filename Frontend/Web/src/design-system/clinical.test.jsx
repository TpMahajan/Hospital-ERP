import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  AppointmentStatusBadge,
  Avatar,
  ClinicalStatusBadge,
  DateStrip,
  Drawer,
  EncounterStatusBadge,
  PatientIdentityHeader,
  PriorityBadge,
  QueuePatientCard,
  QueueStatusBadge,
  QueueToken,
  SearchSelect,
  Segmented,
  SlotPicker,
  StatTile,
  Stepper,
  TabList,
  TimeGrid,
  VitalCard,
} from './clinical/index.js';
import { layoutLanes } from './clinical/TimeGrid.jsx';
import { validateVitals } from '../features/encounters/VitalsPanel.jsx';
import { validateItems } from '../features/encounters/PrescriptionTab.jsx';
import { summarizeWeek } from '../features/scheduling/SchedulesPage.jsx';
import {
  addDays,
  startOfWeek,
  formatClock,
  waitText,
  zonedToUtcIso,
  weekdayShort,
} from '../lib/time.js';

describe('status badges: text always accompanies colour', () => {
  it('appointment, queue and encounter statuses read the same everywhere', () => {
    const { container } = render(
      <>
        <AppointmentStatusBadge status="checked_in" />
        <AppointmentStatusBadge status="no_show" />
        <QueueStatusBadge status="in_consultation" />
        <EncounterStatusBadge status="completed" />
        <ClinicalStatusBadge status="entered_in_error" />
        <AppointmentStatusBadge status="something_new" />
      </>,
    );
    expect(screen.getByText('Checked in')).toHaveClass('badge--warning');
    expect(screen.getByText('No-show')).toHaveClass('badge--danger');
    expect(screen.getByText('In consultation')).toHaveClass('badge--success');
    expect(screen.getByText('Completed')).toHaveClass('badge--neutral');
    expect(screen.getByText('Entered in error')).toHaveClass('badge--danger');
    expect(screen.getByText('something new')).toBeInTheDocument(); // unknown codes degrade to readable text
    expect(container.querySelectorAll('.badge')).toHaveLength(6);
  });

  it('routine priority is silent unless asked for; others are shown with a label', () => {
    const { rerender } = render(<PriorityBadge priority="routine" />);
    expect(screen.queryByText('Routine')).not.toBeInTheDocument();
    rerender(<PriorityBadge priority="routine" showRoutine />);
    expect(screen.getByText('Routine')).toBeInTheDocument();
    rerender(<PriorityBadge priority="emergency" />);
    expect(screen.getByText('Emergency')).toHaveClass('badge--danger');
  });
});

describe('PatientIdentityHeader', () => {
  const patient = {
    id: 'p1',
    displayName: 'Aarav Kulkarni',
    mrn: 'DEMO-000001',
    gender: 'male',
    age: { display: '42 y' },
    mobile: null,
    mobileMasked: '********0001',
    status: 'active',
    alerts: [{ text: 'Penicillin allergy', severity: 'critical' }],
  };

  it('shows identity, masked mobile and alerts; an active patient needs no status badge', () => {
    render(<PatientIdentityHeader patient={patient} />);
    expect(screen.getByRole('heading', { name: 'Aarav Kulkarni' })).toBeInTheDocument();
    expect(screen.getByText('DEMO-000001')).toBeInTheDocument();
    expect(screen.getByText('Male · 42 y')).toBeInTheDocument();
    expect(screen.getByText('********0001')).toBeInTheDocument();
    expect(screen.getByText('Penicillin allergy')).toHaveClass('badge--danger');
    expect(screen.queryByText('active')).not.toBeInTheDocument();
  });

  it('renders only what the server sent: a full mobile replaces the mask, absent alerts show nothing', () => {
    render(<PatientIdentityHeader patient={{ ...patient, mobile: '+919000000001', alerts: [] }} />);
    expect(screen.getByText('+919000000001')).toBeInTheDocument();
    expect(screen.queryByLabelText('Patient alerts')).not.toBeInTheDocument();
  });

  it('flags non-active patients and survives very long names and missing data', () => {
    const longName =
      'Maria-Elena Fernanda de los Angeles Montserrat Castellanos-Villanueva y Rodriguez-Pereira';
    render(
      <PatientIdentityHeader
        patient={{ ...patient, displayName: longName, status: 'deceased', age: null, gender: null }}
        actions={<button>Open</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: longName })).toHaveClass('identity__name'); // wraps via overflow-wrap, never clipped
    expect(screen.getByText('deceased')).toHaveClass('badge--danger');
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
  });

  it('renders nothing without a patient', () => {
    const { container } = render(<PatientIdentityHeader patient={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('Avatar shows initials and is decorative', () => {
    render(<Avatar name="Neha Chavan" />);
    expect(screen.getByText('NC')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('queue building blocks', () => {
  const entry = {
    id: 'q1',
    tokenLabel: 'CARD-012',
    status: 'waiting',
    priority: 'urgent',
    patient: { displayName: 'Diya Deshmukh', mrn: 'DEMO-000002', age: { display: '33 y' } },
    appointment: { startTime: '09:15' },
    reason: 'Blood pressure review',
    provider: { displayName: 'Vikram Singh' },
    waitMinutes: 42,
    position: 2,
    delayed: true,
  };

  it('QueueToken exposes its label', () => {
    render(<QueueToken label="CARD-012" size="lg" />);
    expect(screen.getByLabelText('Token CARD-012')).toHaveTextContent('CARD-012');
  });

  it('a queue card shows identity, reason, priority, delay and wait; the card is one button and actions are siblings', async () => {
    const onSelect = vi.fn();
    const onCall = vi.fn();
    render(
      <QueuePatientCard entry={entry} onSelect={onSelect}>
        <button onClick={onCall}>Call</button>
      </QueuePatientCard>,
    );
    expect(screen.getByText('Diya Deshmukh')).toBeInTheDocument();
    expect(screen.getByText('Urgent')).toHaveClass('badge--warning');
    expect(screen.getByText('Delayed')).toHaveClass('badge--danger');
    expect(screen.getByText('42 min')).toBeInTheDocument();
    expect(screen.getByText('#2 in line')).toBeInTheDocument();
    expect(screen.getByText(/appt 09:15/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Diya Deshmukh/ }));
    expect(onSelect).toHaveBeenCalledWith(entry);
    await userEvent.click(screen.getByRole('button', { name: 'Call' }));
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('walk-ins and the shared pool are labelled honestly', () => {
    render(
      <QueuePatientCard
        entry={{ ...entry, appointment: null, provider: null, delayed: false, priority: 'routine' }}
      />,
    );
    expect(screen.getByText(/walk-in/)).toBeInTheDocument();
    expect(screen.getByText('Any doctor')).toBeInTheDocument();
    expect(screen.queryByText('Urgent')).not.toBeInTheDocument();
  });
});

describe('VitalCard, StatTile, Segmented', () => {
  it('a missing measurement is a dash, never a made-up number; voided values are marked', () => {
    const { container } = render(
      <>
        <VitalCard label="Heart rate" value={72} unit="bpm" />
        <VitalCard label="Resp. rate" value={null} unit="/min" />
        <VitalCard label="Temperature" value={37.1} unit="°C" voided />
      </>,
    );
    expect(screen.getByText('72')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(1);
    expect(container.querySelector('.vital--void')).not.toBeNull();
  });

  it('StatTile can be a toggle; Segmented exposes pressed state', async () => {
    const onClick = vi.fn();
    const onChange = vi.fn();
    render(
      <>
        <StatTile label="Waiting" value={4} onClick={onClick} active />
        <Segmented
          label="View"
          value="day"
          onChange={onChange}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
          ]}
        />
      </>,
    );
    expect(screen.getByRole('button', { name: /Waiting/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(onChange).toHaveBeenCalledWith('week');
  });
});

describe('Stepper and TabList', () => {
  it('the stepper marks the current step and only completed steps are clickable', async () => {
    const onStepClick = vi.fn();
    render(
      <Stepper
        steps={[{ label: 'Patient' }, { label: 'Provider' }, { label: 'Time' }]}
        current={1}
        onStepClick={onStepClick}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
    await userEvent.click(screen.getByRole('button', { name: /Patient/ }));
    expect(onStepClick).toHaveBeenCalledWith(0);
    expect(screen.queryByRole('button', { name: /Time/ })).not.toBeInTheDocument();
  });

  it('tabs follow the WAI-ARIA pattern: arrows move, Home/End jump, only the selected tab is tabbable', async () => {
    function Harness() {
      const [v, setV] = useState('a');
      return (
        <TabList
          label="Sections"
          tabs={[
            { key: 'a', label: 'A' },
            { key: 'b', label: 'B', badge: 3 },
            { key: 'c', label: 'C' },
          ]}
          value={v}
          onChange={setV}
        >
          {(k) => <p>panel {k}</p>}
        </TabList>
      );
    }
    render(<Harness />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');
    tabs[0].focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /B/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('panel b')).toBeInTheDocument();
    await userEvent.keyboard('{End}');
    expect(screen.getByText('panel c')).toBeInTheDocument();
    await userEvent.keyboard('{ArrowRight}'); // wraps
    expect(screen.getByText('panel a')).toBeInTheDocument();
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[0].id);
  });
});

describe('SlotPicker and DateStrip: invalid choices cannot be made', () => {
  const slots = [
    { startAt: '2030-01-07T09:00:00Z', startTime: '09:00', status: 'available' },
    { startAt: '2030-01-07T09:15:00Z', startTime: '09:15', status: 'booked' },
    { startAt: '2030-01-07T09:30:00Z', startTime: '09:30', status: 'blocked' },
    { startAt: '2030-01-07T09:45:00Z', startTime: '09:45', status: 'past' },
  ];

  it('only available slots can be chosen; the rest stay visible and say why', async () => {
    const onChange = vi.fn();
    render(<SlotPicker slots={slots} value="" onChange={onChange} />);
    expect(screen.getByRole('button', { name: '9:00 AM' })).toBeEnabled();
    const booked = screen.getByRole('button', { name: /9:15 AM/ });
    expect(booked).toBeDisabled();
    expect(booked).toHaveTextContent('Already booked');
    expect(screen.getByRole('button', { name: /9:30 AM/ })).toHaveTextContent(
      'Provider unavailable',
    );
    await userEvent.click(booked);
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '9:00 AM' }));
    expect(onChange).toHaveBeenCalledWith(slots[0]);
  });

  it('the selected slot is pressed; unavailable ones can be hidden', () => {
    const { rerender } = render(
      <SlotPicker slots={slots} value={slots[0].startAt} onChange={() => {}} />,
    );
    expect(screen.getByRole('button', { name: '9:00 AM' })).toHaveAttribute('aria-pressed', 'true');
    rerender(<SlotPicker slots={slots} value="" onChange={() => {}} showUnavailable={false} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('days with no slots are disabled and the label says how many are free', async () => {
    const onChange = vi.fn();
    render(
      <DateStrip
        from="2030-01-07"
        days={4}
        availability={{ '2030-01-07': 6, '2030-01-08': 0 }}
        value=""
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('button', { name: /Tue 8 Jan, no slots/ })).toBeDisabled();
    const mon = screen.getByRole('button', { name: /Mon 7 Jan, 6 slots/ });
    await userEvent.click(mon);
    expect(onChange).toHaveBeenCalledWith('2030-01-07');
  });
});

describe('SearchSelect', () => {
  it('searches on the server after a pause, needs a minimum length, supports the keyboard and reports failures', async () => {
    const load = vi.fn(async (q) =>
      q === 'boom'
        ? Promise.reject(new Error('Server down'))
        : [
            { id: '1', name: `${q} One` },
            { id: '2', name: `${q} Two` },
          ],
    );
    const onSelect = vi.fn();
    render(
      <SearchSelect
        label="Find"
        loadOptions={load}
        minChars={2}
        onSelect={onSelect}
        renderOption={(o) => o.name}
      />,
    );
    const input = screen.getByRole('combobox', { name: 'Find' });
    await userEvent.type(input, 'a');
    expect(screen.getByText('Type at least 2 characters.')).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
    await userEvent.type(input, 'b');
    const list = await screen.findByRole('listbox', { name: 'Find' });
    expect(await within(list).findAllByRole('option')).toHaveLength(2);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('ab');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith({ id: '2', name: 'ab Two' });
    expect(input).toHaveValue('');
    await userEvent.type(input, 'boom');
    expect(await screen.findByText(/Search failed — Server down/)).toBeInTheDocument();
  });

  it('says plainly when nothing matches', async () => {
    render(
      <SearchSelect
        label="Find"
        loadOptions={async () => []}
        onSelect={() => {}}
        renderOption={() => null}
        emptyText="No match"
      />,
    );
    await userEvent.type(screen.getByRole('combobox'), 'zz');
    expect(await screen.findByText('No match')).toBeInTheDocument();
  });
});

describe('Drawer', () => {
  it('opens a modal dialog with a title and closes from its close button', async () => {
    const onClose = vi.fn();
    render(
      <Drawer open onClose={onClose} title="Edit schedule" footer={<button>Save</button>}>
        <p>content</p>
      </Drawer>,
    );
    expect(screen.getByRole('heading', { name: 'Edit schedule' })).toBeInTheDocument();
    expect(screen.getByText('content')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('TimeGrid', () => {
  it('overlapping bookings go side by side instead of hiding each other', () => {
    const { placed, lanes } = layoutLanes([
      { id: 'a', start: 540, end: 600 },
      { id: 'b', start: 555, end: 585 },
      { id: 'c', start: 600, end: 630 },
    ]);
    expect(lanes).toBe(2);
    expect(placed.find((p) => p.id === 'a').lane).toBe(0);
    expect(placed.find((p) => p.id === 'b').lane).toBe(1);
    expect(placed.find((p) => p.id === 'c').lane).toBe(0);
  });

  it('shows the hours that matter and every booking is a real link with an accessible name', () => {
    render(
      <MemoryRouter>
        <TimeGrid
          label="Day"
          columns={[{ key: 'dr', label: 'Dr Singh', sublabel: 'Physician' }]}
          items={[
            {
              id: 'a1',
              columnKey: 'dr',
              startTime: '21:00',
              minutes: 15,
              title: 'Aarav Kulkarni',
              subtitle: 'DEMO-000001',
              tone: 'info',
              statusLabel: 'Scheduled',
              to: '/appointments/a1',
            },
          ]}
        />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: /9:00 PM, Aarav Kulkarni, Scheduled/ });
    expect(link).toHaveAttribute('href', '/appointments/a1');
    expect(screen.getByText('8:00 PM')).toBeInTheDocument(); // one hour of context before the first booking
    expect(screen.queryByText('8:00 AM')).not.toBeInTheDocument(); // the default morning window is not forced on an evening clinic
  });
});

describe('form validation helpers mirror the API', () => {
  it('vitals: plausibility ranges, whole numbers, blood pressure pairs and "at least one"', () => {
    const empty = {
      temperatureC: '',
      heartRate: '',
      respiratoryRate: '',
      systolic: '',
      diastolic: '',
      spo2: '',
      heightCm: '',
      weightKg: '',
      painScore: '',
      note: '',
    };
    expect(validateVitals(empty)._form).toMatch(/at least one/i);
    expect(validateVitals({ ...empty, heartRate: '720' }).heartRate).toMatch(/between 20 and 300/);
    expect(validateVitals({ ...empty, heartRate: '72.5' }).heartRate).toMatch(/Whole numbers/);
    expect(validateVitals({ ...empty, temperatureC: '37.55' }).temperatureC).toMatch(/decimal/);
    expect(validateVitals({ ...empty, systolic: '120' }).diastolic).toMatch(/needs both/);
    expect(validateVitals({ ...empty, systolic: '80', diastolic: '120' }).systolic).toMatch(
      /higher than diastolic/,
    );
    expect(validateVitals({ ...empty, heartRate: '72', systolic: '120', diastolic: '80' })).toEqual(
      {},
    );
    expect(validateVitals({ ...empty, painScore: 'abc' }).painScore).toMatch(/number/);
  });

  it('prescription items: required fields and bounds; untouched blank rows are ignored', () => {
    const blank = {
      medicationName: '',
      dosage: '',
      frequency: '',
      durationValue: '',
      quantity: '',
      instructions: '',
      route: 'oral',
      durationUnit: 'days',
    };
    expect(validateItems([blank])).toEqual({});
    expect(validateItems([{ ...blank, medicationName: 'Para' }])[0]).toMatchObject({
      dosage: expect.any(String),
      frequency: expect.any(String),
    });
    expect(
      validateItems([
        {
          ...blank,
          medicationName: 'Paracetamol',
          dosage: '1',
          frequency: 'Daily',
          durationValue: '999',
        },
      ])[0].durationValue,
    ).toBeTruthy();
    expect(
      validateItems([
        {
          ...blank,
          medicationName: 'Paracetamol',
          dosage: '1',
          frequency: 'Daily',
          quantity: '2.5',
        },
      ])[0].quantity,
    ).toBeTruthy();
  });

  it('schedule summary groups days with the same sessions and compresses runs', () => {
    const weekly = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => ({
      day,
      ranges: [{ start: '09:00', end: '17:00' }],
    }));
    weekly.push({ day: 'sun', ranges: [{ start: '21:00', end: '23:30' }] });
    expect(summarizeWeek(weekly)).toEqual(['Mon–Sat: 9:00 AM–5:00 PM', 'Sun: 9:00 PM–11:30 PM']);
    expect(
      summarizeWeek([
        { day: 'mon', ranges: [{ start: '09:00', end: '10:00' }] },
        { day: 'wed', ranges: [{ start: '09:00', end: '10:00' }] },
      ]),
    ).toEqual(['Mon, Wed: 9:00 AM–10:00 AM']);
  });
});

describe('calendar and clock helpers (the clinic’s own calendar)', () => {
  it('week and day arithmetic, 12-hour clock and waiting text', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(startOfWeek('2030-03-10')).toBe('2030-03-04'); // Sunday belongs to the week that began Monday
    expect(startOfWeek('2030-03-04')).toBe('2030-03-04');
    expect(weekdayShort('2030-03-04')).toBe('Mon');
    expect(formatClock('00:05')).toBe('12:05 AM');
    expect(formatClock('13:30')).toBe('1:30 PM');
    expect(formatClock('nope')).toBe('—');
    expect(waitText(0)).toBe('just now');
    expect(waitText(45)).toBe('45 min');
    expect(waitText(65)).toBe('1 h 5 min');
    expect(waitText(null)).toBe('—');
  });

  it('a clinic’s wall-clock time maps to the right instant, including across a daylight-saving change', () => {
    expect(zonedToUtcIso('2030-03-04', '09:30', 'Asia/Kolkata')).toBe('2030-03-04T04:00:00.000Z');
    expect(zonedToUtcIso('2030-03-09', '09:00', 'America/New_York')).toBe(
      '2030-03-09T14:00:00.000Z',
    );
    expect(zonedToUtcIso('2030-03-11', '09:00', 'America/New_York')).toBe(
      '2030-03-11T13:00:00.000Z',
    );
    expect(zonedToUtcIso('2030-03-10', '02:30', 'America/New_York')).toBe(
      '2030-03-10T07:30:00.000Z',
    ); // skipped hour → just after
    expect(zonedToUtcIso('2030-11-03', '01:30', 'America/New_York')).toBe(
      '2030-11-03T05:30:00.000Z',
    ); // repeated hour → first
  });
});

describe('async helper sanity', () => {
  it('waitFor is available for the page tests', async () => {
    await waitFor(() => expect(true).toBe(true));
  });
});
