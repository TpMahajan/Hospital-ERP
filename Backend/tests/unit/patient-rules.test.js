import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  nameKey,
  normalizePhone,
  normalizeEmail,
  identifierKey,
  maskTail,
  resolveDob,
  ageOn,
  describeAge,
  formatMrn,
  transitionPermission,
  patientElements,
  toUtcDate,
} from '../../src/modules/patients/patient.rules.js';
import {
  jaroWinkler,
  nameSimilarity,
  scoreMatch,
  levelOf,
} from '../../src/modules/patients/duplicate.js';

const TODAY = new Date('2026-10-03T10:00:00Z');
const codes = (r) => (r.errors ?? []).map((e) => e.code);

describe('normalization', () => {
  test('names compare without case, accents, punctuation or spacing', () => {
    assert.equal(nameKey('  José  María-Ángel '), 'jose maria angel');
    assert.equal(nameKey("O'Neil"), 'o neil');
  });

  test('phones: different spellings of one subscriber share a key; junk is refused', () => {
    const forms = ['+91 98765-43210', '098765 43210', '9876543210', '(98765) 43210'];
    assert.deepEqual(new Set(forms.map((f) => normalizePhone(f).key)), new Set(['9876543210']));
    assert.equal(normalizePhone('+91 98765-43210').normalized, '+919876543210');
    for (const bad of ['12', 'abc', '98765 4321x', '+', '1'.repeat(16), ''])
      assert.equal(normalizePhone(bad), null, bad);
  });

  test('identifier keys ignore case, spaces and hyphens but keep the type', () => {
    assert.equal(identifierKey('government_id', 'ab-123 4'), 'government_id:AB1234');
    assert.notEqual(identifierKey('government_id', 'X1'), identifierKey('insurance_id', 'X1'));
  });

  test('masking never reveals more than the last four characters', () => {
    assert.equal(maskTail('ABCD1234'), '****1234');
    assert.equal(maskTail('123'), '****');
    assert.ok(!maskTail('123456789012').includes('5678'));
    assert.equal(normalizeEmail('  A@B.Example '), 'a@b.example');
    assert.equal(normalizeEmail('  '), null);
  });
});

describe('date of birth and age', () => {
  test('exact: valid, future, implausible and missing', () => {
    assert.deepEqual(resolveDob({ dateOfBirth: '1990-05-12' }, TODAY).value.dobPrecision, 'exact');
    assert.deepEqual(
      codes(resolveDob({ dobPrecision: 'exact', dateOfBirth: '2027-01-01' }, TODAY)),
      ['invalid'],
    );
    assert.deepEqual(
      codes(resolveDob({ dobPrecision: 'exact', dateOfBirth: '1700-01-01' }, TODAY)),
      ['invalid'],
    );
    assert.deepEqual(codes(resolveDob({ dobPrecision: 'exact' }, TODAY)), ['required']);
    assert.deepEqual(
      codes(resolveDob({ dobPrecision: 'exact', dateOfBirth: '2020-02-30' }, TODAY)),
      ['required'],
    );
    assert.deepEqual(codes(resolveDob({}, TODAY)), ['required']);
  });

  test('age and date of birth can never be independently edited (conflicting input is refused)', () => {
    assert.deepEqual(
      codes(
        resolveDob(
          { dobPrecision: 'exact', dateOfBirth: '1990-01-01', approximateAgeYears: 42 },
          TODAY,
        ),
      ),
      ['conflict'],
    );
    assert.deepEqual(
      codes(
        resolveDob(
          { dobPrecision: 'approximate', dateOfBirth: '1990-01-01', approximateAgeYears: 42 },
          TODAY,
        ),
      ),
      ['conflict'],
    );
    assert.deepEqual(
      codes(resolveDob({ dobPrecision: 'unknown', dateOfBirth: '1990-01-01' }, TODAY)),
      ['conflict'],
    );
  });

  test('approximate age becomes an estimated date flagged approximate; unknown stores nothing', () => {
    const r = resolveDob({ dobPrecision: 'approximate', approximateAgeYears: 40 }, TODAY).value;
    assert.equal(r.dobPrecision, 'approximate');
    assert.equal(r.dateOfBirth.toISOString().slice(0, 10), '1986-10-03');
    assert.equal(describeAge(r, TODAY).years, 40);
    assert.equal(describeAge(r, TODAY).approximate, true);
    assert.match(describeAge(r, TODAY).display, /^~40 y$/);
    assert.deepEqual(resolveDob({ dobPrecision: 'unknown' }, TODAY).value, {
      dateOfBirth: null,
      dobPrecision: 'unknown',
    });
    assert.equal(describeAge({ dateOfBirth: null, dobPrecision: 'unknown' }, TODAY), null);
    assert.deepEqual(
      codes(resolveDob({ dobPrecision: 'approximate', approximateAgeYears: 200 }, TODAY)),
      ['invalid'],
    );
    assert.deepEqual(codes(resolveDob({ dobPrecision: 'approximate' }, TODAY)), ['required']);
  });

  test('age arithmetic: birthdays, leap days, month/day borrow, newborns', () => {
    assert.equal(ageOn(toUtcDate('1990-10-03'), TODAY).years, 36);
    assert.equal(ageOn(toUtcDate('1990-10-04'), TODAY).years, 35);
    assert.deepEqual(
      (({ years, months, days }) => ({ years, months, days }))(
        ageOn(toUtcDate('2024-02-29'), TODAY),
      ),
      { years: 2, months: 7, days: 4 },
    );
    assert.equal(
      describeAge({ dateOfBirth: toUtcDate('2026-09-20'), dobPrecision: 'exact' }, TODAY).display,
      '13 d',
    );
    assert.equal(
      describeAge({ dateOfBirth: toUtcDate('2026-06-03'), dobPrecision: 'exact' }, TODAY).display,
      '4 m',
    );
    assert.equal(
      describeAge({ dateOfBirth: toUtcDate('2025-04-03'), dobPrecision: 'exact' }, TODAY).display,
      '1 y 6 m',
    );
    assert.equal(
      describeAge({ dateOfBirth: toUtcDate('1990-05-12'), dobPrecision: 'exact' }, TODAY).display,
      '36 y',
    );
  });
});

describe('MRN, status and scope elements', () => {
  test('MRN is prefix + padded sequence; prefix defaults to the organization code', () => {
    assert.equal(formatMrn({ seq: 7, orgCode: 'demo' }), 'DEMO-000007');
    assert.equal(
      formatMrn({ seq: 123456, prefix: 'hosp', digits: 8, separator: '' }),
      'HOSP00123456',
    );
    assert.equal(formatMrn({ seq: 1_234_567, orgCode: 'X' }), 'X-1234567', 'never truncates');
  });

  test('status lifecycle: who may move a record where; merged is terminal', () => {
    assert.equal(transitionPermission('active', 'inactive'), 'patient.update');
    assert.equal(transitionPermission('active', 'deceased'), 'patient.update');
    assert.equal(transitionPermission('active', 'archived'), 'patient.archive');
    assert.equal(transitionPermission('deceased', 'active'), 'patient.archive');
    assert.equal(transitionPermission('archived', 'active'), 'patient.archive');
    assert.equal(transitionPermission('archived', 'deceased'), null);
    for (const to of ['active', 'inactive', 'deceased', 'archived'])
      assert.equal(transitionPermission('merged', to), null);
    assert.equal(
      transitionPermission('active', 'merged'),
      null,
      'merged is reached only by the merge workflow',
    );
    assert.equal(transitionPermission('active', 'active'), null);
  });

  test('scope elements: one per association; the organization when there is none', () => {
    const org = 'a'.repeat(24);
    const f1 = 'b'.repeat(24);
    const d1 = 'c'.repeat(24);
    assert.deepEqual(patientElements({ organizationId: org, associations: [] }), [
      { organizationId: org },
    ]);
    assert.deepEqual(
      patientElements({
        organizationId: org,
        associations: [{ facilityId: f1 }, { facilityId: f1, departmentId: d1 }],
      }),
      [
        { organizationId: org, facilityId: f1 },
        { organizationId: org, facilityId: f1, departmentId: d1 },
      ],
    );
  });
});

describe('duplicate detection scoring', () => {
  const base = {
    name: { first: 'Asha', last: 'Verma' },
    dateOfBirth: '1990-05-12',
    dobPrecision: 'exact',
    gender: 'female',
    contact: {
      mobile: '+91 98765 43210',
      email: 'asha@example.test',
      address: { line1: '12 Lake Road', postalCode: '422001' },
    },
    identifiers: [],
  };
  const level = (input, cand) => scoreMatch(input, cand).level;
  const reasonCodes = (r) => r.reasons.map((x) => x.code).sort();

  test('Jaro–Winkler basics and order-insensitive names', () => {
    assert.equal(jaroWinkler('abc', 'abc'), 1);
    assert.ok(jaroWinkler('martha', 'marhta') > 0.96);
    assert.ok(jaroWinkler('abc', 'xyz') < 0.5);
    assert.equal(
      nameSimilarity({ first: 'Asha', last: 'Verma' }, { first: 'VERMA', last: 'asha' }),
      1,
    );
    assert.ok(
      nameSimilarity({ first: 'Asha', last: 'Verma' }, { first: 'Asha', last: 'Varma' }) >= 0.9,
    );
    assert.ok(
      nameSimilarity({ first: 'Asha', last: 'Verma' }, { first: 'Ravi', last: 'Kumar' }) < 0.6,
    );
    assert.equal(nameSimilarity({ first: 'Asha' }, {}), 0);
    assert.equal(
      nameSimilarity(
        { first: 'Rani', last: 'Verma' },
        { first: 'Zed', preferred: 'Rani', last: 'Verma' },
      ) > 0.9,
      true,
    );
  });

  test('identical person: strong, with every reason spelled out', () => {
    const r = scoreMatch(base, { ...base });
    assert.equal(r.level, 'strong');
    assert.deepEqual(reasonCodes(r), [
      'address_match',
      'dob_match',
      'email_match',
      'mobile_match',
      'name_match',
    ]);
    assert.equal(r.score, 30 + 25 + 30 + 25 + 10);
  });

  test('misspelt name + same mobile + same DOB is strong; same mobile + similar name + DOB typo is possible', () => {
    const typo = {
      ...base,
      name: { first: 'Asha', last: 'Varma' },
      contact: { mobile: '9876543210' },
    };
    assert.equal(level(typo, base), 'strong');
    const dobTypo = { ...typo, dateOfBirth: '1990-12-05' }; // day/month transposed
    assert.equal(level(dobTypo, base), 'possible');
  });

  test('names alone never exceed "weak"; a shared phone alone is only "weak"; a family phone with a different name is nothing', () => {
    const sameName = { name: { first: 'Asha', last: 'Verma' }, contact: {} };
    assert.equal(
      level(sameName, { ...base, contact: {}, dateOfBirth: null, dobPrecision: 'unknown' }),
      'weak',
    );
    assert.equal(level({ name: {}, contact: { mobile: '9876543210' } }, base), 'weak');
    assert.equal(
      level({ name: { first: 'Zed', last: 'Q' }, contact: { mobile: '9876543210' } }, base),
      'none',
    );
    assert.equal(levelOf(29), 'none');
    assert.equal(levelOf(30), 'weak');
    assert.equal(levelOf(50), 'possible');
    assert.equal(levelOf(75), 'strong');
  });

  test('twins (same mobile, address, DOB; different first names) are possible, never strong', () => {
    const twin = {
      ...base,
      name: { first: 'Meera', last: 'Verma' },
      contact: { ...base.contact, email: 'meera@example.test' },
    };
    const r = scoreMatch(twin, base);
    assert.equal(r.level, 'possible');
    assert.ok(!reasonCodes(r).includes('name_match'));
  });

  test('conflicting DOB or gender reduce the score; unknown or approximate DOBs are not held against a match', () => {
    const different = { ...base, dateOfBirth: '1975-01-30' };
    assert.ok(reasonCodes(scoreMatch(different, base)).includes('dob_conflict'));
    assert.ok(
      reasonCodes(scoreMatch({ ...base, gender: 'male' }, base)).includes('gender_conflict'),
    );
    assert.ok(
      !reasonCodes(scoreMatch({ ...base, gender: 'unknown' }, base)).includes('gender_conflict'),
    );
    const approx = { ...base, dobPrecision: 'approximate', dateOfBirth: '1989-01-01' };
    assert.ok(reasonCodes(scoreMatch(approx, base)).includes('dob_year_match') === false);
    const approxSameYear = { ...base, dobPrecision: 'approximate', dateOfBirth: '1990-01-01' };
    assert.ok(reasonCodes(scoreMatch(approxSameYear, base)).includes('dob_year_match'));
    assert.equal(scoreMatch({ name: { first: 'A' } }, { name: { first: 'B' } }).score, 0);
  });

  test('non-unique shared identifiers add points; unique ones are a hard conflict handled elsewhere', () => {
    const withIns = {
      ...base,
      identifiers: [{ key: 'insurance_id:POL1', unique: false, status: 'active' }],
    };
    assert.ok(reasonCodes(scoreMatch(withIns, withIns)).includes('identifier_match'));
    const withGov = {
      ...base,
      identifiers: [{ key: 'government_id:G1', unique: true, status: 'active' }],
    };
    assert.ok(!reasonCodes(scoreMatch(withGov, withGov)).includes('identifier_match'));
    const inactive = {
      ...base,
      identifiers: [{ key: 'insurance_id:POL1', unique: false, status: 'inactive' }],
    };
    assert.ok(!reasonCodes(scoreMatch(inactive, inactive)).includes('identifier_match'));
  });

  test('scoring is deterministic and symmetric in the signals that matter', () => {
    const b = { ...base, name: { first: 'Asha', last: 'Varma' } };
    assert.deepEqual(scoreMatch(base, b), scoreMatch(base, b));
    assert.equal(scoreMatch(base, b).score, scoreMatch(b, base).score);
  });
});
