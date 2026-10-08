import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers/harness.js';
import { auditRows } from '../helpers/world.js';
import { API, buildClinicalWorld, codes } from '../helpers/clinical-world.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { PatientTimelineEvent } from '../../src/modules/patients/patient-timeline.model.js';
import { Prescription } from '../../src/modules/clinical/clinical.models.js';
import { Encounter } from '../../src/modules/encounters/encounter.model.js';
import { QueueEntry } from '../../src/modules/opd/queue.model.js';

let app;
let w;
let c;
let ids;

before(async () => {
  app = await startTestApp();
  w = await buildClinicalWorld(app);
  c = w.clients;
  ids = w.ids;
  await w.schedule('cardio');
  await w.schedule('cardio2');
});
after(() => app.stop());

/** A walk-in assigned to `provider`, optionally already in consultation. */
async function visit({ provider = 'cardio', start = true } = {}) {
  const patient = await w.patientAtMain();
  const providerId = String(w.users[provider]._id);
  if (start) {
    // one consultation at a time per provider is a product rule: release the previous visit (test housekeeping)
    await Encounter.updateMany(
      { providerId, status: 'in_consultation' },
      { $set: { status: 'completed', isOpen: false } },
    );
    await QueueEntry.updateMany(
      { providerId, status: 'in_consultation' },
      { $set: { status: 'completed' } },
    );
  }
  const reg = await c.front.post(`${API}/opd/walk-in`, {
    patientId: patient.id,
    facilityId: ids.mainA,
    departmentId: ids.cardA,
    providerId,
    reason: 'Routine check',
  });
  assert.equal(reg.status, 201, reg.text);
  const encounterId = reg.body.data.encounter.id;
  if (start) {
    const s = await c[provider].post(`${API}/encounters/${encounterId}/start`);
    assert.equal(s.status, 200, s.text);
  }
  return { patient, encounterId, provider, client: c[provider] };
}
const url = (v, sub) => `${API}/encounters/${v.encounterId}/${sub}`;

describe('consultation document', () => {
  test('structured sections save with a revision; a stale save is refused, never merged silently', async () => {
    const v = await visit();
    const first = await v.client.get(url(v, 'consultation'));
    assert.equal(first.status, 200);
    assert.equal(first.body.data.revision, 0);
    assert.equal(first.body.data.editable, true);
    const save = await v.client.put(url(v, 'consultation'), {
      revision: 0,
      sections: { chiefComplaint: 'Headache for two days', examination: 'No focal deficit' },
      followUp: { date: '2030-01-15', instructions: 'Review if worse' },
    });
    assert.equal(save.status, 200, save.text);
    assert.equal(save.body.data.revision, 1);
    assert.equal(save.body.data.sections.chiefComplaint, 'Headache for two days');
    assert.equal(save.body.data.sections.assessment, '');
    assert.equal(save.body.data.followUp.date, '2030-01-15');
    const stale = await v.client.put(url(v, 'consultation'), {
      revision: 0,
      sections: { plan: 'Overwrite attempt' },
    });
    assert.equal(stale.status, 409);
    assert.ok(codes(stale).includes('stale_revision'));
    const still = (await v.client.get(url(v, 'consultation'))).body.data;
    assert.equal(still.sections.plan, '', 'the stale write changed nothing');
    // clearing a section
    const clear = await v.client.put(url(v, 'consultation'), {
      revision: 1,
      sections: { examination: '' },
    });
    assert.equal(clear.body.data.sections.examination, '');
    assert.equal(
      clear.body.data.sections.chiefComplaint,
      'Headache for two days',
      'untouched sections survive',
    );
  });

  test('two simultaneous saves of the same revision: one wins, one gets stale_revision', async () => {
    const v = await visit();
    const rs = await Promise.all([
      v.client.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'Plan A' } }),
      v.client.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'Plan B' } }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await v.client.get(url(v, 'consultation'))).body.data.revision, 1);
  });

  test('validation, authorship and audit hygiene', async () => {
    const v = await visit();
    assert.equal(
      (
        await v.client.put(url(v, 'consultation'), {
          revision: 0,
          sections: { chiefComplaint: 'x'.repeat(501) },
        })
      ).status,
      422,
    );
    assert.equal(
      (await v.client.put(url(v, 'consultation'), { revision: 0, sections: { secret: 'x' } }))
        .status,
      422,
    );
    assert.equal((await v.client.put(url(v, 'consultation'), { revision: 0 })).status, 422);
    // a colleague in the same department may read but never write into somebody else's consultation
    assert.equal((await c.cardio2.get(url(v, 'consultation'))).status, 200);
    assert.equal((await c.cardio2.get(url(v, 'consultation'))).body.data.editable, false);
    assert.equal(
      (await c.cardio2.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'x' } }))
        .status,
      403,
    );
    // not for a doctor of another department, nurse, reception, another tenant
    assert.equal((await c.docGen.get(url(v, 'consultation'))).status, 404);
    assert.equal((await c.docB.get(url(v, 'consultation'))).status, 404);
    assert.equal((await c.nurse.get(url(v, 'consultation'))).status, 403);
    assert.equal((await c.front.get(url(v, 'consultation'))).status, 403);
    await v.client.put(url(v, 'consultation'), {
      revision: 0,
      autosave: true,
      sections: { plan: 'Distinctive-clinical-phrase' },
    });
    const rows = await auditRows('CONSULTATION_SAVED', v.encounterId);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].metadata.sections, ['plan']);
    assert.equal(rows[0].metadata.autosave, true);
    assert.equal(
      JSON.stringify(rows[0]).includes('Distinctive-clinical-phrase'),
      false,
      'clinical text never enters the audit trail',
    );
  });

  test('not editable before the consultation starts', async () => {
    const v = await visit({ start: false });
    const res = await v.client.put(url(v, 'consultation'), {
      revision: 0,
      sections: { plan: 'x' },
    });
    assert.equal(res.status, 409);
    assert.ok(codes(res).includes('not_in_consultation'));
  });
});

describe('vitals', () => {
  const good = {
    temperatureC: 37.2,
    heartRate: 78,
    respiratoryRate: 16,
    systolic: 120,
    diastolic: 80,
    spo2: 98,
    heightCm: 170,
    weightKg: 68.5,
    painScore: 2,
  };

  test('a nurse records triage vitals before the consultation; BMI is computed; the set is immutable', async () => {
    const v = await visit({ start: false });
    const res = await c.nurse.post(url(v, 'vitals'), good);
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.bmi, 23.7);
    assert.equal(res.body.data.recordedBy.id, String(w.users.nurse._id));
    assert.equal(res.body.data.status, 'active');
    const list = await c.nurse.get(url(v, 'vitals'));
    assert.equal(list.body.data.items.length, 1);
    const row = (await auditRows('VITALS_RECORDED', res.body.data.id))[0];
    assert.ok(row.metadata.fields.includes('heartRate'));
    assert.equal(JSON.stringify(row).includes('78'), false, 'values are not audited');
    assert.ok(
      (await PatientTimelineEvent.find({ patientId: v.patient.id, type: 'vitals.recorded' }))
        .length === 1,
    );
    // the doctor sees the nurse's set once the consultation starts
    await c.cardio.post(url(v, '').replace(/\/$/, '') + '/start');
    assert.equal((await c.cardio.get(url(v, 'vitals'))).body.data.items.length, 1);
  });

  test('implausible values, half a blood pressure and empty sets are rejected with field errors', async () => {
    const v = await visit();
    const cases = [
      [{ heartRate: 720 }, 'heartRate'],
      [{ temperatureC: 12 }, 'temperatureC'],
      [{ spo2: 101 }, 'spo2'],
      [{ painScore: 11 }, 'painScore'],
      [{ weightKg: -3 }, 'weightKg'],
      [{ heartRate: 72.5 }, 'heartRate'],
      [{ systolic: 120 }, 'diastolic'],
      [{ systolic: 80, diastolic: 120 }, 'systolic'],
      [{}, ''],
      [{ note: 'only a note' }, ''],
    ];
    for (const [body, path] of cases) {
      const res = await c.nurse.post(url(v, 'vitals'), body);
      assert.equal(res.status, 422, JSON.stringify(body));
      if (path)
        assert.ok(
          res.body.error.details.some((d) => d.path === path),
          `${JSON.stringify(body)} → ${path}`,
        );
    }
    assert.equal(
      (await c.nurse.post(url(v, 'vitals'), { heartRate: 80, mood: 'ok' })).status,
      422,
      'unknown field',
    );
  });

  test('a wrong entry is voided with a reason, never edited; only the recorder or the treating doctor may void', async () => {
    const v = await visit();
    const set = (await c.nurse.post(url(v, 'vitals'), { heartRate: 90 })).body.data;
    assert.equal(
      (await c.nurse.post(`${API}/clinical/vitals/${set.id}/void`, { reason: 'x' })).status,
      422,
    );
    assert.equal(
      (await c.front.post(`${API}/clinical/vitals/${set.id}/void`, { reason: 'Wrong patient' }))
        .status,
      403,
    );
    const voided = await c.nurse.post(`${API}/clinical/vitals/${set.id}/void`, {
      reason: 'Wrong patient',
    });
    assert.equal(voided.status, 200, voided.text);
    assert.equal(voided.body.data.status, 'entered_in_error');
    assert.equal(voided.body.data.heartRate, 90, 'the original value stays on record');
    assert.equal(
      (await c.nurse.post(`${API}/clinical/vitals/${set.id}/void`, { reason: 'Again please' }))
        .status,
      409,
    );
    const other = (await c.nurse.post(url(v, 'vitals'), { heartRate: 95 })).body.data;
    assert.equal(
      (
        await c.cardio.post(`${API}/clinical/vitals/${other.id}/void`, {
          reason: 'Doctor correction',
        })
      ).status,
      200,
    );
    assert.equal((await AuditLog.countDocuments({ event: 'VITALS_VOIDED' })) >= 2, true);
  });

  test('trend across visits is scoped; closed visits accept no new vitals; other departments cannot record', async () => {
    const v = await visit();
    await c.nurse.post(url(v, 'vitals'), { heartRate: 70, weightKg: 70 });
    await c.nurse.post(url(v, 'vitals'), { heartRate: 74, weightKg: 70.5 });
    const trend = await c.cardio.get(`${API}/clinical/patients/${v.patient.id}/vitals?limit=5`);
    assert.equal(trend.status, 200);
    assert.equal(trend.body.data.items.length, 2);
    assert.ok(
      new Date(trend.body.data.items[0].recordedAt) <=
        new Date(trend.body.data.items[1].recordedAt),
      'oldest first for charts',
    );
    assert.equal(
      (await c.docGen.get(`${API}/clinical/patients/${v.patient.id}/vitals`)).body.data.items
        .length,
      0,
    );
    assert.equal(
      (await c.front.get(`${API}/clinical/patients/${v.patient.id}/vitals`)).status,
      403,
    );
    assert.equal((await c.docGen.post(url(v, 'vitals'), { heartRate: 70 })).status, 404);
    await c.cardio.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'x' } });
    await c.cardio.post(url(v, 'complete'), {});
    const late = await c.nurse.post(url(v, 'vitals'), { heartRate: 70 });
    assert.equal(late.status, 409);
    assert.ok(codes(late).includes('wrong_visit_state'));
  });
});

describe('diagnoses', () => {
  test('free text with optional coding; at most one active primary even under a race; text never audited', async () => {
    const v = await visit();
    const a = await v.client.post(url(v, 'diagnoses'), {
      text: 'Tension-type headache',
      rank: 'primary',
      type: 'provisional',
      coding: { system: 'icd10', code: 'G44.2' },
    });
    assert.equal(a.status, 201, a.text);
    assert.equal(a.body.data.coding.code, 'G44.2');
    const dup = await v.client.post(url(v, 'diagnoses'), {
      text: 'Another primary',
      rank: 'primary',
    });
    assert.equal(dup.status, 409);
    assert.ok(codes(dup).includes('primary_exists'));
    const sec = await v.client.post(url(v, 'diagnoses'), {
      text: 'Dehydration',
      rank: 'secondary',
    });
    assert.equal(sec.status, 201);
    const row = (await auditRows('DIAGNOSIS_RECORDED', a.body.data.id))[0];
    assert.equal(JSON.stringify(row).includes('headache'), false);
    assert.equal(row.metadata.coded, true);
    // race
    const v2 = await visit();
    const rs = await Promise.all([
      v2.client.post(url(v2, 'diagnoses'), { text: 'Race one', rank: 'primary' }),
      v2.client.post(url(v2, 'diagnoses'), { text: 'Race two', rank: 'primary' }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  });

  test('update during the consultation; void with a reason; frozen after completion; authorship and scope enforced', async () => {
    const v = await visit();
    const d = (await v.client.post(url(v, 'diagnoses'), { text: 'Gastritis', rank: 'secondary' }))
      .body.data;
    const upd = await v.client.patch(`${API}/clinical/diagnoses/${d.id}`, {
      type: 'confirmed',
      rank: 'primary',
    });
    assert.equal(upd.status, 200, upd.text);
    assert.equal(upd.body.data.rank, 'primary');
    assert.equal(
      (await c.cardio2.patch(`${API}/clinical/diagnoses/${d.id}`, { text: 'Hijack' })).status,
      403,
    );
    assert.equal(
      (await c.docGen.patch(`${API}/clinical/diagnoses/${d.id}`, { text: 'Hijack' })).status,
      404,
    );
    assert.equal((await c.nurse.post(url(v, 'diagnoses'), { text: 'Nurse dx' })).status, 403);
    assert.equal(
      (await v.client.patch(`${API}/clinical/diagnoses/${d.id}`, { status: 'active' })).status,
      422,
    );
    await v.client.put(url(v, 'consultation'), { revision: 0, sections: { assessment: 'ok' } });
    await v.client.post(url(v, 'complete'), {});
    assert.equal(
      (await v.client.patch(`${API}/clinical/diagnoses/${d.id}`, { text: 'After the fact' }))
        .status,
      409,
    );
    assert.equal(
      (await v.client.post(url(v, 'diagnoses'), { text: 'Late diagnosis' })).status,
      409,
    );
    const voided = await v.client.post(`${API}/clinical/diagnoses/${d.id}/void`, {
      reason: 'Entered on wrong chart',
    });
    assert.equal(voided.status, 200);
    assert.equal(voided.body.data.status, 'entered_in_error');
    assert.equal(voided.body.data.text, 'Gastritis', 'kept on record');
    assert.equal(
      (await v.client.post(`${API}/clinical/diagnoses/${d.id}/void`, { reason: 'Again again' }))
        .status,
      409,
    );
  });
});

describe('clinical notes', () => {
  test('draft → edit (revision) → finalize → amend with a reason; the replaced text is kept', async () => {
    const v = await visit();
    const n = await v.client.post(url(v, 'notes'), {
      type: 'progress',
      title: 'Course',
      content: 'First version',
    });
    assert.equal(n.status, 201, n.text);
    assert.equal(n.body.data.status, 'draft');
    // another doctor cannot even see the draft
    assert.equal((await c.cardio2.get(url(v, 'notes'))).body.data.items.length, 0);
    const edit = await v.client.patch(`${API}/clinical/notes/${n.body.data.id}`, {
      revision: 0,
      content: 'Second version',
    });
    assert.equal(edit.status, 200);
    assert.equal(
      (
        await v.client.patch(`${API}/clinical/notes/${n.body.data.id}`, {
          revision: 0,
          content: 'stale',
        })
      ).status,
      409,
    );
    const fin = await v.client.post(`${API}/clinical/notes/${n.body.data.id}/finalize`, {
      revision: 1,
    });
    assert.equal(fin.status, 200);
    assert.equal(fin.body.data.status, 'final');
    const locked = await v.client.patch(`${API}/clinical/notes/${n.body.data.id}`, {
      revision: 2,
      content: 'Silent edit',
    });
    assert.equal(locked.status, 409);
    assert.ok(codes(locked).includes('note_final'));
    assert.equal(
      (
        await v.client.post(`${API}/clinical/notes/${n.body.data.id}/amend`, {
          revision: 2,
          content: 'Third',
        })
      ).status,
      422,
      'a reason is required',
    );
    const amend = await v.client.post(`${API}/clinical/notes/${n.body.data.id}/amend`, {
      revision: 2,
      content: 'Third version',
      reason: 'Corrected dosage',
    });
    assert.equal(amend.status, 200, amend.text);
    assert.equal(amend.body.data.content, 'Third version');
    assert.equal(amend.body.data.amendments.length, 1);
    assert.equal(amend.body.data.amendments[0].previousContent, 'Second version');
    assert.equal(amend.body.data.amendments[0].reason, 'Corrected dosage');
    // colleagues see the final note but cannot amend it
    assert.equal((await c.cardio2.get(url(v, 'notes'))).body.data.items.length, 1);
    assert.equal(
      (
        await c.cardio2.post(`${API}/clinical/notes/${n.body.data.id}/amend`, {
          revision: 3,
          content: 'Hijack',
          reason: 'Not mine',
        })
      ).status,
      403,
    );
    assert.equal((await auditRows('CLINICAL_NOTE_AMENDED', n.body.data.id)).length, 1);
    assert.equal(
      JSON.stringify(await auditRows('CLINICAL_NOTE_AMENDED', n.body.data.id)).includes(
        'Third version',
      ),
      false,
    );
    assert.ok(
      (await PatientTimelineEvent.find({ patientId: v.patient.id, type: 'clinical_note.added' }))
        .length === 1,
    );
  });

  test('an addendum may be added after the visit is completed; a progress note may not', async () => {
    const v = await visit();
    await v.client.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'p' } });
    await v.client.post(url(v, 'complete'), {});
    assert.equal(
      (await v.client.post(url(v, 'notes'), { type: 'progress', content: 'late' })).status,
      409,
    );
    const add = await v.client.post(url(v, 'notes'), {
      type: 'addendum',
      content: 'Lab result reviewed',
    });
    assert.equal(add.status, 201);
    assert.equal(add.body.data.status, 'final', 'addenda are signed on creation');
    assert.equal(
      (await v.client.post(url(v, 'notes'), { type: 'nursing', content: 'x' })).status,
      422,
    );
  });
});

describe('prescriptions (foundation)', () => {
  const item = {
    medicationName: 'Paracetamol 500 mg tablet',
    dosage: '500 mg',
    route: 'oral',
    frequency: 'Three times a day',
    duration: { value: 5, unit: 'days' },
    quantity: 15,
    instructions: 'After food',
  };

  test('one draft per visit (even under a race); revision-checked edits; issue freezes it; cancel needs a reason', async () => {
    const v = await visit();
    const created = await v.client.post(url(v, 'prescriptions'), { items: [item] });
    assert.equal(created.status, 201, created.text);
    const rx = created.body.data;
    assert.match(rx.number, /^RX-\d{6}$/);
    assert.equal(rx.status, 'draft');
    const dup = await v.client.post(url(v, 'prescriptions'), {});
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.details[0].prescriptionId, rx.id);
    const upd = await v.client.patch(`${API}/clinical/prescriptions/${rx.id}`, {
      revision: 0,
      items: [
        item,
        { ...item, medicationName: 'Omeprazole 20 mg capsule', frequency: 'Once daily' },
      ],
      notes: 'Review in a week',
    });
    assert.equal(upd.status, 200, upd.text);
    assert.equal(upd.body.data.items.length, 2);
    assert.equal(
      (
        await v.client.patch(`${API}/clinical/prescriptions/${rx.id}`, {
          revision: 0,
          items: [item],
        })
      ).status,
      409,
      'stale',
    );
    assert.equal(
      (await v.client.post(`${API}/clinical/prescriptions/${rx.id}/issue`, { revision: 0 })).status,
      409,
      'stale revision cannot issue',
    );
    const issued = await v.client.post(`${API}/clinical/prescriptions/${rx.id}/issue`, {
      revision: 1,
    });
    assert.equal(issued.status, 200, issued.text);
    assert.equal(issued.body.data.status, 'issued');
    assert.equal(
      (
        await v.client.patch(`${API}/clinical/prescriptions/${rx.id}`, {
          revision: 2,
          notes: 'edit after issue',
        })
      ).status,
      409,
    );
    assert.equal(
      (await v.client.post(`${API}/clinical/prescriptions/${rx.id}/cancel`, {})).status,
      422,
      'reason required for an issued one',
    );
    const cancelled = await v.client.post(`${API}/clinical/prescriptions/${rx.id}/cancel`, {
      reason: 'Prescribed to the wrong patient',
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.status, 'cancelled');
    assert.ok(
      (await PatientTimelineEvent.find({ patientId: v.patient.id, type: 'prescription.issued' }))
        .length === 1,
    );
    const rows = JSON.stringify(await AuditLog.find({ 'target.id': rx.id }).lean());
    assert.equal(
      rows.includes('Paracetamol'),
      false,
      'medication names never enter the audit trail',
    );
    // race: two creates on a fresh visit
    const v2 = await visit();
    const rs = await Promise.all([
      v2.client.post(url(v2, 'prescriptions'), {}),
      v2.client.post(url(v2, 'prescriptions'), {}),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
    assert.equal(
      await Prescription.countDocuments({ encounterId: v2.encounterId, status: 'draft' }),
      1,
    );
  });

  test('validation: required fields, route vocabulary, bounds; empty prescription cannot be issued', async () => {
    const v = await visit();
    for (const bad of [
      { ...item, medicationName: '' },
      { ...item, dosage: '' },
      { ...item, frequency: '' },
      { ...item, route: 'carrier-pigeon' },
      { ...item, quantity: 0 },
      { ...item, duration: { value: 0, unit: 'days' } },
      { ...item, duration: { value: 5, unit: 'fortnights' } },
      { ...item, extra: 'x' },
    ])
      assert.equal(
        (await v.client.post(url(v, 'prescriptions'), { items: [bad] })).status,
        422,
        JSON.stringify(bad),
      );
    assert.equal(
      (
        await v.client.post(url(v, 'prescriptions'), {
          items: Array.from({ length: 31 }, () => item),
        })
      ).status,
      422,
    );
    const rx = (await v.client.post(url(v, 'prescriptions'), {})).body.data;
    const empty = await v.client.post(`${API}/clinical/prescriptions/${rx.id}/issue`, {
      revision: 0,
    });
    assert.equal(empty.status, 422);
  });

  test('a draft with medications blocks completion unless discarded; roles are separated', async () => {
    const v = await visit();
    await v.client.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'x' } });
    const rx = (await v.client.post(url(v, 'prescriptions'), { items: [item] })).body.data;
    const blocked = await v.client.post(url(v, 'complete'), {});
    assert.equal(blocked.status, 409);
    assert.ok(codes(blocked).includes('draft_prescription'));
    // nurse may read prescriptions (prescription.read) but never write; reception has no access
    assert.equal((await c.nurse.get(url(v, 'prescriptions'))).status, 200);
    assert.equal((await c.nurse.post(url(v, 'prescriptions'), {})).status, 403);
    assert.equal((await c.front.get(url(v, 'prescriptions'))).status, 403);
    assert.equal(
      (await c.cardio2.patch(`${API}/clinical/prescriptions/${rx.id}`, { revision: 0, notes: 'x' }))
        .status,
      403,
    );
    const detail = await c.nurse.get(`${API}/clinical/prescriptions/${rx.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.patient.mrn, v.patient.mrn);
    assert.ok(detail.body.data.facility.name);
    const done = await v.client.post(url(v, 'complete'), { discardDrafts: true });
    assert.equal(done.status, 200, done.text);
    assert.equal((await Prescription.findById(rx.id)).status, 'cancelled');
  });
});

describe('clinical orders (foundation)', () => {
  test('create, list, cancel by the orderer; audit and timeline carry the type, not the description', async () => {
    const v = await visit();
    // Phase 4: laboratory and radiology are ordered from the diagnostics catalog; the generic endpoint keeps the rest.
    const labRefused = await v.client.post(url(v, 'orders'), {
      type: 'procedure',
      description: 'Dressing',
    });
    assert.equal(labRefused.status, 422);
    const o = await v.client.post(url(v, 'orders'), {
      type: 'procedure',
      description: 'Wound dressing change',
      priority: 'urgent',
    });
    assert.equal(o.status, 201, o.text);
    assert.match(o.body.data.number, /^ORD-\d{6}$/);
    assert.equal(o.body.data.status, 'requested');
    assert.equal(
      (await v.client.post(url(v, 'orders'), { type: 'dentistry', description: 'x' })).status,
      422,
    );
    assert.equal(
      (await c.nurse.post(url(v, 'orders'), { type: 'procedure', description: 'x1' })).status,
      403,
    );
    assert.equal((await v.client.get(url(v, 'orders'))).body.data.items.length, 1);
    assert.equal(
      (
        await c.cardio2.post(`${API}/clinical/orders/${o.body.data.id}/cancel`, {
          reason: 'Not mine',
        })
      ).status,
      403,
    );
    const cancelled = await v.client.post(`${API}/clinical/orders/${o.body.data.id}/cancel`, {
      reason: 'Ordered in error',
    });
    assert.equal(cancelled.status, 200);
    assert.equal(
      (
        await v.client.post(`${API}/clinical/orders/${o.body.data.id}/cancel`, {
          reason: 'Again again',
        })
      ).status,
      409,
    );
    const rows = JSON.stringify(await AuditLog.find({ 'target.id': o.body.data.id }).lean());
    assert.equal(rows.includes('dressing change'), false);
    assert.ok(rows.includes('"procedure"'));
    const tl = await PatientTimelineEvent.find({
      patientId: v.patient.id,
      type: 'clinical_order.requested',
    }).lean();
    assert.equal(tl.length, 1);
    assert.equal(tl[0].summary.includes('dressing'), false);
  });
});

describe('completion, freezing and the clinical summary', () => {
  test('a completed visit is frozen except addenda and voids; the timeline tells the whole story', async () => {
    const v = await visit();
    await c.nurse.post(url(v, 'vitals'), { heartRate: 80 });
    await v.client.put(url(v, 'consultation'), {
      revision: 0,
      sections: { chiefComplaint: 'Fever', plan: 'Fluids' },
    });
    await v.client.post(url(v, 'diagnoses'), { text: 'Viral fever', rank: 'primary' });
    const rx = (
      await v.client.post(url(v, 'prescriptions'), {
        items: [{ medicationName: 'Paracetamol', dosage: '500 mg', frequency: 'TDS' }],
      })
    ).body.data;
    await v.client.post(`${API}/clinical/prescriptions/${rx.id}/issue`, { revision: 0 });
    await v.client.post(url(v, 'orders'), { type: 'procedure', description: 'Dressing' });
    const done = await v.client.post(url(v, 'complete'), {});
    assert.equal(done.status, 200, done.text);
    const frozen = await v.client.put(url(v, 'consultation'), {
      revision: 1,
      sections: { plan: 'Changed after completion' },
    });
    assert.equal(frozen.status, 409);
    for (const [sub, body] of [
      ['prescriptions', {}],
      ['orders', { type: 'procedure', description: 'late order' }],
      ['diagnoses', { text: 'late dx' }],
    ])
      assert.equal((await v.client.post(url(v, sub), body)).status, 409, sub);

    const types = (
      await PatientTimelineEvent.find({ patientId: v.patient.id }).sort({ occurredAt: 1 }).lean()
    ).map((e) => e.type);
    for (const t of [
      'opd.walk_in',
      'queue.token_issued',
      'encounter.opened',
      'encounter.started',
      'vitals.recorded',
      'diagnosis.recorded',
      'prescription.issued',
      'clinical_order.requested',
      'encounter.completed',
    ])
      assert.ok(types.includes(t), t);
    // the timeline respects permissions: reception sees operational events, never clinical ones
    const asFront = await c.front.get(`${API}/patients/${v.patient.id}/timeline?limit=50`);
    const frontTypes = asFront.body.data.map((e) => e.type);
    assert.ok(
      frontTypes.includes('encounter.completed') && frontTypes.includes('queue.token_issued'),
    );
    for (const t of [
      'vitals.recorded',
      'diagnosis.recorded',
      'prescription.issued',
      'clinical_order.requested',
    ])
      assert.equal(frontTypes.includes(t), false, `reception must not see ${t}`);
    const asDoctor = await c.cardio.get(`${API}/patients/${v.patient.id}/timeline?limit=50`);
    assert.ok(asDoctor.body.data.map((e) => e.type).includes('diagnosis.recorded'));
    // the clinical summary is section-gated
    const doc = (await c.cardio.get(`${API}/clinical/patients/${v.patient.id}/summary`)).body.data;
    assert.equal(doc.encounters.length, 1);
    assert.equal(doc.vitals.length, 1);
    assert.equal(doc.diagnoses.length, 1);
    assert.equal(doc.prescriptions.length, 1);
    assert.equal(doc.orders.length, 1);
    const nurse = (await c.nurse.get(`${API}/clinical/patients/${v.patient.id}/summary`)).body.data;
    assert.equal(nurse.vitals.length, 1);
    assert.equal(nurse.diagnoses, null);
    assert.equal(nurse.orders, null);
    const front = (await c.front.get(`${API}/clinical/patients/${v.patient.id}/summary`)).body.data;
    assert.equal(front.vitals, null);
    assert.equal(front.prescriptions, null);
    assert.equal(front.encounters.length, 1);
    assert.equal(
      (await c.docGen.get(`${API}/clinical/patients/${v.patient.id}/summary`)).status,
      404,
    );
    assert.equal(
      (await c.docB.get(`${API}/clinical/patients/${v.patient.id}/summary`)).status,
      404,
    );
  });

  test('completion is limited to the assigned provider and the in-consultation state', async () => {
    const v = await visit();
    await v.client.put(url(v, 'consultation'), { revision: 0, sections: { plan: 'p' } });
    assert.equal((await c.cardio2.post(url(v, 'complete'), {})).status, 403);
    assert.equal((await c.nurse.post(url(v, 'complete'), {})).status, 403);
    assert.equal((await c.front.post(url(v, 'complete'), {})).status, 403);
    assert.equal((await c.docGen.post(url(v, 'complete'), {})).status, 404);
    const w2 = await visit({ start: false });
    assert.equal((await w2.client.post(url(w2, 'complete'), {})).status, 409);
  });

  test('encounter list is scoped, filterable and paginated', async () => {
    await visit();
    const mine = await c.cardio.get(
      `${API}/encounters?providerId=${ids.doctor}&status=in_consultation,completed&limit=5`,
    );
    assert.equal(mine.status, 200);
    assert.ok(mine.body.data.length > 0 && mine.body.data.length <= 5);
    assert.ok(mine.body.data.every((e) => e.provider.id === ids.doctor));
    assert.equal((await c.docGen.get(`${API}/encounters?limit=50`)).body.data.length, 0);
    assert.equal((await c.docB.get(`${API}/encounters?limit=50`)).body.data.length, 0);
    assert.equal((await c.front.get(`${API}/encounters?sort=reason`)).status, 422);
  });
});
