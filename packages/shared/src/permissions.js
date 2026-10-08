/**
 * Permission catalog — the single registry of permission codes.
 *
 * Naming convention (enforced by test/permissions.test.js):
 *   <domain>.<action>                 e.g. patient.read, audit.read
 *   <domain>.<resource>.<action>      e.g. lab.order.read, lab.result.verify
 * Segments are lowercase [a-z_]. Actions are verbs; never encode scope in the code
 * (scope — organization / facility / department — is carried by the role assignment).
 *
 * `status`:
 *   active  — enforced by an endpoint that exists today.
 *   planned — reserved so roles/templates can reference it; enforced when the owning phase ships.
 *
 * Adding a permission: add it here, run `npm run docs:rbac`, and add a backlog item if the
 * enforcing endpoint is not part of the same change.
 */

export const PERMISSION_CODE_PATTERN = /^[a-z_]+(\.[a-z_]+){1,2}$/;

/**
 * Permissions enforced by an endpoint that exists today (Phase 0: role/permission/audit reads;
 * Phase 1: the identity, organization and master-data administration APIs; Phase 2: patient core,
 * patient documents and the patient's own profile/records; Phase 3: scheduling, appointments, OPD, queue,
 * encounters and the clinical-record foundation — ADR-0025).
 */
const ACTIVE = new Set([
  'organization.read',
  'organization.create',
  'organization.update',
  'organization.deactivate',
  'facility.read',
  'facility.create',
  'facility.update',
  'facility.deactivate',
  'department.read',
  'department.create',
  'department.update',
  'department.deactivate',
  'user.read',
  'user.create',
  'user.update',
  'user.deactivate',
  'user.reset_password',
  'role.read',
  'role.create',
  'role.update',
  'role.delete',
  'role.assign',
  'permission.read',
  'session.read',
  'session.revoke',
  'audit.read',
  'settings.read',
  'settings.update',
  // Phase 2 — patient core
  'patient.read',
  'patient.create',
  'patient.update',
  'patient.archive',
  'patient.merge',
  'file.read',
  'file.upload',
  'file.delete',
  'self.profile.read',
  'self.record.read',
  // Phase 3 — scheduling, OPD, queue, encounters and the clinical record foundation
  'schedule.read',
  'schedule.manage',
  'appointment.read',
  'appointment.create',
  'appointment.update',
  'appointment.cancel',
  'appointment.manage',
  'opd.read',
  'opd.register',
  'opd.checkin',
  'queue.read',
  'queue.manage',
  'encounter.read',
  'encounter.create',
  'encounter.update',
  'encounter.complete',
  'clinical.read',
  'clinical.write',
  'clinical.order.read',
  'clinical.order.create',
  'clinical.order.cancel',
  'vitals.read',
  'vitals.write',
  'diagnosis.read',
  'diagnosis.write',
  'prescription.read',
  'prescription.write',
  'notification.read',
  'self.appointment.read',
  // Phase 4 — diagnostics (laboratory and radiology)
  'diagnostic.catalog.read',
  'diagnostic.catalog.manage',
  'diagnostic.order.read',
  'diagnostic.order.create',
  'diagnostic.order.update',
  'diagnostic.order.cancel',
  'diagnostic.result.read',
  'diagnostic.result.review',
  'lab.read',
  'lab.manage',
  'lab.collect',
  'lab.result.write',
  'lab.result.verify',
  'lab.result.amend',
  'lab.report.read',
  'radiology.read',
  'radiology.manage',
  'radiology.study.write',
  'radiology.report.write',
  'radiology.report.verify',
  'radiology.report.amend',
  'self.diagnostic.read',
]);

/** [domain, resource|null, actions[], phase that ships the enforcing endpoints] */
const DEFINITIONS = [
  // Identity & organization (Phase 1)
  ['organization', null, ['read', 'create', 'update', 'deactivate'], 1],
  ['facility', null, ['read', 'create', 'update', 'deactivate'], 1],
  ['department', null, ['read', 'create', 'update', 'deactivate'], 1],
  ['user', null, ['read', 'create', 'update', 'deactivate', 'reset_password'], 1],
  ['role', null, ['read', 'create', 'update', 'delete', 'assign'], 1],
  ['permission', null, ['read'], 1],
  ['session', null, ['read', 'revoke'], 1],
  ['audit', null, ['read', 'export'], 1],
  ['settings', null, ['read', 'update'], 1],
  // Files (Phase 2 — first consumer is patient documents)
  ['file', null, ['read', 'upload', 'delete'], 2],
  // Patient core (Phase 2)
  ['patient', null, ['read', 'create', 'update', 'archive', 'merge', 'export'], 2],
  // Scheduling, appointments, OPD and queue (Phase 3). Clinical permissions below are deliberately SEPARATE from
  // `patient.*`: demographics and clinical content have different audiences (ADR-0025).
  ['schedule', null, ['read', 'manage'], 3],
  ['appointment', null, ['read', 'create', 'update', 'cancel', 'manage'], 3],
  ['opd', null, ['read', 'register', 'checkin'], 3],
  ['queue', null, ['read', 'manage'], 3],
  // Encounter and clinical record foundation (Phase 3; Phase 4 extends — problem list, templates, results review)
  ['encounter', null, ['read', 'create', 'update', 'complete'], 3],
  ['clinical', null, ['read', 'write'], 3],
  ['clinical', 'order', ['read', 'create', 'cancel'], 3],
  ['vitals', null, ['read', 'write'], 3],
  ['diagnosis', null, ['read', 'write'], 3],
  ['prescription', null, ['read', 'write'], 3],
  // Diagnostics (Phase 4, ADR-0032): the catalog and orders are shared by laboratory and radiology; collecting, resulting,
  // verifying and amending are SEPARATE permissions so entering a result never implies verifying it.
  ['diagnostic', 'catalog', ['read', 'manage'], 4],
  ['diagnostic', 'order', ['read', 'create', 'update', 'cancel'], 4],
  ['diagnostic', 'result', ['read', 'review'], 4],
  ['lab', null, ['read', 'manage', 'collect'], 4],
  ['lab', 'result', ['write', 'verify', 'amend'], 4],
  ['lab', 'report', ['read'], 4],
  ['radiology', null, ['read', 'manage'], 4],
  ['radiology', 'study', ['write'], 4],
  ['radiology', 'report', ['write', 'verify', 'amend'], 4],
  // Pharmacy & inventory (Phase 7)
  ['pharmacy', 'medicine', ['read', 'manage'], 7],
  ['pharmacy', 'prescription', ['read', 'verify'], 7],
  ['pharmacy', 'dispense', ['read', 'create'], 7],
  ['pharmacy', 'stock', ['read'], 7],
  ['inventory', 'item', ['read', 'manage'], 7],
  ['inventory', 'stock', ['read', 'adjust'], 7],
  ['inventory', 'purchase', ['read', 'create', 'approve'], 7],
  // IPD & nursing (Phase 8)
  ['ipd', 'admission', ['read', 'create', 'update', 'discharge'], 8],
  ['ipd', 'bed', ['read', 'manage'], 8],
  ['ipd', 'nursing', ['read', 'create'], 8],
  // Operation theatre (Phase 9)
  ['ot', 'schedule', ['read', 'manage'], 9],
  ['ot', 'record', ['read', 'create'], 9],
  // Billing & insurance (Phase 10)
  ['billing', 'invoice', ['read', 'create', 'update', 'cancel'], 10],
  ['billing', 'payment', ['read', 'create'], 10],
  ['billing', 'refund', ['read', 'create', 'approve'], 10],
  ['billing', 'discount', ['apply'], 10],
  ['billing', 'pricing', ['read', 'manage'], 10],
  ['insurance', 'claim', ['read', 'create', 'update'], 10],
  ['insurance', 'preauth', ['read', 'manage'], 10],
  // HR (Phase 11)
  ['hr', 'staff', ['read', 'manage'], 11],
  ['hr', 'attendance', ['read', 'manage'], 11],
  ['hr', 'leave', ['read', 'approve'], 11],
  // Notifications: the inbox foundation ships in Phase 3; channels, templates and management in Phase 12
  ['notification', null, ['read'], 3],
  ['notification', null, ['manage'], 12],
  // Reports (Phase 13)
  ['report', 'clinical', ['read'], 13],
  ['report', 'operational', ['read'], 13],
  ['report', 'financial', ['read'], 13],
  ['report', 'inventory', ['read'], 13],
  ['report', null, ['export'], 13],
  // Patient self-service — own records only; ownership is enforced in the service layer (Phase 2/15)
  ['self', 'profile', ['read', 'update'], 2],
  ['self', 'appointment', ['read'], 3],
  ['self', 'diagnostic', ['read'], 4],
  ['self', 'appointment', ['create', 'cancel'], 15],
  ['self', 'record', ['read'], 2],
  ['self', 'billing', ['read'], 15],
];

function describe(domain, resource, action) {
  const subject = resource ? `${domain} ${resource}` : domain;
  return `${action.replace(/_/g, ' ')} — ${subject}`;
}

export const PERMISSIONS = Object.freeze(
  DEFINITIONS.flatMap(([domain, resource, actions, phase]) =>
    actions.map((action) => {
      const code = resource ? `${domain}.${resource}.${action}` : `${domain}.${action}`;
      return Object.freeze({
        code,
        domain,
        resource,
        action,
        phase,
        status: ACTIVE.has(code) ? 'active' : 'planned',
        description: describe(domain, resource, action),
      });
    }),
  ),
);

export const PERMISSION_CODES = Object.freeze(PERMISSIONS.map((p) => p.code));

const CODE_SET = new Set(PERMISSION_CODES);

export function isKnownPermission(code) {
  return CODE_SET.has(code);
}

/**
 * Expand patterns into concrete codes. Supported: exact code, `prefix.*`, and `*`.
 * A pattern that matches nothing throws — it is always a typo or a removed permission.
 */
export function expandPermissionPatterns(patterns) {
  const result = new Set();
  for (const pattern of patterns) {
    let matched = [];
    if (pattern === '*') {
      matched = PERMISSION_CODES;
    } else if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1); // keep trailing dot
      matched = PERMISSION_CODES.filter((c) => c.startsWith(prefix));
    } else if (CODE_SET.has(pattern)) {
      matched = [pattern];
    }
    if (matched.length === 0) {
      throw new Error(`Permission pattern "${pattern}" matches no catalog permission`);
    }
    matched.forEach((c) => result.add(c));
  }
  return [...result].sort();
}

/**
 * Administrative domains: permissions that control who may do what. Granting them is DELEGATION of
 * authority, so the escalation rule applies to them (ADR-0017): an administrator may only put these
 * permissions into a role, or assign a role containing them, within scopes where they themselves
 * hold them. Clinical/operational permissions are deliberately NOT restricted this way — a hospital
 * administrator must be able to assign the Doctor role without holding clinical permissions.
 */
export const ADMIN_DOMAINS = Object.freeze([
  'organization',
  'facility',
  'department',
  'user',
  'role',
  'permission',
  'session',
  'audit',
  'settings',
]);

const ADMIN_DOMAIN_SET = new Set(ADMIN_DOMAINS);

/**
 * High-risk patient authority (ADR-0024). Merging patients rewrites identity; archiving withdraws a record
 * from use. They are delegation-restricted like administrative permissions: nobody can put them into a role,
 * or assign a role containing them, unless they hold them at that scope. (Reading/creating/updating a patient
 * stays unrestricted, as for other clinical permissions — D21.)
 */
export const HIGH_RISK_PERMISSIONS = Object.freeze(['patient.merge', 'patient.archive']);

/** True for administrative-domain permissions, high-risk patient permissions and every `*.export`. */
export function isDelegationRestricted(code) {
  const [domain] = code.split('.');
  return (
    ADMIN_DOMAIN_SET.has(domain) || code.endsWith('.export') || HIGH_RISK_PERMISSIONS.includes(code)
  );
}
