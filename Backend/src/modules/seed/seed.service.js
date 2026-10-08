import { PERMISSIONS, ROLE_TEMPLATES, expandPermissionPatterns } from '@hospital-erp/shared';
import { Permission, Role } from '../rbac/rbac.models.js';
import { Organization, Facility, Department } from '../organizations/organization.model.js';
import { User, Credential } from '../users/user.model.js';
import { checkPasswordPolicy } from '../auth/password-policy.js';
import { notIn } from '../../core/db/query.js';
import { tokenize } from '../../core/db/searchable.js';
import { Patient } from '../patients/patient.model.js';
import { DoctorSchedule } from '../scheduling/schedule.model.js';
import { DiagnosticCatalogItem } from '../diagnostics/diagnostics.models.js';
import { PatientTimelineEvent } from '../patients/patient-timeline.model.js';
import { nextSequence } from '../numbering/counter.model.js';
import { formatMrn } from '../patients/patient.rules.js';
import { DEFAULT_MRN_FORMAT } from '@hospital-erp/shared';

/**
 * Idempotent foundation seeding. Safe to run on every deploy.
 *
 *   syncPermissions   catalog (code) → permissions collection; removed codes become `deprecated`
 *   syncSystemRoles   ROLE_TEMPLATES → system roles (organizationId null); permissions are
 *                     overwritten from code, because system roles are code-owned
 *   bootstrapSuperAdmin  first platform operator, created ONLY if missing; never resets a password
 *   seedDemoData      dev/staging convenience: one org/facility/department + a user per
 *                     key persona so the role-aware UI can be exercised. Refused in production.
 */
export async function syncPermissions() {
  const ops = PERMISSIONS.map((p) => ({
    updateOne: {
      filter: { code: p.code },
      update: {
        $set: {
          domain: p.domain,
          resource: p.resource,
          action: p.action,
          description: p.description,
          phase: p.phase,
          status: p.status,
        },
      },
      upsert: true,
    },
  }));
  await Permission.bulkWrite(ops);
  const deprecated = await Permission.updateMany(
    { code: notIn(PERMISSIONS.map((p) => p.code)), status: notIn(['deprecated']) },
    { $set: { status: 'deprecated' } },
  );
  return { total: PERMISSIONS.length, deprecated: deprecated.modifiedCount };
}

export async function syncSystemRoles() {
  const ops = ROLE_TEMPLATES.map((t) => ({
    updateOne: {
      filter: { organizationId: null, key: t.key },
      update: {
        $set: {
          name: t.name,
          description: t.description,
          permissions: expandPermissionPatterns(t.patterns),
          isSystem: true,
          defaultScope: t.defaultScope,
          searchTokens: tokenize(t.name, t.key), // bulkWrite bypasses the model's validate hook
          status: 'active',
        },
      },
      upsert: true,
    },
  }));
  await Role.bulkWrite(ops);
  return { total: ROLE_TEMPLATES.length };
}

async function systemRole(key) {
  const role = await Role.findOne({ organizationId: null, key });
  if (!role) throw new Error(`System role "${key}" missing; run syncSystemRoles first`);
  return role;
}

async function createUser({
  hasher,
  email,
  password,
  name,
  organizationId,
  assignments,
  mustChangePassword,
  staffProfile,
}) {
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) return { user: existing, created: false };
  const user = await User.create({
    email,
    name,
    organizationId,
    userType: 'staff',
    status: 'active',
    roleAssignments: assignments,
    staffProfile,
  });
  await Credential.create({
    userId: user._id,
    passwordHash: await hasher.hash(password),
    mustChangePassword,
  });
  return { user, created: true };
}

export async function bootstrapSuperAdmin({ hasher, email, password, minPasswordLength = 12 }) {
  const problems = checkPasswordPolicy(password, { email, minLength: minPasswordLength });
  if (problems.length) throw new Error(`SEED_SUPERADMIN_PASSWORD rejected: ${problems.join('; ')}`);
  const role = await systemRole('super_admin');
  return createUser({
    hasher,
    email,
    password,
    name: { first: 'Platform', last: 'Admin' },
    organizationId: null,
    assignments: [{ roleId: role._id, scope: { organizationId: null } }],
    // The bootstrap password is known to whoever ran the seed → force a change at first login.
    mustChangePassword: true,
  });
}

/** Find by natural key or create via save() so model hooks (search tokens, scope index) always run. */
async function ensure(Model, key, data) {
  const existing = await Model.findOne(key);
  if (existing) return { doc: existing, created: false };
  const doc = new Model({ ...key, ...data });
  await doc.save();
  return { doc, created: true };
}

const DEMO_FACILITIES = [
  {
    code: 'MAIN',
    name: 'Main Campus',
    type: 'hospital',
    address: { city: 'Nashik', state: 'Maharashtra', country: 'India' },
  },
  {
    code: 'NORTH',
    name: 'North Branch',
    type: 'clinic',
    address: { city: 'Nashik', state: 'Maharashtra', country: 'India' },
  },
];
const DEMO_DEPARTMENTS = {
  MAIN: [
    ['GENMED', 'General Medicine', 'clinical'],
    ['CARD', 'Cardiology', 'clinical'],
    ['ORTHO', 'Orthopedics', 'clinical'],
    ['EMERG', 'Emergency', 'clinical'],
    ['LAB', 'Laboratory', 'support'],
    ['RAD', 'Radiology', 'support'],
    ['PHARM', 'Pharmacy', 'support'],
    ['OT', 'Operation Theatre', 'clinical'],
    ['BILL', 'Billing', 'administrative'],
    ['ADMIN', 'Administration', 'administrative'],
  ],
  NORTH: [
    ['GENMED', 'General Medicine', 'clinical'],
    ['LAB', 'Laboratory', 'support'],
    ['PHARM', 'Pharmacy', 'support'],
  ],
};

/**
 * Synthetic demo organization for development/staging. No clinical or patient data — only structure and staff
 * identities clearly marked as demo (`@demo.example`). Idempotent; refused in production.
 */
export async function seedDemoData({ hasher, password, appEnv }) {
  if (appEnv === 'production') throw new Error('Demo data must never be seeded in production');

  const { doc: org } = await ensure(
    Organization,
    { code: 'DEMO' },
    {
      name: 'Demo Hospital Group',
      legalName: 'Demo Hospital Group (synthetic)',
      timezone: 'Asia/Kolkata',
      locale: 'en-IN',
      currency: 'INR',
      branding: {
        displayName: 'Demo Hospital',
        primaryColor: '#0f766e',
        tagline: 'Synthetic demonstration data',
      },
      contact: { email: 'info@demo.example', phone: '+91 253 000 0000' },
      address: { line1: '1 Demo Road', city: 'Nashik', state: 'Maharashtra', country: 'India' },
    },
  );

  const facilities = {};
  const departments = {};
  for (const f of DEMO_FACILITIES) {
    const { code, ...rest } = f;
    const { doc } = await ensure(Facility, { organizationId: org._id, code }, rest);
    facilities[code] = doc;
    for (const [dcode, name, type] of DEMO_DEPARTMENTS[code]) {
      const { doc: d } = await ensure(
        Department,
        { facilityId: doc._id, code: dcode },
        { organizationId: org._id, name, type },
      );
      departments[`${code}/${dcode}`] = d;
    }
  }

  const orgScope = { organizationId: org._id };
  const facilityScope = (code) => ({
    organizationId: org._id,
    facilityIds: [facilities[code]._id],
  });
  const deptScope = (code, dcode) => ({
    organizationId: org._id,
    facilityIds: [facilities[code]._id],
    departmentIds: [departments[`${code}/${dcode}`]._id],
  });
  const placement = (code, dcode) => ({
    facilityId: facilities[code]._id,
    ...(dcode ? { departmentId: departments[`${code}/${dcode}`]._id } : {}),
  });

  const people = [
    [
      'admin@demo.example',
      'Hospital',
      'Admin',
      'hospital_admin',
      orgScope,
      {
        employeeId: 'EMP-0001',
        designation: 'Hospital Administrator',
        ...placement('MAIN', 'ADMIN'),
      },
    ],
    [
      'doctor@demo.example',
      'Asha',
      'Rao',
      'doctor',
      deptScope('MAIN', 'CARD'),
      {
        employeeId: 'EMP-0002',
        designation: 'Consultant Cardiologist',
        ...placement('MAIN', 'CARD'),
      },
    ],
    [
      'doctor2@demo.example',
      'Vikram',
      'Singh',
      'doctor',
      deptScope('MAIN', 'GENMED'),
      {
        employeeId: 'EMP-0010',
        designation: 'General Physician',
        ...placement('MAIN', 'GENMED'),
      },
    ],
    [
      'nurse@demo.example',
      'Meera',
      'Nair',
      'nurse',
      deptScope('MAIN', 'GENMED'),
      { employeeId: 'EMP-0003', designation: 'Staff Nurse', ...placement('MAIN', 'GENMED') },
    ],
    [
      'reception@demo.example',
      'Ravi',
      'Kumar',
      'receptionist',
      facilityScope('MAIN'),
      { employeeId: 'EMP-0004', designation: 'Front Desk Executive', ...placement('MAIN') },
    ],
    [
      'lab@demo.example',
      'Leena',
      'Joshi',
      'lab_technician',
      facilityScope('MAIN'),
      { employeeId: 'EMP-0005', designation: 'Laboratory Technician', ...placement('MAIN', 'LAB') },
    ],
    [
      'labverifier@demo.example',
      'Dr. Sunita',
      'Kulkarni',
      'lab_verifier',
      facilityScope('MAIN'),
      {
        employeeId: 'EMP-0011',
        designation: 'Consultant Pathologist',
        ...placement('MAIN', 'LAB'),
      },
    ],
    [
      'radtech@demo.example',
      'Rohan',
      'Pawar',
      'radiology_technician',
      facilityScope('MAIN'),
      { employeeId: 'EMP-0012', designation: 'Radiology Technician', ...placement('MAIN', 'RAD') },
    ],
    [
      'radiologist@demo.example',
      'Dr. Anita',
      'Bhosale',
      'radiologist',
      facilityScope('MAIN'),
      {
        employeeId: 'EMP-0013',
        designation: 'Consultant Radiologist',
        ...placement('MAIN', 'RAD'),
      },
    ],
    [
      'radiologist2@demo.example',
      'Dr. Farhan',
      'Sheikh',
      'radiologist',
      facilityScope('MAIN'),
      {
        employeeId: 'EMP-0014',
        designation: 'Consultant Radiologist',
        ...placement('MAIN', 'RAD'),
      },
    ],
    [
      'pharmacist@demo.example',
      'Pranav',
      'Desai',
      'pharmacist',
      facilityScope('MAIN'),
      { employeeId: 'EMP-0006', designation: 'Pharmacist', ...placement('MAIN', 'PHARM') },
    ],
    [
      'north.admin@demo.example',
      'Nisha',
      'Patil',
      'facility_admin',
      facilityScope('NORTH'),
      { employeeId: 'EMP-0007', designation: 'Branch Manager', ...placement('NORTH') },
    ],
    [
      'auditor@demo.example',
      'Kiran',
      'Shah',
      'auditor',
      orgScope,
      { employeeId: 'EMP-0008', designation: 'Internal Auditor' },
    ],
  ];
  // Demo-only custom role for the patient-records workflow. The approved role templates are deliberately NOT changed
  // (sign-off pending: DECISIONS_PENDING D30); this role exists only in the synthetic demo organization so merge,
  // archive and document handling can be exercised.
  const recordsRole = await ensureRecordsRole(org._id);
  people.push([
    'records@demo.example',
    'Rina',
    'Menon',
    recordsRole,
    orgScope,
    {
      employeeId: 'EMP-0009',
      designation: 'Medical Records Officer',
      ...placement('MAIN', 'ADMIN'),
    },
  ]);
  const created = [];
  for (const [email, first, last, roleKey, scope, staffProfile] of people) {
    const role = typeof roleKey === 'string' ? await systemRole(roleKey) : roleKey;
    const { created: isNew } = await createUser({
      hasher,
      email,
      password,
      name: { first, last },
      organizationId: org._id,
      assignments: [{ roleId: role._id, scope }],
      staffProfile,
      mustChangePassword: false,
    });
    if (isNew) created.push(email);
  }
  await seedDemoSchedules({ org, facilities, departments });
  await seedDemoCatalog({ org, departments });
  const patients = await seedDemoPatients({
    hasher,
    password,
    org,
    facilities,
    departments,
    created,
  });
  return {
    patients,
    organizationId: String(org._id),
    facilityIds: Object.fromEntries(Object.entries(facilities).map(([k, v]) => [k, String(v._id)])),
    departments: Object.keys(departments).length,
    created,
  };
}

export async function seedFoundation({ hasher, config, env = process.env, log = () => {} }) {
  const perms = await syncPermissions();
  log(`permissions synced (${perms.total}, deprecated ${perms.deprecated})`);
  const roles = await syncSystemRoles();
  log(`system roles synced (${roles.total})`);

  const email = env.SEED_SUPERADMIN_EMAIL;
  const password = env.SEED_SUPERADMIN_PASSWORD;
  if (email && password) {
    const { created } = await bootstrapSuperAdmin({
      hasher,
      email,
      password,
      minPasswordLength: config.auth.password.minLength,
    });
    log(
      created
        ? 'super admin created (must change password at first login)'
        : 'super admin already exists',
    );
  } else {
    log('SEED_SUPERADMIN_EMAIL / SEED_SUPERADMIN_PASSWORD not set; no super admin created');
  }

  if (env.SEED_DEMO_DATA === 'true') {
    const demoPassword = env.SEED_DEMO_PASSWORD || password;
    if (!demoPassword)
      throw new Error(
        'SEED_DEMO_DATA=true requires SEED_DEMO_PASSWORD or SEED_SUPERADMIN_PASSWORD',
      );
    const demo = await seedDemoData({ hasher, password: demoPassword, appEnv: config.env });
    log(`demo data ready (${demo.departments} departments; new users: ${demo.created.length})`);
  }
}

// ----------------------------------------------------------------------------------------------- demo schedules
const WEEKDAYS_MON_SAT = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Weekly working patterns for the two demo clinicians so the booking screens have slots to offer. Appointments, visits and
 * every clinical record are NEVER seeded — the demo creates them through the product (Phase 3 stays honest about what was
 * exercised). Idempotent: one active schedule per provider per department.
 */
async function seedDemoSchedules({ org, facilities, departments }) {
  const plans = [
    {
      email: 'doctor@demo.example',
      place: 'MAIN/CARD',
      slotMinutes: 20,
      ranges: [
        { start: '09:00', end: '13:00' },
        { start: '14:00', end: '17:00' },
      ],
    },
    {
      email: 'doctor2@demo.example',
      place: 'MAIN/GENMED',
      slotMinutes: 15,
      ranges: [{ start: '09:00', end: '17:00' }],
    },
  ];
  for (const plan of plans) {
    const provider = await User.findOne({ email: plan.email }, { _id: 1 }).lean();
    const [facilityCode] = plan.place.split('/');
    if (!provider) continue;
    const exists = await DoctorSchedule.findOne(
      {
        providerId: provider._id,
        facilityId: facilities[facilityCode]._id,
        departmentId: departments[plan.place]._id,
        status: 'active',
      },
      { _id: 1 },
    ).lean();
    if (exists) continue;
    await DoctorSchedule.create({
      organizationId: org._id,
      facilityId: facilities[facilityCode]._id,
      departmentId: departments[plan.place]._id,
      providerId: provider._id,
      slotMinutes: plan.slotMinutes,
      weekly: WEEKDAYS_MON_SAT.map((day) => ({ day, ranges: plan.ranges })),
      notes: 'Demo schedule (synthetic)',
    });
  }
}

// ----------------------------------------------------------------------------------------------- demo patients

async function ensureRecordsRole(organizationId) {
  const permissions = [
    'patient.read',
    'patient.create',
    'patient.update',
    'patient.archive',
    'patient.merge',
    'file.read',
    'file.upload',
    'file.delete',
    'audit.read',
  ];
  const existing = await Role.findOne({ organizationId, key: 'medical_records_officer' });
  if (existing) return existing;
  const role = new Role({
    organizationId,
    key: 'medical_records_officer',
    name: 'Medical Records Officer',
    description:
      'Demo role: registers, corrects, merges and archives patient records; handles patient documents.',
    permissions,
    defaultScope: 'organization',
  });
  await role.save();
  return role;
}

const DEMO_PATIENTS = [
  // key, first, middle, last, gender, dob [precision], mobile, facility codes, status, extras
  {
    key: '001',
    first: 'Aarav',
    last: 'Kulkarni',
    gender: 'male',
    dob: '1984-03-14',
    mobile: '+919000000001',
    at: ['MAIN'],
    city: 'Nashik',
    gov: 'DEMO-GOV-0001',
    blood: 'B+',
    ins: { provider: 'Demo Mutual Health', policyNumber: 'DM-POL-0001', memberId: 'M-0001' },
    allergy: { substance: 'Penicillin', reaction: 'Rash', severity: 'moderate' },
  },
  {
    key: '002',
    first: 'Diya',
    last: 'Deshmukh',
    gender: 'female',
    dob: '1992-11-02',
    mobile: '+919000000002',
    at: ['MAIN'],
    city: 'Nashik',
    gov: 'DEMO-GOV-0002',
    blood: 'O+',
    guardianFor: null,
  },
  {
    key: '003',
    first: 'Ishaan',
    last: 'Patil',
    gender: 'male',
    dob: '2016-07-21',
    mobile: '+919000000003',
    at: ['MAIN', 'NORTH'],
    city: 'Nashik',
    gov: null,
    blood: 'A+',
    guardian: { name: 'Meera Patil', relationship: 'parent', phone: '+919000000103' },
  },
  {
    key: '004',
    first: 'Kavya',
    last: 'Joshi',
    gender: 'female',
    dob: '1975-01-30',
    mobile: '+919000000004',
    at: ['NORTH'],
    city: 'Nashik Road',
    gov: 'DEMO-GOV-0004',
    blood: 'AB+',
  },
  {
    key: '005',
    first: 'Rohan',
    last: 'Shinde',
    gender: 'male',
    dobApprox: 58,
    mobile: '+919000000005',
    at: ['MAIN'],
    city: 'Sinnar',
    gov: null,
    status: 'inactive',
  },
  {
    key: '006',
    first: 'Sunita',
    last: 'More',
    gender: 'female',
    dob: '1950-06-09',
    mobile: '+919000000006',
    at: ['MAIN'],
    city: 'Nashik',
    gov: 'DEMO-GOV-0006',
    status: 'deceased',
    deceasedAt: '2026-08-15',
  },
  {
    key: '007',
    first: 'Tanvi',
    last: 'Gaikwad',
    gender: 'female',
    dob: '1999-09-09',
    mobile: '+919000000007',
    at: ['NORTH'],
    city: 'Nashik Road',
    gov: 'DEMO-GOV-0007',
    status: 'archived',
    archiveReason: 'Created in error (demo)',
  },
  {
    key: '008',
    first: 'Vihaan',
    last: 'Pawar',
    gender: 'male',
    dobUnknown: true,
    mobile: '+919000000008',
    at: ['MAIN'],
    city: 'Nashik',
    gov: null,
  },
  // a deliberate duplicate pair, to demonstrate duplicate review and merge
  {
    key: '009',
    first: 'Neha',
    last: 'Chavan',
    gender: 'female',
    dob: '1988-05-12',
    mobile: '+919000000009',
    at: ['MAIN'],
    city: 'Nashik',
    gov: null,
    address1: '21 Demo Lane',
    postal: '422001',
  },
  {
    key: '010',
    first: 'Neha',
    last: 'Chauhan',
    gender: 'female',
    dob: '1988-05-12',
    mobile: '+919000000009',
    at: ['NORTH'],
    city: 'Nashik',
    gov: null,
    address1: '21 Demo Lane',
    postal: '422001',
  },
];

/**
 * Synthetic patients (no real people, no clinical records). Idempotent: each is found by its demo hospital id
 * (`DEMO-PAT-nnn`, a unique identifier). Also creates the demo patient login for the mobile app and links it to
 * patient 001.
 */
async function seedDemoPatients({ hasher, password, org, facilities, departments, created }) {
  const staff = await User.findOne({ email: 'records@demo.example' }, { _id: 1 }).lean();
  const out = { created: 0, total: DEMO_PATIENTS.length };
  const now = new Date();
  const byKey = {};
  for (const d of DEMO_PATIENTS) {
    const demoId = `DEMO-PAT-${d.key}`;
    const key = `hospital_id:${demoId.replace(/-/g, '')}`;
    let patient = await Patient.findOne({ organizationId: org._id, uniqueKeys: key });
    if (!patient) {
      const seq = await nextSequence(org._id, 'patient_mrn');
      const dob = d.dobUnknown
        ? { dateOfBirth: null, dobPrecision: 'unknown' }
        : d.dobApprox
          ? {
              dateOfBirth: new Date(
                Date.UTC(now.getUTCFullYear() - d.dobApprox, now.getUTCMonth(), now.getUTCDate()),
              ),
              dobPrecision: 'approximate',
            }
          : { dateOfBirth: new Date(`${d.dob}T00:00:00Z`), dobPrecision: 'exact' };
      patient = new Patient({
        organizationId: org._id,
        mrnSeq: seq,
        mrn: formatMrn({ seq, orgCode: org.code, ...DEFAULT_MRN_FORMAT }),
        status: 'active',
        name: { first: d.first, last: d.last },
        gender: d.gender,
        bloodGroup: d.blood,
        ...dob,
        contact: {
          mobile: d.mobile,
          email: `patient${d.key}@patients.demo.example`,
          address: {
            line1: d.address1,
            city: d.city,
            state: 'Maharashtra',
            country: 'India',
            postalCode: d.postal,
          },
        },
        identifiers: [
          { type: 'hospital_id', value: demoId, unique: true, sensitive: false },
          ...(d.gov
            ? [{ type: 'government_id', value: d.gov, unique: true, sensitive: true }]
            : []),
        ],
        contacts: [
          {
            kind: 'emergency',
            name: `Emergency Contact ${d.key}`,
            relationship: 'relative',
            phone: `+9190001${d.key.padStart(5, '0')}`,
            priority: 1,
          },
          ...(d.guardian
            ? [
                {
                  kind: 'guardian',
                  name: d.guardian.name,
                  relationship: d.guardian.relationship,
                  phone: d.guardian.phone,
                  isLegalGuardian: true,
                  priority: 2,
                },
              ]
            : []),
        ],
        insurance: d.ins ? [d.ins] : [],
        medical: d.allergy ? { allergies: [d.allergy], updatedAt: now } : undefined,
        associations: d.at.map((code) => ({
          facilityId: facilities[code]._id,
          ...(code === 'MAIN' && d.key === '002'
            ? { departmentId: departments['MAIN/CARD']._id }
            : {}),
          by: staff?._id,
        })),
        registration: { facilityId: facilities[d.at[0]]._id, by: staff?._id, at: now },
        lastActivityAt: now,
        createdBy: staff?._id,
        updatedBy: staff?._id,
      });
      if (d.status && d.status !== 'active') {
        patient.status = d.status;
        patient.statusChangedAt = now;
        patient.statusChangedBy = staff?._id;
        if (d.deceasedAt) patient.deceasedAt = new Date(`${d.deceasedAt}T00:00:00Z`);
        if (d.status === 'archived') {
          patient.archivedAt = now;
          patient.archivedBy = staff?._id;
          patient.archiveReason = d.archiveReason;
        }
      }
      await patient.save();
      await PatientTimelineEvent.create({
        organizationId: org._id,
        patientId: patient._id,
        type: 'patient.registered',
        summary: `Registered at ${d.at[0] === 'MAIN' ? 'Main Campus' : 'North Branch'} (demo data)`,
        facilityId: facilities[d.at[0]]._id,
        actorUserId: staff?._id,
      });
      out.created += 1;
    }
    byKey[d.key] = patient;
  }

  // The demo patient login (mobile app): patient 001's own account.
  const existing = await User.findOne({ email: 'patient001@demo.example' });
  if (!existing) {
    const role = await systemRole('patient');
    const user = new User({
      email: 'patient001@demo.example',
      name: { first: 'Aarav', last: 'Kulkarni' },
      userType: 'patient',
      organizationId: org._id,
      status: 'active',
      patientId: byKey['001']._id,
      roleAssignments: [{ roleId: role._id, scope: { organizationId: org._id } }],
    });
    await user.save();
    await Credential.create({
      userId: user._id,
      passwordHash: await hasher.hash(password),
      mustChangePassword: false,
    });
    await Patient.updateOne({ _id: byKey['001']._id }, { $set: { userId: user._id } });
    created.push('patient001@demo.example');
  }
  return out;
}

// ----------------------------------------------------------------------------------------------- demo diagnostics catalog
/**
 * A small configured investigation catalog so the ordering screens have something to offer. This is CONFIGURATION, like the
 * schedules: no order, specimen, result or report is ever seeded. Reference ranges are indicative adult values for
 * demonstration only — a real hospital configures its own (and the API applies whatever is configured).
 */
async function seedDemoCatalog({ org, departments }) {
  const lab = departments['MAIN/LAB']?._id;
  const rad = departments['MAIN/RAD']?._id;
  const num = (key, label, unit, ranges, extra = {}) => ({
    key,
    label,
    valueType: 'numeric',
    unit,
    required: true,
    ranges,
    ...extra,
  });
  const any = (low, high, extraRange = {}) => [{ sex: 'any', low, high, ...extraRange }];
  const entries = [
    {
      code: 'CBC',
      name: 'Complete blood count',
      shortName: 'CBC',
      category: 'Haematology',
      specimenType: 'blood_edta',
      turnaroundMinutes: 120,
      parameters: [
        num(
          'hb',
          'Haemoglobin',
          'g/dL',
          [
            { sex: 'male', low: 13, high: 17, criticalLow: 7 },
            { sex: 'female', low: 12, high: 15, criticalLow: 7 },
          ],
          { decimals: 1 },
        ),
        num('wbc', 'White cell count', 'x10^9/L', any(4, 11, { criticalHigh: 30 }), {
          decimals: 1,
        }),
        num('plt', 'Platelet count', 'x10^9/L', any(150, 410, { criticalLow: 20 })),
        num(
          'hct',
          'Haematocrit',
          '%',
          [
            { sex: 'male', low: 40, high: 50 },
            { sex: 'female', low: 36, high: 44 },
          ],
          { decimals: 1 },
        ),
      ],
    },
    {
      code: 'GLU-F',
      name: 'Fasting plasma glucose',
      shortName: 'Glucose (F)',
      category: 'Biochemistry',
      specimenType: 'blood_fluoride',
      fastingRequired: true,
      fastingHours: 8,
      preparation: 'Nothing to eat or drink except water for 8 hours before the test.',
      turnaroundMinutes: 60,
      parameters: [
        num(
          'glucose',
          'Glucose (fasting)',
          'mg/dL',
          any(70, 99, { criticalLow: 40, criticalHigh: 400 }),
        ),
      ],
    },
    {
      code: 'HBA1C',
      name: 'Glycated haemoglobin (HbA1c)',
      shortName: 'HbA1c',
      category: 'Biochemistry',
      specimenType: 'blood_edta',
      turnaroundMinutes: 240,
      parameters: [num('hba1c', 'HbA1c', '%', any(4, 5.6), { decimals: 1 })],
    },
    {
      code: 'LIPID',
      name: 'Lipid profile',
      shortName: 'Lipids',
      category: 'Biochemistry',
      specimenType: 'blood_serum',
      fastingRequired: true,
      fastingHours: 12,
      preparation: 'Water only for 12 hours before the test. Avoid alcohol the evening before.',
      turnaroundMinutes: 180,
      parameters: [
        num('chol', 'Total cholesterol', 'mg/dL', [{ sex: 'any', high: 200 }]),
        num('tg', 'Triglycerides', 'mg/dL', [{ sex: 'any', high: 150 }]),
        num('hdl', 'HDL cholesterol', 'mg/dL', [{ sex: 'any', low: 40 }]),
        num('ldl', 'LDL cholesterol', 'mg/dL', [{ sex: 'any', high: 100 }]),
      ],
    },
    {
      code: 'CREAT',
      name: 'Serum creatinine',
      shortName: 'Creatinine',
      category: 'Biochemistry',
      specimenType: 'blood_serum',
      turnaroundMinutes: 120,
      parameters: [
        num(
          'creat',
          'Creatinine',
          'mg/dL',
          [
            { sex: 'male', low: 0.7, high: 1.3 },
            { sex: 'female', low: 0.6, high: 1.1 },
          ],
          { decimals: 2 },
        ),
      ],
    },
    {
      code: 'TSH',
      name: 'Thyroid stimulating hormone',
      shortName: 'TSH',
      category: 'Endocrinology',
      specimenType: 'blood_serum',
      turnaroundMinutes: 360,
      parameters: [num('tsh', 'TSH', 'mIU/L', any(0.4, 4), { decimals: 2 })],
    },
    {
      code: 'URINE-RE',
      name: 'Urine routine examination',
      shortName: 'Urine R/E',
      category: 'Clinical pathology',
      specimenType: 'urine',
      preparation: 'Collect a mid-stream sample in the sterile container.',
      turnaroundMinutes: 90,
      parameters: [
        {
          key: 'protein',
          label: 'Protein',
          valueType: 'qualitative',
          options: ['Nil', 'Trace', '+', '++', '+++'],
          abnormalValues: ['+', '++', '+++'],
          required: true,
        },
        {
          key: 'glucose',
          label: 'Glucose',
          valueType: 'qualitative',
          options: ['Nil', 'Trace', '+', '++', '+++'],
          abnormalValues: ['+', '++', '+++'],
          required: true,
        },
        { key: 'microscopy', label: 'Microscopy', valueType: 'text', required: false },
      ],
    },
    {
      code: 'URINE-CS',
      name: 'Urine culture and sensitivity',
      shortName: 'Urine C&S',
      category: 'Microbiology',
      specimenType: 'urine',
      preparation:
        'Collect a mid-stream clean-catch sample in the sterile container before any antibiotic.',
      turnaroundMinutes: 2880,
      parameters: [
        {
          key: 'growth',
          label: 'Growth',
          valueType: 'qualitative',
          options: ['No growth', 'Growth'],
          abnormalValues: ['Growth'],
          required: true,
        },
        { key: 'organism', label: 'Organism and sensitivity', valueType: 'text', required: false },
      ],
    },
    {
      code: 'XR-CHEST',
      type: 'radiology',
      name: 'Chest X-ray (PA view)',
      shortName: 'CXR',
      category: 'Plain film',
      modality: 'xray',
      defaultBodyPart: 'Chest',
      preparation: 'Remove jewellery and metal objects from the chest area.',
      turnaroundMinutes: 60,
    },
    {
      code: 'XR-SPINE-L',
      type: 'radiology',
      name: 'X-ray lumbar spine',
      shortName: 'X-ray L-spine',
      category: 'Plain film',
      modality: 'xray',
      defaultBodyPart: 'Lumbar spine',
      turnaroundMinutes: 90,
    },
    {
      code: 'USG-ABD',
      type: 'radiology',
      name: 'Ultrasound abdomen and pelvis',
      shortName: 'USG abdomen',
      category: 'Ultrasound',
      modality: 'ultrasound',
      defaultBodyPart: 'Abdomen and pelvis',
      fastingRequired: true,
      fastingHours: 6,
      preparation:
        'Fast for 6 hours and drink 1 litre of water one hour before, without passing urine.',
      turnaroundMinutes: 120,
    },
    {
      code: 'CT-HEAD',
      type: 'radiology',
      name: 'CT head (plain)',
      shortName: 'CT head',
      category: 'Cross-sectional',
      modality: 'ct',
      defaultBodyPart: 'Head',
      turnaroundMinutes: 120,
    },
    {
      code: 'MRI-BRAIN',
      type: 'radiology',
      name: 'MRI brain',
      shortName: 'MRI brain',
      category: 'Cross-sectional',
      modality: 'mri',
      defaultBodyPart: 'Head',
      preparation:
        'Remove all metal. Tell the technician about any implant, pacemaker or claustrophobia.',
      turnaroundMinutes: 240,
    },
  ];
  for (const e of entries) {
    const type = e.type ?? 'laboratory';
    const { code, ...rest } = e;
    await ensure(
      DiagnosticCatalogItem,
      { organizationId: org._id, code },
      {
        ...rest,
        type,
        performingDepartmentId: type === 'laboratory' ? lab : rad,
        status: 'active',
      },
    );
  }
}
