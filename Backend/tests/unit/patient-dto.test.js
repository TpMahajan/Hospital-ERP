import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIMELINE_EVENT_TYPES,
  TIMELINE_EVENT_TYPE_CODES,
  PATIENT_STATUS_TRANSITIONS,
} from '@hospital-erp/shared';
import {
  toPatientDto,
  toPatientListItem,
  toSelfDto,
  maskPhone,
  displayName,
} from '../../src/modules/patients/patient.dto.js';
import { createPatientTimelineService } from '../../src/modules/patients/patient-timeline.service.js';
import { buildAccessContext } from '../../src/modules/rbac/access.js';

const oid = (n) => String(n).padStart(24, '0');
const NOW = new Date('2026-10-03T00:00:00Z');
const doc = (over = {}) => ({
  _id: oid(1),
  organizationId: oid(2),
  mrn: 'DEMO-000001',
  status: 'active',
  name: { first: 'Asha', last: 'Verma' },
  gender: 'female',
  dateOfBirth: new Date('1990-05-12T00:00:00Z'),
  dobPrecision: 'exact',
  contact: { mobile: '+919876543210', email: 'a@b.example', address: { city: 'Nashik' } },
  identifiers: [
    {
      _id: oid(10),
      type: 'government_id',
      value: 'ABCD-1234-5678',
      sensitive: true,
      unique: true,
      status: 'active',
      key: 'k',
      uniqueKey: 'uk',
    },
    {
      _id: oid(11),
      type: 'hospital_id',
      value: 'HID-77',
      sensitive: false,
      unique: true,
      status: 'active',
    },
    {
      _id: oid(12),
      type: 'insurance_id',
      value: 'OLD',
      sensitive: false,
      unique: false,
      status: 'inactive',
    },
  ],
  contacts: [
    {
      _id: oid(20),
      kind: 'emergency',
      name: 'Relative',
      relationship: 'sibling',
      phone: '+919000000000',
      priority: 1,
      status: 'active',
    },
    {
      _id: oid(21),
      kind: 'emergency',
      name: 'Old',
      relationship: 'friend',
      phone: '+919000000001',
      priority: 2,
      status: 'inactive',
    },
  ],
  insurance: [],
  medical: { allergies: [], alerts: [], conditions: [] },
  associations: [{ facilityId: oid(3) }],
  facilityIds: [oid(3)],
  keys: { phones: ['9876543210'], email: 'a@b.example' },
  sortName: 'verma asha',
  searchTokens: ['asha'],
  userId: oid(99),
  createdBy: oid(98),
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

describe('response shapes', () => {
  test('phones are masked to the last four digits', () => {
    assert.equal(maskPhone('+919876543210'), '********3210');
    assert.equal(maskPhone('bad'), null);
    assert.equal(maskPhone(undefined), null);
    assert.equal(displayName({ first: 'A', middle: 'B', last: 'C' }), 'A B C');
  });

  test('the list item is compact: masked mobile, no contact details, no identifiers', () => {
    const row = toPatientListItem(doc(), { now: NOW });
    assert.equal(row.mobileMasked, '********3210');
    assert.equal(row.age.display, '36 y');
    for (const k of [
      'contact',
      'identifiers',
      'contacts',
      'keys',
      'sortName',
      'userId',
      'createdBy',
      'searchTokens',
    ])
      assert.equal(k in row, false, k);
  });

  test('the staff view masks sensitive identifiers only and never leaks derived or internal fields', () => {
    const dto = toPatientDto(doc(), { now: NOW });
    const gov = dto.identifiers.find((i) => i.type === 'government_id');
    assert.equal(gov.value, '********5678');
    assert.equal(gov.masked, true);
    assert.equal(dto.identifiers.find((i) => i.type === 'hospital_id').value, 'HID-77');
    const text = JSON.stringify(dto);
    for (const leak of [
      'ABCD-1234',
      'sortName',
      'searchTokens',
      'uniqueKey',
      '"keys"',
      'createdBy',
      oid(99),
    ])
      assert.equal(text.includes(leak), false, leak);
    assert.equal(dto.portalLinked, true);
  });

  test('the self view shows only active identifiers and emergency contacts and no staff-internal data', () => {
    const dto = toSelfDto(doc(), { now: NOW });
    assert.deepEqual(
      dto.identifiers.map((i) => i.type),
      ['government_id', 'hospital_id'],
    );
    assert.deepEqual(
      dto.emergencyContacts.map((c) => c.name),
      ['Relative'],
    );
    for (const k of [
      'associations',
      'registration',
      'portalLinked',
      'mergedIntoPatientId',
      'statusReason',
      'capabilities',
      'organizationId',
    ])
      assert.equal(k in dto, false, k);
  });
});

describe('timeline registry and visibility', () => {
  test('only registered types exist; each declares a source module; none belongs to a module that does not exist yet', () => {
    assert.ok(TIMELINE_EVENT_TYPE_CODES.length > 0);
    for (const [type, def] of Object.entries(TIMELINE_EVENT_TYPES)) {
      assert.match(
        type,
        /^(patient|appointment|opd|queue|encounter|vitals|diagnosis|prescription|clinical_note|clinical_order|diagnostic|specimen)\./,
        `${type}: only patient, Phase 3 clinical-flow and Phase 4 diagnostics events are registered`,
      );
      assert.ok(
        [
          'patients',
          'patient-documents',
          'appointments',
          'opd',
          'encounters',
          'clinical',
          'diagnostics',
          'laboratory',
        ].includes(def.source),
      );
    }
    assert.equal(
      TIMELINE_EVENT_TYPE_CODES.some((t) =>
        /lab|radiology|admission|billing|pharmacy|ot\./.test(t),
      ),
      false,
    );
  });

  test('recording an unregistered type throws; visibility honours the extra permission of a type', async () => {
    const svc = createPatientTimelineService();
    await assert.rejects(
      () =>
        svc.record({
          organizationId: oid(2),
          patientId: oid(1),
          type: 'lab.result_ready',
          summary: 'x',
        }),
      /Unregistered/,
    );
    const roles = (perms) =>
      new Map([['r', { _id: 'r', key: 'k', status: 'active', permissions: perms }]]);
    const scope = { organizationId: oid(2), facilityIds: [oid(3)] };
    const withFile = buildAccessContext(
      'u',
      [{ roleId: 'r', scope }],
      roles(['patient.read', 'file.read']),
    );
    const without = buildAccessContext('u', [{ roleId: 'r', scope }], roles(['patient.read']));
    const patient = doc();
    assert.ok(svc.visibleTypes(withFile, patient).includes('patient.document_uploaded'));
    assert.equal(svc.visibleTypes(without, patient).includes('patient.document_uploaded'), false);
    assert.ok(svc.visibleTypes(without, patient).includes('patient.registered'));
  });

  test('status transitions only reference permissions that exist', () => {
    const allowed = new Set(['patient.update', 'patient.archive']);
    for (const targets of Object.values(PATIENT_STATUS_TRANSITIONS))
      for (const p of Object.values(targets)) assert.ok(allowed.has(p));
  });
});
