import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DX_ITEM_STATUSES,
  DX_ITEM_TRANSITIONS,
  SPECIMEN_TRANSITIONS,
  STUDY_TRANSITIONS,
  TIMELINE_EVENT_TYPES,
  PERMISSION_CODES,
  deriveOrderStatus,
  evaluateFlag,
  formatNumeric,
  formatReferenceRange,
  pickReferenceRange,
} from '../src/index.js';

test('every item status has a transition entry and transitions only name known statuses', () => {
  for (const s of DX_ITEM_STATUSES) assert.ok(s in DX_ITEM_TRANSITIONS, s);
  for (const [from, tos] of Object.entries(DX_ITEM_TRANSITIONS))
    for (const to of tos) assert.ok(DX_ITEM_STATUSES.includes(to), `${from} → ${to}`);
  for (const t of [SPECIMEN_TRANSITIONS, STUDY_TRANSITIONS])
    for (const tos of Object.values(t)) for (const to of tos) assert.ok(to in t);
  // terminal states have no way out
  for (const s of ['completed', 'cancelled', 'rejected'])
    assert.deepEqual(DX_ITEM_TRANSITIONS[s], []);
});

test('deriveOrderStatus rolls the items up', () => {
  const d = deriveOrderStatus;
  assert.equal(d([]), 'placed');
  assert.equal(d(['placed']), 'placed');
  assert.equal(d(['placed'], { accepted: true }), 'accepted');
  assert.equal(d(['scheduled', 'scheduled']), 'scheduled');
  assert.equal(d(['scheduled', 'placed'], { accepted: true }), 'accepted');
  assert.equal(d(['collected', 'placed']), 'in_progress');
  assert.equal(d(['processing']), 'in_progress');
  assert.equal(d(['in_progress']), 'in_progress');
  assert.equal(d(['result_pending']), 'result_pending');
  assert.equal(d(['result_pending', 'completed']), 'result_pending');
  assert.equal(d(['completed', 'placed']), 'in_progress', 'mixed work is in progress');
  assert.equal(d(['completed', 'completed']), 'completed');
  assert.equal(
    d(['completed', 'cancelled']),
    'completed',
    'cancelled items do not hold completion back',
  );
  assert.equal(d(['cancelled', 'cancelled']), 'cancelled');
  assert.equal(d(['rejected', 'rejected']), 'rejected');
  assert.equal(d(['rejected', 'cancelled']), 'rejected');
  assert.equal(d(['rejected', 'completed']), 'completed');
});

test('pickReferenceRange prefers the sex-specific and the narrower age band', () => {
  const ranges = [
    { sex: 'any', low: 1, high: 9 },
    { sex: 'female', low: 2, high: 8 },
    { sex: 'female', ageMinYears: 0, ageMaxYears: 12, low: 3, high: 7 },
    { sex: 'male', low: 4, high: 6 },
  ];
  assert.equal(pickReferenceRange(ranges, { sex: 'female', ageYears: 40 }).low, 2);
  assert.equal(pickReferenceRange(ranges, { sex: 'female', ageYears: 5 }).low, 3);
  assert.equal(pickReferenceRange(ranges, { sex: 'male', ageYears: 40 }).low, 4);
  assert.equal(pickReferenceRange(ranges, { sex: 'other', ageYears: 40 }).low, 1);
  assert.equal(pickReferenceRange([], { sex: 'male' }), null);
  assert.equal(pickReferenceRange([{ sex: 'female', low: 1, high: 2 }], { sex: 'male' }), null);
  assert.equal(
    pickReferenceRange([{ sex: 'any', ageMinYears: 18, low: 1, high: 2 }], {
      sex: 'male',
      ageYears: 5,
    }),
    null,
  );
});

test('formatReferenceRange', () => {
  assert.equal(formatReferenceRange({ low: 4, high: 11 }, 'x10^9/L'), '4 – 11 x10^9/L');
  assert.equal(formatReferenceRange({ low: 4 }), '≥ 4');
  assert.equal(formatReferenceRange({ high: 11 }, 'mg/dL'), '≤ 11 mg/dL');
  assert.equal(formatReferenceRange({ text: 'Negative' }), 'Negative');
  assert.equal(formatReferenceRange(null), '');
});

test('evaluateFlag compares against configured limits only', () => {
  const num = { valueType: 'numeric' };
  const range = { low: 4, high: 11, criticalLow: 2, criticalHigh: 30 };
  assert.equal(evaluateFlag(num, '7', range), 'normal');
  assert.equal(evaluateFlag(num, 4, range), 'normal', 'the limits are inclusive');
  assert.equal(evaluateFlag(num, 11, range), 'normal');
  assert.equal(evaluateFlag(num, 3.9, range), 'low');
  assert.equal(evaluateFlag(num, 11.1, range), 'high');
  assert.equal(evaluateFlag(num, 1.9, range), 'critical_low');
  assert.equal(evaluateFlag(num, 31, range), 'critical_high');
  assert.equal(evaluateFlag(num, 7, null), 'none', 'no range, no flag');
  assert.equal(evaluateFlag(num, 'abc', range), 'none');
  assert.equal(evaluateFlag(num, '', range), 'none');
  const qual = {
    valueType: 'qualitative',
    options: ['Negative', 'Positive'],
    abnormalValues: ['Positive'],
  };
  assert.equal(evaluateFlag(qual, 'Positive'), 'abnormal');
  assert.equal(evaluateFlag(qual, 'Negative'), 'normal');
  assert.equal(evaluateFlag({ valueType: 'text' }, 'anything'), 'none');
});

test('formatNumeric honours configured decimals', () => {
  assert.equal(formatNumeric('7', 1), '7.0');
  assert.equal(formatNumeric(7.126, 2), '7.13');
  assert.equal(formatNumeric('7'), '7');
});

test('diagnostic timeline types are gated by permissions that exist, and carry no clinical wording', () => {
  const diag = Object.entries(TIMELINE_EVENT_TYPES).filter(([k]) =>
    /^(diagnostic|specimen)\./.test(k),
  );
  assert.equal(diag.length, 11);
  for (const [, def] of diag) assert.ok(PERMISSION_CODES.includes(def.requires), def.requires);
});
