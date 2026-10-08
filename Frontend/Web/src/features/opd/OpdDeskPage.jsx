import { useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  DataTable,
  PageHeader,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  AppointmentStatusBadge,
  PatientSelector,
  PlaceFields,
  StatTile,
  usePlaces,
} from '../../design-system/clinical/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { dateInZone } from '../../lib/time.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { useUrlFilters } from '../clinical/useUrlFilters.js';
import { whenText } from '../appointments/common.jsx';
import { CheckInDialog } from './CheckInDialog.jsx';

/**
 * /opd — the front desk. The receptionist's loop is: find the patient → book / check in / register a walk-in → watch the
 * queue. This page puts those three things side by side: a patient finder, today's arrivals to check in, and the day's numbers.
 */
export function OpdDeskPage() {
  const toast = useToast();
  const { can } = useAuth();
  const filters = useUrlFilters({ facilityId: '', departmentId: '', q: '' });
  const f = filters.values;
  const { facilities } = usePlaces('opd.checkin');
  const facilityId = f.facilityId || (facilities.length === 1 ? facilities[0].id : '');
  const [patient, setPatient] = useState(null);
  const [checkIn, setCheckIn] = useState(null);
  const [search, setSearch] = useState(f.q);
  const today = dateInZone(new Date());

  const summary = useApiGet(
    '/api/v1/opd/summary',
    { facilityId, departmentId: f.departmentId || undefined },
    { enabled: Boolean(facilityId) && can('queue.read') },
  );
  const list = useApiGet(
    '/api/v1/appointments',
    {
      facilityId,
      departmentId: f.departmentId || undefined,
      from: today,
      to: today,
      status: 'scheduled,confirmed',
      sort: 'startAt',
      limit: 50,
      q: f.q || undefined,
    },
    { enabled: Boolean(facilityId) },
  );
  const refresh = () => {
    summary.reload();
    list.reload();
  };
  useRealtimeEvent('appointment.status.changed', refresh);
  useRealtimeEvent('queue.entry.changed', summary.reload);
  const s = summary.data;
  const apptTotal = s
    ? Object.entries(s.appointments)
        .filter(([k]) => !['cancelled', 'rescheduled'].includes(k))
        .reduce((n, [, v]) => n + v, 0)
    : null;

  const columns = [
    {
      key: 'time',
      header: 'Time',
      width: '7rem',
      render: (a) => <strong>{whenText(a).split(' · ')[1]}</strong>,
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => (
        <div className="wrap-anywhere">
          <Link to={`/appointments/${a.id}`}>
            <strong>{a.patient.displayName}</strong>
          </Link>
          <div className="field__hint">
            <span className="mono">{a.patient.mrn}</span>
            {a.patient.age?.display ? ` · ${a.patient.age.display}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Doctor',
      render: (a) => `${a.provider.displayName} · ${a.department.name}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <AppointmentStatusBadge status={a.status} />,
    },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (a) =>
        a.actions.includes('check_in') && (
          <Button size="sm" onClick={() => setCheckIn(a)}>
            Check in
          </Button>
        ),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="OPD front desk"
        description="Find a patient, check in today’s appointments, register walk-ins and keep an eye on the queue."
        actions={
          <>
            <Can permission="queue.read">
              <Link className="btn btn--secondary" to="/opd/queue">
                Open the queue
              </Link>
            </Can>
            <Can permission="opd.register">
              <Link className="btn btn--primary" to="/opd/walk-in">
                Register walk-in
              </Link>
            </Can>
          </>
        }
      />
      <div className="toolbar">
        <PlaceFields
          permission="opd.checkin"
          required={false}
          allowAllDepartments
          value={{ facilityId, departmentId: f.departmentId }}
          onChange={(p) => filters.set({ facilityId: p.facilityId, departmentId: p.departmentId })}
        />
      </div>
      {s && (
        <div className="stile-row" aria-label="Today at a glance">
          <StatTile label="Appointments today" value={apptTotal} />
          <StatTile label="Waiting" value={s.queue.waiting} tone="info" />
          <StatTile label="In consultation" value={s.queue.in_consultation} tone="success" />
          <StatTile label="Completed" value={s.queue.completed} />
          <StatTile
            label="No-shows"
            value={s.appointments.no_show}
            tone={s.appointments.no_show ? 'danger' : 'neutral'}
          />
        </div>
      )}
      <div className="detail-grid">
        <section className="panel stack" aria-labelledby="finder-h">
          <h2 id="finder-h">Find a patient</h2>
          <PatientSelector
            value={patient}
            onChange={setPatient}
            label="Name, MRN or mobile number"
          />
          {patient && (
            <div className="row">
              <Can permission="appointment.create">
                <Link className="btn btn--primary" to={`/appointments/new?patientId=${patient.id}`}>
                  Book appointment
                </Link>
              </Can>
              <Can permission="opd.register">
                <Link className="btn btn--secondary" to={`/opd/walk-in?patientId=${patient.id}`}>
                  Register walk-in
                </Link>
              </Can>
              <Can permission="patient.read">
                <Link className="btn btn--ghost" to={`/patients/${patient.id}`}>
                  Open record
                </Link>
              </Can>
            </div>
          )}
        </section>
        <section className="panel stack" aria-labelledby="today-h">
          <h2 id="today-h">Today’s arrivals</h2>
          <form
            className="row"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              filters.set({ q: search.trim() });
            }}
          >
            <TextField
              label="Search today’s appointments"
              type="search"
              value={search}
              placeholder="Name or MRN"
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button type="submit" variant="secondary">
              Search
            </Button>
          </form>
        </section>
      </div>
      {facilityId ? (
        <DataTable
          caption="Appointments waiting to be checked in today"
          columns={columns}
          rows={list.data ?? []}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          emptyTitle="Nobody is waiting to check in"
          emptyDescription="Today’s scheduled and confirmed appointments appear here. Walk-ins are registered with the button above."
        />
      ) : (
        <p className="banner" role="status">
          Choose a facility to see today’s arrivals.
        </p>
      )}
      <CheckInDialog
        appointment={checkIn}
        onClose={() => setCheckIn(null)}
        onDone={(result) => {
          setCheckIn(null);
          toast.show({ tone: 'success', title: `Checked in — token ${result.queue.tokenLabel}` });
          refresh();
        }}
      />
    </div>
  );
}
