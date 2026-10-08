/**
 * Navigation contract (Pages and Modules §1): navigation is generated from the user's permissions;
 * nobody sees a giant menu of modules they cannot use.
 *
 * Items marked `planned` map to a later phase of docs/../PRODUCT_BACKLOG.md. They render a
 * placeholder page and are hidden outside development unless VITE_SHOW_PLANNED_NAV=true, so
 * production users never see features that do not exist.
 */
export const NAV_SECTIONS = [
  {
    key: 'overview',
    label: 'Overview',
    items: [{ key: 'dashboard', label: 'Dashboard', path: '/', icon: 'home', end: true }],
  },
  {
    key: 'administration',
    label: 'Administration',
    items: [
      {
        key: 'admin-overview',
        label: 'Admin overview',
        path: '/admin',
        icon: 'chart',
        end: true,
        // Mirrors GET /admin/summary: any of these opens it; each section inside is filtered by its own permission.
        permissions: [
          'organization.read',
          'facility.read',
          'department.read',
          'user.read',
          'role.read',
          'audit.read',
          'session.read',
        ],
      },
      {
        key: 'organization',
        label: 'Organization',
        path: '/admin/organization',
        icon: 'building',
        permissions: ['organization.read'],
      },
      {
        key: 'facilities',
        label: 'Facilities',
        path: '/admin/facilities',
        icon: 'sitemap',
        permissions: ['facility.read'],
      },
      {
        key: 'departments',
        label: 'Departments',
        path: '/admin/departments',
        icon: 'box',
        permissions: ['department.read'],
      },
      {
        key: 'users',
        label: 'Users',
        path: '/admin/users',
        icon: 'users',
        permissions: ['user.read'],
      },
      {
        key: 'roles',
        label: 'Roles',
        path: '/admin/roles',
        icon: 'shield',
        permissions: ['role.read'],
      },
      {
        key: 'permissions',
        label: 'Permissions',
        path: '/admin/permissions',
        icon: 'key',
        permissions: ['permission.read'],
      },
      {
        key: 'sessions',
        label: 'Sessions',
        path: '/admin/sessions',
        icon: 'monitor',
        permissions: ['session.read'],
      },
      {
        key: 'settings',
        label: 'Settings',
        path: '/admin/settings',
        icon: 'gear',
        permissions: ['settings.read'],
      },
      {
        key: 'audit',
        label: 'Audit log',
        path: '/admin/audit',
        icon: 'list',
        permissions: ['audit.read'],
      },
    ],
  },
  {
    key: 'clinical',
    label: 'Clinical',
    items: [
      {
        key: 'patients',
        label: 'Patients',
        path: '/patients',
        icon: 'users',
        permissions: ['patient.read'],
      },
      {
        key: 'workspace',
        label: 'My workspace',
        path: '/workspace',
        icon: 'stethoscope',
        permissions: ['encounter.complete'],
      },
      {
        key: 'opd',
        label: 'OPD front desk',
        path: '/opd',
        icon: 'queue',
        end: true,
        permissions: ['opd.checkin', 'opd.register'],
      },
      {
        key: 'queue',
        label: 'Queue',
        path: '/opd/queue',
        icon: 'list',
        permissions: ['queue.read'],
      },
      {
        key: 'appointments',
        label: 'Appointments',
        path: '/appointments',
        icon: 'calendar',
        permissions: ['appointment.read'],
      },
      {
        key: 'encounters',
        label: 'Visits',
        path: '/encounters',
        icon: 'file',
        permissions: ['encounter.read'],
      },
      {
        key: 'schedules',
        label: 'Provider schedules',
        path: '/schedules',
        icon: 'clock',
        permissions: ['schedule.read'],
      },
      {
        key: 'emr',
        label: 'Clinical records',
        icon: 'file',
        permissions: ['clinical.read'],
        planned: {
          phase: 4,
          summary:
            'Problem lists, templates, results review and the full clinical record (the Phase 3 foundation is under Visits).',
        },
      },
      {
        key: 'lab',
        label: 'Laboratory',
        icon: 'flask',
        permissions: ['lab.order.read', 'lab.catalog.read'],
        planned: {
          phase: 5,
          summary: 'Orders, samples, results, verification and published reports.',
        },
      },
      {
        key: 'radiology',
        label: 'Radiology',
        icon: 'scan',
        permissions: ['radiology.order.read', 'radiology.report.read'],
        planned: { phase: 6, summary: 'Orders, scheduling, reporting and verification.' },
      },
      {
        key: 'ipd',
        label: 'IPD & Nursing',
        icon: 'bed',
        permissions: ['ipd.admission.read', 'ipd.nursing.read', 'ipd.bed.read'],
        planned: { phase: 8, summary: 'Admissions, beds, transfers, nursing tasks and discharge.' },
      },
      {
        key: 'ot',
        label: 'Operation Theatre',
        icon: 'scalpel',
        permissions: ['ot.schedule.read', 'ot.record.read'],
        planned: { phase: 9, summary: 'Theatre scheduling, resources and intra-op records.' },
      },
    ],
  },
  {
    key: 'operations',
    label: 'Operations',
    items: [
      {
        key: 'pharmacy',
        label: 'Pharmacy',
        icon: 'pill',
        permissions: ['pharmacy.prescription.read', 'pharmacy.medicine.read'],
        planned: { phase: 7, summary: 'Prescription queue, dispensing, batches and stock.' },
      },
      {
        key: 'inventory',
        label: 'Inventory',
        icon: 'box',
        permissions: ['inventory.item.read', 'inventory.stock.read'],
        planned: { phase: 7, summary: 'Items, stock ledger, purchasing and goods receipt.' },
      },
    ],
  },
  {
    key: 'finance',
    label: 'Finance & People',
    items: [
      {
        key: 'billing',
        label: 'Billing',
        icon: 'receipt',
        permissions: ['billing.invoice.read', 'billing.payment.read'],
        planned: { phase: 10, summary: 'Invoices, payments, refunds, insurance and claims.' },
      },
      {
        key: 'hr',
        label: 'HR & Staff',
        icon: 'users',
        permissions: ['hr.staff.read'],
        planned: { phase: 11, summary: 'Staff master, rosters, attendance and leave.' },
      },
      {
        key: 'reports',
        label: 'Reports',
        icon: 'chart',
        permissions: [
          'report.clinical.read',
          'report.operational.read',
          'report.financial.read',
          'report.inventory.read',
        ],
        planned: {
          phase: 13,
          summary: 'Role-aware operational, clinical and financial analytics.',
        },
      },
    ],
  },
];

export const plannedPath = (item) => `/modules/${item.key}`;

/** Pure: sections/items the user may see. Empty sections are dropped. */
export function visibleNav(sections, { canAny, showPlanned }) {
  return sections
    .map((section) => ({
      ...section,
      items: section.items
        .filter((item) => (item.planned ? showPlanned : true))
        .filter((item) => canAny(item.permissions ?? []))
        .map((item) => (item.planned ? { ...item, path: plannedPath(item) } : item)),
    }))
    .filter((section) => section.items.length > 0);
}

export function findPlannedModule(key) {
  for (const section of NAV_SECTIONS) {
    const item = section.items.find((i) => i.planned && i.key === key);
    if (item) return item;
  }
  return null;
}
