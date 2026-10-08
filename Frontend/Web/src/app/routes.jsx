import { Navigate } from 'react-router';
import { AppShell } from '../layout/AppShell.jsx';
import { RequireAuth, RequirePermission } from '../features/auth/guards.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { ChangePasswordPage } from '../features/auth/ChangePasswordPage.jsx';
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx';
import { SecurityPage } from '../features/account/SecurityPage.jsx';
import { chunks } from './preload.js';
import { PlannedModulePage } from '../features/planned/PlannedModulePage.jsx';
import { NotFoundPage } from '../features/errors/ErrorPages.jsx';

/**
 * Lazy route: the page's code loads on first visit (route-level code splitting). The permission wrapper is UX; the API
 * enforces the same permission independently.
 */
const lazyPage = (loader, name, anyOf) => ({
  lazy: async () => {
    const Page = (await loader())[name];
    return {
      element: anyOf ? (
        <RequirePermission anyOf={anyOf}>
          <Page />
        </RequirePermission>
      ) : (
        <Page />
      ),
    };
  },
});

const { admin, patients, appointments, scheduling, opd, encounters } = chunks;

/** Route table (data router). Authorization wrappers here are UX; the API enforces for real. */
export const routes = [
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'account/security', element: <SecurityPage /> },
          { path: 'account/password', element: <ChangePasswordPage /> },
          {
            path: 'admin',
            ...lazyPage(admin, 'AdminOverviewPage', [
              'organization.read',
              'facility.read',
              'department.read',
              'user.read',
              'role.read',
              'audit.read',
              'session.read',
            ]),
          },
          {
            path: 'admin/organization',
            ...lazyPage(admin, 'OrganizationPage', ['organization.read']),
          },
          { path: 'admin/facilities', ...lazyPage(admin, 'FacilitiesPage', ['facility.read']) },
          {
            path: 'admin/departments',
            ...lazyPage(admin, 'DepartmentsPage', ['department.read']),
          },
          { path: 'admin/users', ...lazyPage(admin, 'UsersPage', ['user.read']) },
          { path: 'admin/users/:id', ...lazyPage(admin, 'UserDetailPage', ['user.read']) },
          { path: 'admin/roles', ...lazyPage(admin, 'RolesPage', ['role.read']) },
          { path: 'admin/roles/:id', ...lazyPage(admin, 'RoleDetailPage', ['role.read']) },
          { path: 'admin/sessions', ...lazyPage(admin, 'SessionsPage', ['session.read']) },
          { path: 'admin/settings', ...lazyPage(admin, 'SettingsPage', ['settings.read']) },
          {
            path: 'admin/permissions',
            ...lazyPage(admin, 'PermissionsPage', ['permission.read']),
          },
          { path: 'admin/audit', ...lazyPage(admin, 'AuditLogPage', ['audit.read']) },
          { path: 'patients', ...lazyPage(patients, 'PatientsPage', ['patient.read']) },
          {
            path: 'patients/new',
            ...lazyPage(patients, 'RegisterPatientPage', ['patient.create']),
          },
          {
            path: 'patients/:id',
            ...lazyPage(patients, 'PatientWorkspace', ['patient.read']),
            children: [
              { index: true, ...lazyPage(patients, 'OverviewTab') },
              { path: 'personal', ...lazyPage(patients, 'PersonalTab') },
              { path: 'contacts', ...lazyPage(patients, 'ContactsTab') },
              { path: 'documents', ...lazyPage(patients, 'DocumentsTab', ['file.read']) },
              { path: 'medical', ...lazyPage(patients, 'MedicalTab') },
              { path: 'timeline', ...lazyPage(patients, 'TimelineTab') },
              { path: 'audit', ...lazyPage(patients, 'AuditTab', ['audit.read']) },
              { path: 'edit', ...lazyPage(patients, 'EditPatientPage') },
              { path: 'merge', ...lazyPage(patients, 'MergePage') },
            ],
          },
          // ---- Phase 3: scheduling, appointments, OPD, visits and the clinical record foundation
          {
            path: 'workspace',
            ...lazyPage(encounters, 'DoctorWorkspacePage', ['encounter.complete']),
          },
          {
            path: 'appointments',
            ...lazyPage(appointments, 'AppointmentsPage', ['appointment.read']),
          },
          {
            path: 'appointments/calendar',
            ...lazyPage(appointments, 'CalendarPage', ['appointment.read']),
          },
          {
            path: 'appointments/new',
            ...lazyPage(appointments, 'BookAppointmentPage', ['appointment.create']),
          },
          {
            path: 'appointments/:id',
            ...lazyPage(appointments, 'AppointmentDetailPage', ['appointment.read']),
          },
          { path: 'schedules', ...lazyPage(scheduling, 'SchedulesPage', ['schedule.read']) },
          {
            path: 'opd',
            ...lazyPage(opd, 'OpdDeskPage', ['opd.checkin', 'opd.register', 'queue.read']),
          },
          { path: 'opd/walk-in', ...lazyPage(opd, 'WalkInPage', ['opd.register']) },
          { path: 'opd/queue', ...lazyPage(opd, 'QueuePage', ['queue.read']) },
          { path: 'encounters', ...lazyPage(encounters, 'EncountersPage', ['encounter.read']) },
          {
            path: 'encounters/:id',
            ...lazyPage(encounters, 'EncounterWorkspace', ['encounter.read']),
          },
          {
            path: 'clinical/patients/:patientId',
            ...lazyPage(encounters, 'ClinicalPatientPage', ['encounter.read']),
          },
          {
            path: 'prescriptions/:id/print',
            ...lazyPage(encounters, 'PrescriptionPrintPage', ['prescription.read']),
          },
          { path: 'modules/:moduleKey', element: <PlannedModulePage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];
