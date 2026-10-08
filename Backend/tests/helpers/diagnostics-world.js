import assert from 'node:assert/strict';
import { TEST_PASSWORD } from './harness.js';
import { API, buildClinicalWorld, idOf } from './clinical-world.js';
import { pdfBytes } from './patient-world.js';
import { Department } from '../../src/modules/organizations/organization.model.js';
import { Credential, User } from '../../src/modules/users/user.model.js';
import { Role } from '../../src/modules/rbac/rbac.models.js';
import { Encounter } from '../../src/modules/encounters/encounter.model.js';
import { QueueEntry } from '../../src/modules/opd/queue.model.js';

export { API, idOf, pdfBytes };

/**
 * The Phase 4 world: the clinical world plus a laboratory, a radiology department, a second (biochemistry) department, the
 * people who work in them, and a small configured catalog.
 *
 *   labTech       lab_technician   @ A/MAIN                 (facility level — every department of MAIN)
 *   labTech2      lab_technician   @ A/MAIN                 (a second collector, for races)
 *   labDept       lab_technician   @ A/MAIN/LAB (dept)      (only the Laboratory department)
 *   labVerifier   lab_verifier     @ A/MAIN
 *   labVerifier2  lab_verifier     @ A/MAIN
 *   labOther      lab_technician   @ A/MAIN/BIO (dept)      (a DIFFERENT performing department)
 *   labNorth      lab_technician   @ A/NORTH                (another facility)
 *   radTech       radiology_technician @ A/MAIN
 *   radiologist   radiologist      @ A/MAIN
 *   radiologist2  radiologist      @ A/MAIN                 (a second reader, so reporting and verifying can differ)
 *   radOther      radiology_technician @ A/MAIN/BIO (dept)
 *   adminA        hospital_admin   @ org A                  (owns the catalog)
 *   cardio        doctor           @ A/MAIN/CARD            (orders; from the clinical world)
 *   docGen        doctor           @ A/MAIN/GEN             (another ordering department)
 *   nurse         nurse            @ A/MAIN/CARD            (department-scoped: cannot collect in the Laboratory department)
 *
 * Catalog (all performed in the Laboratory / Radiology departments of MAIN): CBC (haemoglobin with sex-specific ranges,
 * WBC), CULT (a qualitative + text culture), GLU (single numeric), CXR (chest X-ray) and MRIB (brain MRI).
 */
export async function buildDiagnosticsWorld(app) {
  const w = await buildClinicalWorld(app);
  const { A } = w;
  const mk = (name, code, facility = A.facility) =>
    Department.create({ organizationId: A.org._id, facilityId: facility._id, name, code });
  const lab = await mk('Laboratory', 'LAB');
  const rad = await mk('Radiology', 'RAD');
  const bio = await mk('Biochemistry', 'BIO');
  const labNorth = await mk('Laboratory', 'LAB', A.facility2);

  async function add(key, email, roleKey, scope) {
    const role = await Role.findOne({ organizationId: null, key: roleKey });
    const user = await User.create({
      email,
      name: { first: 'Staff', last: key },
      organizationId: A.org._id,
      userType: 'staff',
      status: 'active',
      roleAssignments: [{ roleId: role._id, scope }],
    });
    await Credential.create({
      userId: user._id,
      passwordHash: await app.hasher.hash(TEST_PASSWORD),
      mustChangePassword: false,
    });
    w.users[key] = user;
    const c = app.client();
    assert.equal((await c.login(email)).status, 200);
    w.clients[key] = c;
    return user;
  }
  const facilityScope = (f) => ({ organizationId: A.org._id, facilityIds: [f._id] });
  const deptScope = (f, d) => ({
    organizationId: A.org._id,
    facilityIds: [f._id],
    departmentIds: [d._id],
  });

  await add('labTech', 'labtech@a.example', 'lab_technician', facilityScope(A.facility));
  await add('labTech2', 'labtech2@a.example', 'lab_technician', facilityScope(A.facility));
  await add('labDept', 'labdept@a.example', 'lab_technician', deptScope(A.facility, lab));
  await add('labVerifier', 'labver@a.example', 'lab_verifier', facilityScope(A.facility));
  await add('labVerifier2', 'labver2@a.example', 'lab_verifier', facilityScope(A.facility));
  await add('labOther', 'labother@a.example', 'lab_technician', deptScope(A.facility, bio));
  await add('labNorth', 'labnorth@a.example', 'lab_technician', facilityScope(A.facility2));
  await add('radTech', 'radtech@a.example', 'radiology_technician', facilityScope(A.facility));
  await add('radiologist', 'radiologist@a.example', 'radiologist', facilityScope(A.facility));
  await add('radiologist2', 'radiologist2@a.example', 'radiologist', facilityScope(A.facility));
  await add('radOther', 'radother@a.example', 'radiology_technician', deptScope(A.facility, bio));

  const admin = w.clients.adminA;
  const ids = {
    ...w.ids,
    lab: idOf(lab),
    rad: idOf(rad),
    bio: idOf(bio),
    labNorth: idOf(labNorth),
  };

  const rangesHb = [
    { sex: 'male', low: 13, high: 17, criticalLow: 7 },
    { sex: 'female', low: 12, high: 15, criticalLow: 7 },
    { sex: 'any', low: 11, high: 17 },
  ];
  const catalogBodies = {
    CBC: {
      code: 'CBC',
      type: 'laboratory',
      name: 'Complete blood count',
      shortName: 'CBC',
      category: 'Haematology',
      specimenType: 'blood_edta',
      turnaroundMinutes: 120,
      performingDepartmentId: ids.lab,
      parameters: [
        {
          key: 'hb',
          label: 'Haemoglobin',
          valueType: 'numeric',
          unit: 'g/dL',
          decimals: 1,
          required: true,
          ranges: rangesHb,
        },
        {
          key: 'wbc',
          label: 'White cell count',
          valueType: 'numeric',
          unit: 'x10^9/L',
          required: true,
          ranges: [{ sex: 'any', low: 4, high: 11, criticalHigh: 30 }],
        },
      ],
    },
    CULT: {
      code: 'CULT',
      type: 'laboratory',
      name: 'Urine culture and sensitivity with extended organism identification',
      shortName: 'Urine C&S',
      category: 'Microbiology',
      specimenType: 'urine',
      performingDepartmentId: ids.lab,
      preparation: 'Collect a mid-stream clean-catch specimen in the sterile container.',
      parameters: [
        {
          key: 'growth',
          label: 'Growth',
          valueType: 'qualitative',
          options: ['No growth', 'Growth'],
          abnormalValues: ['Growth'],
          required: true,
        },
        { key: 'organism', label: 'Organism', valueType: 'text', required: false },
      ],
    },
    GLU: {
      code: 'GLU',
      type: 'laboratory',
      name: 'Fasting glucose',
      shortName: 'Glucose (F)',
      category: 'Biochemistry',
      specimenType: 'blood_fluoride',
      fastingRequired: true,
      fastingHours: 8,
      performingDepartmentId: ids.lab,
      parameters: [
        {
          key: 'glucose',
          label: 'Glucose',
          valueType: 'numeric',
          unit: 'mg/dL',
          required: true,
          ranges: [{ sex: 'any', low: 70, high: 99, criticalHigh: 400 }],
        },
      ],
    },
    BIOCHEM: {
      code: 'BIOCHEM',
      type: 'laboratory',
      name: 'Serum creatinine',
      shortName: 'Creatinine',
      category: 'Biochemistry',
      specimenType: 'blood_serum',
      performingDepartmentId: ids.bio,
      parameters: [
        {
          key: 'creat',
          label: 'Creatinine',
          valueType: 'numeric',
          unit: 'mg/dL',
          required: true,
          ranges: [{ sex: 'any', low: 0.6, high: 1.3 }],
        },
      ],
    },
    CXR: {
      code: 'CXR',
      type: 'radiology',
      name: 'Chest X-ray (PA view)',
      shortName: 'CXR',
      category: 'Plain film',
      modality: 'xray',
      defaultBodyPart: 'Chest',
      performingDepartmentId: ids.rad,
      preparation: 'Remove metal objects from the chest area.',
    },
    MRIB: {
      code: 'MRIB',
      type: 'radiology',
      name: 'MRI brain with contrast',
      shortName: 'MRI brain',
      category: 'Cross-sectional',
      modality: 'mri',
      defaultBodyPart: 'Head',
      performingDepartmentId: ids.rad,
      fastingRequired: true,
      fastingHours: 4,
    },
  };
  const catalog = {};
  for (const [key, body] of Object.entries(catalogBodies)) {
    const res = await admin.post(`${API}/diagnostics/catalog`, body);
    assert.equal(res.status, 201, `catalog ${key}: ${res.text}`);
    catalog[key] = res.body.data;
  }

  /** A registered patient with a known sex (reference ranges depend on it). */
  const patient = (overrides = {}) => w.patientAtMain({ gender: 'male', ...overrides });

  /** A walk-in visit for `cardio`, already in consultation (earlier visits released — one consultation at a time). */
  async function visit({ provider = 'cardio', patientOverrides } = {}) {
    const p = await patient(patientOverrides);
    const providerId = String(w.users[provider]._id);
    await Encounter.updateMany(
      { providerId, status: 'in_consultation' },
      { $set: { status: 'completed', isOpen: false } },
    );
    await QueueEntry.updateMany(
      { providerId, status: 'in_consultation' },
      { $set: { status: 'completed' } },
    );
    const reg = await w.clients.front.post(`${API}/opd/walk-in`, {
      patientId: p.id,
      facilityId: ids.mainA,
      departmentId: ids.cardA,
      providerId,
      reason: 'Diagnostics test visit',
    });
    assert.equal(reg.status, 201, reg.text);
    const encounterId = reg.body.data.encounter.id;
    const s = await w.clients[provider].post(`${API}/encounters/${encounterId}/start`);
    assert.equal(s.status, 200, s.text);
    return { patient: p, encounterId, provider, client: w.clients[provider] };
  }

  const place = (client, encounterId, type, codes, extra = {}) =>
    client.post(`${API}/diagnostics/orders`, {
      encounterId,
      type,
      items: codes.map((c) => ({ investigationId: catalog[c].id })),
      ...extra,
    });

  /** Place a laboratory/radiology order and return its DTO (asserts 201). */
  async function placed(v, type, codes, extra) {
    const res = await place(v.client, v.encounterId, type, codes, extra);
    assert.equal(res.status, 201, res.text);
    return res.body.data;
  }

  const itemByCode = (order, code) => {
    const it = order.items.find((i) => i.code === code);
    assert.ok(it, `order has no ${code}`);
    return it;
  };

  /** Collect (as `by`) a specimen for the listed investigation codes; returns the specimen DTO. */
  async function collect(order, codes, { by = 'labTech', specimenType } = {}) {
    const items = codes.map((c) => itemByCode(order, c));
    const res = await w.clients[by].post(`${API}/laboratory/orders/${order.id}/specimens`, {
      specimenType: specimenType ?? catalog[codes[0]].specimenType,
      itemIds: items.map((i) => i.id),
    });
    assert.equal(res.status, 201, res.text);
    return res.body.data;
  }

  const receive = async (specimen, by = 'labTech') => {
    const res = await w.clients[by].post(`${API}/laboratory/specimens/${specimen.id}/receive`, {});
    assert.equal(res.status, 200, res.text);
    return res.body.data;
  };

  const resultUrl = (order, item, sub = '') =>
    `${API}/laboratory/orders/${order.id}/items/${item.id}/result${sub}`;

  /** Enter, submit and (optionally) verify a CBC result; returns the verified result DTO. */
  async function resultCbc(
    order,
    { hb = '14.2', wbc = '6.5', verify = true, enterBy = 'labTech', verifyBy = 'labVerifier' } = {},
  ) {
    const item = itemByCode(order, 'CBC');
    const saved = await w.clients[enterBy].put(resultUrl(order, item), {
      revision: 0,
      rows: [
        { key: 'hb', value: hb },
        { key: 'wbc', value: wbc },
      ],
    });
    assert.equal(saved.status, 200, saved.text);
    const sub = await w.clients[enterBy].post(resultUrl(order, item, '/submit'), {});
    assert.equal(sub.status, 200, sub.text);
    if (!verify) return sub.body.data;
    const ver = await w.clients[verifyBy].post(resultUrl(order, item, '/verify'), {});
    assert.equal(ver.status, 200, ver.text);
    return ver.body.data;
  }

  /** Schedule, start, complete a study and (optionally) write, submit and verify its report. */
  async function studyFlow(order, code, { report = true, verify = true, when } = {}) {
    const item = itemByCode(order, code);
    const start = when ?? new Date(Date.now() + 3600_000).toISOString();
    const sched = await w.clients.radTech.post(
      `${API}/radiology/orders/${order.id}/items/${item.id}/schedule`,
      {
        scheduledStart: start,
        durationMinutes: 30,
        room: `Room-${Math.random().toString(36).slice(2, 8)}`,
      },
    );
    assert.equal(sched.status, 201, sched.text);
    const study = sched.body.data;
    assert.equal(
      (await w.clients.radTech.post(`${API}/radiology/studies/${study.id}/start`, {})).status,
      200,
    );
    assert.equal(
      (await w.clients.radTech.post(`${API}/radiology/studies/${study.id}/complete`, {})).status,
      200,
    );
    if (!report) return { study };
    const saved = await w.clients.radiologist.put(`${API}/radiology/studies/${study.id}/report`, {
      revision: 0,
      technique: 'PA view',
      findings: 'Lung fields are clear. Cardiac silhouette is normal.',
      impression: 'Normal chest radiograph.',
    });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(
      (await w.clients.radiologist.post(`${API}/radiology/studies/${study.id}/report/submit`, {}))
        .status,
      200,
    );
    if (!verify) return { study, report: saved.body.data };
    const ver = await w.clients.radiologist2.post(
      `${API}/radiology/studies/${study.id}/report/verify`,
      {},
    );
    assert.equal(ver.status, 200, ver.text);
    return { study, report: ver.body.data };
  }

  return {
    ...w,
    ids,
    catalog,
    patient,
    visit,
    place,
    placed,
    itemByCode,
    collect,
    receive,
    resultUrl,
    resultCbc,
    studyFlow,
  };
}
