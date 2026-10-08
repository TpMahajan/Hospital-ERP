import { AUDIT_EVENTS, MATCH_LEVELS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { between, inList, notIn, startsWithToken } from '../../core/db/query.js';
import { searchFilter } from '../../core/db/searchable.js';
import { allOf, paginate } from '../master-data/index.js';
import { Organization, Facility, Department } from '../organizations/organization.model.js';
import { Patient } from './patient.model.js';
import { nextSequence } from '../numbering/counter.model.js';
import { coversAny, holdsInFacility, uncovered } from '../rbac/delegation.js';
import {
  formatMrn,
  identifierKey,
  isoDate,
  nameKey,
  normalizeEmail,
  normalizePhone,
  patientElements,
  describeAge,
  resolveDob,
  toUtcDate,
  transitionPermission,
  squish,
} from './patient.rules.js';
import { featuresOf, scoreMatch } from './duplicate.js';
import {
  displayName,
  maskPhone,
  toPatientDto,
  toPatientListItem,
  contactDto,
  medicalDto,
} from './patient.dto.js';

const NO_EDIT = new Set(['merged', 'archived']);
const LEVEL_RANK = { none: 0, weak: 1, possible: 2, strong: 3 };
const SORT_FIELDS = {
  name: 'sortName',
  mrn: 'mrn',
  createdAt: 'createdAt',
  dateOfBirth: 'dateOfBirth',
  lastActivityAt: 'lastActivityAt',
  status: 'status',
};

const invalid = (path, message, code = 'invalid') => ({ path, message, code });

/**
 * Patient core (ADR-0019 – ADR-0021). The only module that creates or changes patient identity.
 *
 * Authorization model (ADR-0020): a patient belongs to an ORGANIZATION and is associated with facilities
 * (and optionally departments). A caller acts on a patient when their scope for the permission covers ANY of the
 * patient's association elements; list queries apply the same rule at query level (`visibilityFilter`). Records the
 * caller cannot see are 404; visible-but-forbidden actions are 403 + `ACCESS_DENIED` audit. High-risk actions
 * (archive, merge) need the permission to cover EVERY association ("whole footprint", as for users in ADR-0017).
 *
 * Audit never carries demographic values: events name the patient (id, MRN) and the FIELDS that changed.
 */
export function createPatientService({ audit, guards, settings, timeline, db, users }) {
  // ------------------------------------------------------------------ loading and authorization

  async function load(id, { session } = {}) {
    const patient = await Patient.findOne({ _id: id, deletedAt: null }).session(session ?? null);
    if (!patient) throw notFound('Patient not found');
    return patient;
  }

  const elementsOf = (patient) => patientElements(patient);

  function assertVisible(access, patient, permission = 'patient.read') {
    if (!coversAny(access, permission, elementsOf(patient))) throw notFound('Patient not found');
  }

  const facilityOf = (p) => p.registration?.facilityId ?? p.facilityIds?.[0];

  /** `whole`: the permission must cover every association (archive, merge). Otherwise any association suffices. */
  async function assertCan(access, patient, permission, { whole = false, reason } = {}) {
    const els = elementsOf(patient);
    const missing = whole
      ? uncovered(access, permission, els)
      : coversAny(access, permission, els)
        ? []
        : els;
    if (missing.length === 0) return;
    await guards.deny(
      permission,
      { organizationId: patient.organizationId, facilityId: facilityOf(patient) },
      { reason: reason ?? 'patient_outside_scope', patientId: String(patient._id) },
    );
  }

  async function loadVisible(access, id, permission = 'patient.read') {
    const patient = await load(id);
    assertVisible(access, patient, permission);
    return patient;
  }

  async function loadForWrite(access, id, permission = 'patient.update', opts) {
    const patient = await loadVisible(access, id, 'patient.read');
    await assertCan(access, patient, permission, opts);
    return patient;
  }

  function assertEditable(patient) {
    if (NO_EDIT.has(patient.status)) {
      throw conflict(
        patient.status === 'merged'
          ? 'This record was merged into another patient and can no longer be changed'
          : 'Archived records cannot be changed — restore the record first',
        {
          details: [
            { path: 'status', message: `Patient is ${patient.status}`, code: 'not_editable' },
          ],
        },
      );
    }
  }

  /** Query-level scope: the SAME rule as `coversAny`, expressed as a filter on the indexed association paths. */
  function visibilityFilter(access, permission = 'patient.read') {
    const { all, scopes } = access.scopesFor(permission);
    if (all) return {};
    if (!scopes.length) return { _id: inList([]) };
    return {
      $or: scopes.map((s) => {
        if (s.departmentIds.length)
          return { organizationId: s.organizationId, departmentIds: inList(s.departmentIds) };
        if (s.facilityIds.length)
          return { organizationId: s.organizationId, facilityIds: inList(s.facilityIds) };
        return { organizationId: s.organizationId };
      }),
    };
  }

  const auditPatient = (event, patient, { metadata, reason, session, outcome } = {}, opts = {}) =>
    audit.record(
      {
        event,
        organizationId: patient.organizationId,
        facilityId: facilityOf(patient),
        target: { type: 'Patient', id: patient._id },
        metadata: { mrn: patient.mrn, ...metadata },
        reason,
        outcome,
      },
      { ...opts, session },
    );

  async function facilityNames(patients) {
    const ids = [
      ...new Set(
        patients.flatMap((p) =>
          [
            ...(p.facilityIds ?? []),
            ...(p.registration?.facilityId ? [p.registration.facilityId] : []),
          ].map(String),
        ),
      ),
    ];
    if (!ids.length) return new Map();
    const rows = await Facility.find({ _id: inList(ids) }, { name: 1 }).lean();
    return new Map(rows.map((f) => [String(f._id), f.name]));
  }

  // ------------------------------------------------------------------ organization configuration

  async function orgConfig(organizationId) {
    const [mrn, genders, identifierTypes] = await Promise.all([
      settings.resolve(organizationId, 'patient.mrn_format'),
      settings.resolve(organizationId, 'patient.gender_options'),
      settings.resolve(organizationId, 'patient.identifier_types'),
    ]);
    return { mrn, genders, identifierTypes };
  }

  /**
   * What the registration form needs, in one call, from the server's own authority: the facilities the caller may
   * register into (their patient.create scope, active only — so roles without `facility.read` can still choose one),
   * and — once the organization is known (a facility was chosen, or the caller works in exactly one) — the controlled
   * lists in force there (genders, identifier types). The UI hard-codes none of it.
   */
  async function formOptions(access, { facilityId } = {}) {
    const { all, scopes } = access.scopesFor('patient.create');
    const scoped = all
      ? {}
      : {
          $or: scopes.map((s) => ({
            organizationId: s.organizationId,
            ...(s.facilityIds.length ? { _id: inList(s.facilityIds) } : {}),
          })),
        };
    const facilities =
      scopes.length || all
        ? await Facility.find(allOf({ deletedAt: null, status: 'active' }, scoped), {
            name: 1,
            code: 1,
            organizationId: 1,
          })
            .sort({ name: 1 })
            .limit(100)
            .lean()
        : [];
    const dto = facilities.map((f) => ({
      id: String(f._id),
      name: f.name,
      code: f.code,
      organizationId: String(f.organizationId),
    }));
    let organizationId = null;
    if (facilityId) {
      const chosen = facilities.find((f) => String(f._id) === String(facilityId));
      if (!chosen) throw notFound('Facility not found');
      organizationId = chosen.organizationId;
    } else {
      const orgs = [...new Set(facilities.map((f) => String(f.organizationId)))];
      if (orgs.length === 1) organizationId = orgs[0];
    }
    const cfg = organizationId ? await orgConfig(organizationId) : null;
    return {
      facilities: dto,
      genders: cfg?.genders ?? null,
      identifierTypes: cfg?.identifierTypes ?? null,
    };
  }

  // ------------------------------------------------------------------ input preparation

  function prepareContactInfo(contact = {}, path = 'contact') {
    const problems = [];
    const out = {};
    for (const key of ['mobile', 'alternatePhone']) {
      if (contact[key] === undefined) continue;
      if (contact[key] === null || contact[key] === '') out[key] = null;
      else {
        const n = normalizePhone(contact[key]);
        if (!n)
          problems.push(invalid(`${path}.${key}`, 'Enter a valid phone number (7–15 digits)'));
        else out[key] = n.normalized;
      }
    }
    if (contact.email !== undefined) out.email = normalizeEmail(contact.email);
    if (contact.address !== undefined) out.address = contact.address;
    return { value: out, problems };
  }

  function prepareIdentifiers(list = [], cfg) {
    const problems = [];
    const byCode = new Map(cfg.identifierTypes.map((t) => [t.code, t]));
    const seen = new Set();
    const out = list.map((i, idx) => {
      const type = byCode.get(i.type);
      if (!type)
        problems.push(invalid(`identifiers.${idx}.type`, 'Not an approved identification type'));
      const value = squish(i.value);
      if (!value)
        problems.push(invalid(`identifiers.${idx}.value`, 'Enter the identifier', 'required'));
      const key = identifierKey(i.type, value);
      if (seen.has(key))
        problems.push(invalid(`identifiers.${idx}.value`, 'Listed twice', 'duplicate'));
      seen.add(key);
      return {
        type: i.type,
        value,
        issuer: i.issuer,
        unique: Boolean(type?.unique),
        sensitive: type ? Boolean(type.sensitive) : true,
        status: 'active',
        key,
        uniqueKey: type?.unique ? key : undefined,
      };
    });
    return { value: out, problems };
  }

  async function validateRelatedPatient(access, organizationId, relatedPatientId, selfId, path) {
    if (!relatedPatientId) return;
    if (selfId && String(relatedPatientId) === String(selfId))
      throw validationError([invalid(path, 'A patient cannot be their own contact')]);
    const related = await Patient.findOne(
      { _id: relatedPatientId, organizationId, deletedAt: null },
      { organizationId: 1, associations: 1, status: 1 },
    ).lean();
    // Same answer for "does not exist" and "not yours".
    if (
      !related ||
      !coversAny(access, 'patient.read', elementsOf(related)) ||
      related.status === 'merged'
    )
      throw validationError([invalid(path, 'Related patient not found')]);
  }

  function prepareContacts(list = [], access, organizationId) {
    const problems = [];
    const out = list.map((c, idx) => {
      const phone = normalizePhone(c.phone);
      if (!phone) problems.push(invalid(`contacts.${idx}.phone`, 'Enter a valid phone number'));
      let alt;
      if (c.alternatePhone) {
        alt = normalizePhone(c.alternatePhone);
        if (!alt)
          problems.push(invalid(`contacts.${idx}.alternatePhone`, 'Enter a valid phone number'));
      }
      return {
        kind: c.kind,
        name: squish(c.name),
        relationship: c.relationship,
        phone: phone?.normalized,
        alternatePhone: alt?.normalized,
        address: c.address ?? undefined,
        priority: c.priority ?? idx + 1,
        isLegalGuardian: Boolean(c.isLegalGuardian),
        relatedPatientId: c.relatedPatientId,
        status: 'active',
      };
    });
    void access;
    void organizationId;
    return { value: out, problems };
  }

  /** Reachability: a patient must have a mobile or at least one active contact with a phone. */
  function assertReachable(contactInfo, contacts) {
    if (contactInfo?.mobile) return;
    if ((contacts ?? []).some((c) => c.status === 'active' && c.phone)) return;
    throw validationError([
      invalid(
        'contact.mobile',
        'Enter a mobile number, or add an emergency contact the hospital can call',
        'contact_required',
      ),
    ]);
  }

  async function assertGender(organizationId, gender, cfg) {
    if (!cfg.genders.some((g) => g.code === gender))
      throw validationError([invalid('gender', 'Not an allowed gender value')]);
    void organizationId;
  }

  // ------------------------------------------------------------------ duplicate detection

  const firstWord = (s) => nameKey(s).split(' ')[0] ?? '';

  /**
   * Bounded candidate retrieval (≤ 50 documents; every branch is index-backed) followed by deterministic scoring.
   * Returns visible candidates in full summary form and only COUNTS for candidates the caller may not see.
   */
  async function findDuplicates(access, organizationId, prepared, { excludeId } = {}) {
    const f = featuresOf(prepared);
    const branches = [];
    if (f.phones.size) branches.push({ 'keys.phones': inList([...f.phones]) });
    if (f.email) branches.push({ 'keys.email': f.email });
    const shared = f.identifiers.filter((i) => !i.unique).map((i) => i.key);
    if (shared.length) branches.push({ 'identifiers.key': inList(shared) });
    const first = firstWord(prepared.name?.first);
    const last = firstWord(prepared.name?.last);
    if (first && last) {
      branches.push({
        $and: [{ searchTokens: startsWithToken(first) }, { searchTokens: startsWithToken(last) }],
      });
    }
    if (f.dob) {
      const dobMatch =
        prepared.dobPrecision === 'approximate'
          ? between(
              new Date(Date.UTC(f.dob.getUTCFullYear(), 0, 1)),
              new Date(Date.UTC(f.dob.getUTCFullYear(), 11, 31)),
            )
          : f.dob;
      // Date of birth alone matches too many people; pair it with the start of a name (survives spelling errors).
      if (first.length >= 2)
        branches.push({ dateOfBirth: dobMatch, searchTokens: startsWithToken(first.slice(0, 2)) });
      if (last.length >= 2)
        branches.push({ dateOfBirth: dobMatch, searchTokens: startsWithToken(last.slice(0, 2)) });
    }
    if (!branches.length)
      return { visible: [], hidden: { count: 0, highestLevel: 'none' }, highest: 'none' };

    const filter = allOf(
      { organizationId, deletedAt: null, status: notIn(['merged']) },
      excludeId ? { _id: notIn([excludeId]) } : {},
      { $or: branches },
    );
    const pool = await Patient.find(filter).limit(50).lean();
    const scored = pool
      .map((c) => ({ c, ...scoreMatch(prepared, c) }))
      .filter((m) => m.level !== 'none')
      .sort((a, b) => b.score - a.score || String(a.c._id).localeCompare(String(b.c._id)));

    const visibleRaw = scored.filter((m) => coversAny(access, 'patient.read', elementsOf(m.c)));
    const hiddenRaw = scored.filter((m) => !visibleRaw.includes(m));
    const names = await facilityNames(visibleRaw.slice(0, 10).map((m) => m.c));
    const visible = visibleRaw.slice(0, 10).map((m) => ({
      id: String(m.c._id),
      mrn: m.c.mrn,
      displayName: displayName(m.c.name),
      dateOfBirth: isoDate(m.c.dateOfBirth),
      dobPrecision: m.c.dobPrecision,
      age: describeAge(m.c),
      gender: m.c.gender,
      mobileMasked: maskPhone(m.c.contact?.mobile),
      city: m.c.contact?.address?.city ?? null,
      status: m.c.status,
      facilities: (m.c.facilityIds ?? []).map((id) => ({
        id: String(id),
        name: names.get(String(id)) ?? null,
      })),
      level: m.level,
      score: m.score,
      reasons: m.reasons.map((r) => r.code),
    }));
    const rank = (list) =>
      list.reduce((hi, m) => (LEVEL_RANK[m.level] > LEVEL_RANK[hi] ? m.level : hi), 'none');
    const hidden = { count: hiddenRaw.length, highestLevel: rank(hiddenRaw) };
    const highest =
      LEVEL_RANK[rank(visibleRaw)] >= LEVEL_RANK[hidden.highestLevel]
        ? rank(visibleRaw)
        : hidden.highestLevel;
    return { visible, hidden, highest };
  }

  /** Active holders of a UNIQUE identifier are a hard conflict — never an override. */
  async function identifierConflicts(organizationId, identifiers, { excludeId } = {}) {
    const keys = identifiers.filter((i) => i.uniqueKey).map((i) => i.uniqueKey);
    if (!keys.length) return [];
    const holders = await Patient.find(
      allOf(
        { organizationId, deletedAt: null, uniqueKeys: inList(keys) },
        excludeId ? { _id: notIn([excludeId]) } : {},
      ),
      { uniqueKeys: 1 },
    ).lean();
    const taken = new Set(holders.flatMap((h) => h.uniqueKeys));
    return identifiers
      .map((i, index) => ({ i, index }))
      .filter(({ i }) => i.uniqueKey && taken.has(i.uniqueKey))
      .map(({ index }) => index);
  }

  const identifierInUse = (indexes) =>
    conflict('This identifier is already registered to another patient', {
      details: indexes.map((idx) => ({
        path: `identifiers.${idx}.value`,
        message: 'Already registered to another patient',
        code: 'identifier_in_use',
      })),
    });

  /** Resolve where a registration happens, from an AUTHORIZED facility/department — never from a client organization id. */
  async function resolveRegistrationTarget(access, body) {
    let facility = null;
    let department = null;
    let organizationId;
    if (body.facilityId) {
      facility = await Facility.findOne({ _id: body.facilityId, deletedAt: null }).lean();
      // "Not found" unless the caller holds patient.create somewhere inside this facility (facility- or department-level);
      // the exact placement is authorized below against the precise element.
      if (
        !facility ||
        !holdsInFacility(access, 'patient.create', facility.organizationId, facility._id)
      )
        throw notFound('Facility not found');
      organizationId = facility.organizationId;
    } else {
      const { all, scopes } = access.scopesFor('patient.create');
      if (all) throw validationError([invalid('facilityId', 'Choose the facility', 'required')]);
      const orgs = [...new Set(scopes.map((s) => s.organizationId))];
      if (orgs.length !== 1)
        throw validationError([invalid('facilityId', 'Choose the facility', 'required')]);
      organizationId = orgs[0];
      // A caller restricted to exactly one facility (and department) registers there by default.
      const only = scopes.length === 1 ? scopes[0] : null;
      if (only?.facilityIds.length === 1) {
        facility = await Facility.findOne({ _id: only.facilityIds[0], deletedAt: null }).lean();
      }
    }
    // A caller whose patient.create authority inside this facility is limited to exactly ONE department registers there.
    if (facility && !body.departmentId) {
      const { all, scopes } = access.scopesFor('patient.create');
      const here = all
        ? []
        : scopes.filter(
            (s) =>
              String(s.organizationId) === String(organizationId) &&
              (s.facilityIds.length === 0 ||
                s.facilityIds.map(String).includes(String(facility._id))),
          );
      const depts = new Set(
        here.flatMap((s) => (s.departmentIds.length ? s.departmentIds.map(String) : ['*'])),
      );
      if (here.length && depts.size === 1 && !depts.has('*'))
        body = { ...body, departmentId: [...depts][0] };
    }
    if (body.departmentId) {
      if (!facility)
        throw validationError([
          invalid('departmentId', 'A department needs its facility', 'required'),
        ]);
      department = await Department.findOne(
        { _id: body.departmentId, facilityId: facility._id, organizationId, deletedAt: null },
        { status: 1 },
      ).lean();
      if (!department || department.status !== 'active')
        throw validationError([
          invalid('departmentId', 'Unknown or inactive department in this facility'),
        ]);
    }
    if (facility && facility.status !== 'active')
      throw conflict('Facility is inactive', {
        details: [{ path: 'facilityId', message: 'Facility is inactive', code: 'inactive_parent' }],
      });
    const element = {
      organizationId,
      ...(facility ? { facilityId: facility._id } : {}),
      ...(department ? { departmentId: department._id } : {}),
    };
    if (!access.can('patient.create', element))
      await guards.deny('patient.create', element, { reason: 'registration_outside_scope' });
    const org = await Organization.findOne(
      { _id: organizationId, deletedAt: null },
      { status: 1, code: 1 },
    ).lean();
    if (!org) throw notFound('Organization not found');
    if (org.status !== 'active')
      throw conflict('Organization is inactive', {
        details: [
          { path: 'organizationId', message: 'Organization is inactive', code: 'inactive_parent' },
        ],
      });
    return { organizationId, orgCode: org.code, facility, department };
  }

  /** Normalise + validate a registration body into the shape stored and compared. Throws 422 with field paths. */
  async function prepareRegistration(access, organizationId, body, cfg) {
    const problems = [];
    await assertGender(organizationId, body.gender, cfg).catch((e) => problems.push(...e.details));
    const dob = resolveDob(body);
    if (dob.errors) problems.push(...dob.errors);
    const contact = prepareContactInfo(body.contact);
    problems.push(...contact.problems);
    const ids = prepareIdentifiers(body.identifiers, cfg);
    problems.push(...ids.problems);
    const contacts = prepareContacts(body.contacts, access, organizationId);
    problems.push(...contacts.problems);
    if (problems.length) throw validationError(problems);
    assertReachable(contact.value, contacts.value);
    for (const [idx, c] of (body.contacts ?? []).entries())
      await validateRelatedPatient(
        access,
        organizationId,
        c.relatedPatientId,
        null,
        `contacts.${idx}.relatedPatientId`,
      );
    return {
      name: {
        first: squish(body.name.first),
        middle: body.name.middle ? squish(body.name.middle) : undefined,
        last: body.name.last ? squish(body.name.last) : undefined,
        preferred: body.name.preferred ? squish(body.name.preferred) : undefined,
      },
      gender: body.gender,
      bloodGroup: body.bloodGroup ?? undefined,
      dateOfBirth: dob.value.dateOfBirth,
      dobPrecision: dob.value.dobPrecision,
      contact: contact.value,
      identifiers: ids.value,
      contacts: contacts.value,
      insurance: (body.insurance ?? []).map((i) => ({ ...i })),
    };
  }

  async function duplicateCheck(access, body) {
    const target = await resolveRegistrationTarget(access, body);
    const cfg = await orgConfig(target.organizationId);
    const prepared = await prepareRegistration(access, target.organizationId, body, cfg);
    const conflicts = await identifierConflicts(target.organizationId, prepared.identifiers);
    const dup = await findDuplicates(access, target.organizationId, prepared);
    return {
      candidates: dup.visible,
      hidden: dup.hidden,
      highestLevel: dup.highest,
      identifierConflicts: conflicts.map((index) => ({
        index,
        type: prepared.identifiers[index].type,
      })),
      blocking: conflicts.length > 0 || LEVEL_RANK[dup.highest] >= LEVEL_RANK.possible,
      thresholds: MATCH_LEVELS,
    };
  }

  // ------------------------------------------------------------------ registration

  async function register(access, body) {
    const target = await resolveRegistrationTarget(access, body);
    const { organizationId } = target;
    const cfg = await orgConfig(organizationId);
    const prepared = await prepareRegistration(access, organizationId, body, cfg);

    const taken = await identifierConflicts(organizationId, prepared.identifiers);
    if (taken.length) throw identifierInUse(taken);

    const dup = await findDuplicates(access, organizationId, prepared);
    const review = body.duplicateReview;
    if (LEVEL_RANK[dup.highest] >= LEVEL_RANK.possible) {
      if (!review?.acknowledged) {
        throw conflict('Possible duplicate patients found — review them before registering', {
          details: [
            {
              path: 'duplicateReview',
              message: 'Possible duplicate patients found',
              code: 'possible_duplicate',
              highestLevel: dup.highest,
              candidates: dup.visible,
              hidden: dup.hidden,
            },
          ],
        });
      }
      if (dup.highest === 'strong' && !(review.reason && review.reason.trim().length >= 5)) {
        throw validationError([
          invalid(
            'duplicateReview.reason',
            'Explain why this is a different person (5+ characters)',
            'required',
          ),
        ]);
      }
    }

    const associations = target.facility
      ? [
          {
            facilityId: target.facility._id,
            ...(target.department ? { departmentId: target.department._id } : {}),
            by: access.userId,
          },
        ]
      : [];
    let patient;
    try {
      patient = await db.withTransaction(async (session) => {
        const seq = await nextSequence(organizationId, 'patient_mrn', { session });
        const doc = new Patient({
          organizationId,
          mrnSeq: seq,
          mrn: formatMrn({ seq, orgCode: target.orgCode, ...cfg.mrn }),
          status: 'active',
          name: prepared.name,
          gender: prepared.gender,
          bloodGroup: prepared.bloodGroup,
          dateOfBirth: prepared.dateOfBirth,
          dobPrecision: prepared.dobPrecision,
          contact: prepared.contact,
          identifiers: prepared.identifiers.map(({ key: _k, uniqueKey: _u, ...rest }) => ({
            ...rest,
            addedBy: access.userId,
          })),
          contacts: prepared.contacts.map((c) => ({
            ...c,
            createdBy: access.userId,
            updatedBy: access.userId,
          })),
          insurance: prepared.insurance,
          associations,
          registration: {
            facilityId: target.facility?._id,
            departmentId: target.department?._id,
            by: access.userId,
            at: new Date(),
            ...(review?.acknowledged && dup.highest !== 'none'
              ? {
                  duplicateOverride: {
                    level: dup.highest === 'weak' ? 'weak' : dup.highest,
                    candidateCount: dup.visible.length,
                    hiddenCount: dup.hidden.count,
                    reason: review.reason?.slice(0, 300),
                  },
                }
              : {}),
          },
          lastActivityAt: new Date(),
          createdBy: access.userId,
          updatedBy: access.userId,
        });
        await doc.save({ session });
        await timeline.record(
          {
            organizationId,
            patientId: doc._id,
            type: 'patient.registered',
            summary: target.facility ? `Registered at ${target.facility.name}` : 'Registered',
            facilityId: target.facility?._id,
            actorUserId: access.userId,
          },
          { session },
        );
        await auditPatient(
          AUDIT_EVENTS.PATIENT_CREATED,
          doc,
          {
            metadata: {
              duplicateReview: review?.acknowledged
                ? {
                    highestLevel: dup.highest,
                    visibleCandidates: dup.visible.length,
                    hiddenCandidates: dup.hidden.count,
                  }
                : undefined,
              identifierTypes: doc.identifiers.map((i) => i.type),
              contacts: doc.contacts.length,
            },
            reason: review?.acknowledged ? review.reason : undefined,
            session,
          },
          { strict: true },
        );
        return doc;
      });
    } catch (err) {
      if (err?.code === 11000 && /uniqueKeys/.test(`${err.message}`)) {
        throw identifierInUse(
          prepared.identifiers.map((_, i) => i).filter((i) => prepared.identifiers[i].uniqueKey),
        );
      }
      throw err;
    }
    return toPatientDto(patient, { facilityNames: await facilityNames([patient]) });
  }

  // ------------------------------------------------------------------ reading

  function listFilterFromQuery(access, q) {
    const parts = [{ deletedAt: null }, visibilityFilter(access)];
    parts.push(q.status ? { status: q.status } : { status: notIn(['merged']) });
    if (q.gender) parts.push({ gender: q.gender });
    if (q.facilityId) parts.push({ facilityIds: q.facilityId });
    if (q.mrn) parts.push({ mrn: q.mrn.toUpperCase() });
    if (q.mobile) {
      const n = normalizePhone(q.mobile);
      parts.push(n ? { 'keys.phones': n.key } : { _id: inList([]) });
    }
    if (q.email) parts.push({ 'keys.email': normalizeEmail(q.email) });
    if (q.identifier)
      parts.push({ 'identifiers.key': identifierKey(q.identifierType, q.identifier) });
    if (q.dob) parts.push({ dateOfBirth: toUtcDate(q.dob) });
    if (q.registeredFrom || q.registeredTo) {
      parts.push({
        createdAt: between(
          q.registeredFrom ? toUtcDate(q.registeredFrom) : undefined,
          q.registeredTo
            ? new Date(toUtcDate(q.registeredTo).getTime() + 24 * 3600 * 1000 - 1)
            : undefined,
        ),
      });
    }
    if (q.q) {
      const text = q.q.trim();
      const phone = /^\+?[\d\s().-]{7,}$/.test(text) ? normalizePhone(text) : null;
      if (phone) parts.push({ 'keys.phones': phone.key });
      else if (text.includes('@')) parts.push({ 'keys.email': normalizeEmail(text) });
      else parts.push(searchFilter(text));
    }
    return allOf(...parts);
  }

  async function list(access, query) {
    const filter = listFilterFromQuery(access, query);
    const sort = query.sort.map(([field, dir]) => [SORT_FIELDS[field] ?? field, dir]);
    const { items, total } = await paginate(Patient, {
      filter,
      sort,
      page: query.page,
      limit: query.limit,
    });
    const names = await facilityNames(items);
    return { items: items.map((p) => toPatientListItem(p, { facilityNames: names })), total };
  }

  async function get(access, id, { audited = true } = {}) {
    const patient = await loadVisible(access, id);
    if (audited)
      await auditPatient(AUDIT_EVENTS.PATIENT_VIEWED, patient, { metadata: { via: 'staff' } });
    const dto = toPatientDto(patient, { facilityNames: await facilityNames([patient]) });
    if (patient.status === 'merged' && patient.mergedIntoPatientId) {
      const survivor = await Patient.findById(patient.mergedIntoPatientId, {
        mrn: 1,
        organizationId: 1,
        associations: 1,
      }).lean();
      dto.mergedInto =
        survivor && coversAny(access, 'patient.read', elementsOf(survivor))
          ? { id: String(survivor._id), mrn: survivor.mrn }
          : null;
    }
    // What THIS caller may do — drives the UI; the API still enforces each action.
    const els = elementsOf(patient);
    dto.capabilities = {
      canUpdate: !NO_EDIT.has(patient.status) && coversAny(access, 'patient.update', els),
      canArchive:
        patient.status !== 'merged' && uncovered(access, 'patient.archive', els).length === 0,
      canMerge:
        ['active', 'inactive'].includes(patient.status) &&
        uncovered(access, 'patient.merge', els).length === 0,
      canUploadDocuments: !NO_EDIT.has(patient.status) && coversAny(access, 'file.upload', els),
      canReadDocuments: coversAny(access, 'file.read', els),
      canDeleteDocuments: coversAny(access, 'file.delete', els),
      canLinkPortal:
        !patient.userId &&
        ['active', 'inactive'].includes(patient.status) &&
        coversAny(access, 'patient.update', els) &&
        access.can('user.create', { organizationId: patient.organizationId }),
    };
    return dto;
  }

  // ------------------------------------------------------------------ updating demographics

  async function update(access, id, patch) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const cfg = await orgConfig(patient.organizationId);
    const changed = new Set();
    const problems = [];
    const setIf = (path, value) => {
      const before = patient.get(path);
      if (String(before ?? '') !== String(value ?? '')) changed.add(path);
      patient.set(path, value ?? undefined);
    };

    for (const k of ['first', 'middle', 'last', 'preferred']) {
      if (patch.name?.[k] !== undefined) {
        if (k === 'first' && !patch.name.first)
          problems.push(invalid('name.first', 'First name is required', 'required'));
        else setIf(`name.${k}`, patch.name[k] ? squish(patch.name[k]) : undefined);
      }
    }
    if (patch.gender !== undefined) {
      if (!cfg.genders.some((g) => g.code === patch.gender))
        problems.push(invalid('gender', 'Not an allowed gender value'));
      else setIf('gender', patch.gender);
    }
    if (patch.bloodGroup !== undefined) setIf('bloodGroup', patch.bloodGroup);
    if (
      ['dobPrecision', 'dateOfBirth', 'approximateAgeYears'].some((k) => patch[k] !== undefined)
    ) {
      const dob = resolveDob(patch);
      if (dob.errors) problems.push(...dob.errors);
      else {
        if (
          isoDate(patient.dateOfBirth) !== isoDate(dob.value.dateOfBirth) ||
          patient.dobPrecision !== dob.value.dobPrecision
        )
          changed.add('dateOfBirth');
        patient.dateOfBirth = dob.value.dateOfBirth;
        patient.dobPrecision = dob.value.dobPrecision;
      }
    }
    if (patch.contact) {
      const c = prepareContactInfo(patch.contact);
      problems.push(...c.problems);
      for (const [k, v] of Object.entries(c.value)) {
        if (k === 'address') {
          if (JSON.stringify(patient.contact?.address ?? null) !== JSON.stringify(v ?? null))
            changed.add('contact.address');
          patient.set('contact.address', v ?? undefined);
        } else setIf(`contact.${k}`, v);
      }
    }
    if (problems.length) throw validationError(problems);
    assertReachable(patient.contact, patient.contacts);
    if (changed.size === 0)
      return toPatientDto(patient, { facilityNames: await facilityNames([patient]) });

    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    await patient.save();
    const fields = [...changed].sort();
    await auditPatient(AUDIT_EVENTS.PATIENT_UPDATED, patient, { metadata: { fields } });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.demographics_updated',
      summary: `Details updated: ${[...new Set(fields.map((f) => f.split('.')[0]))].join(', ')}`,
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
    });
    return toPatientDto(patient, { facilityNames: await facilityNames([patient]) });
  }

  // ------------------------------------------------------------------ lifecycle

  async function changeStatus(access, id, { status, reason, deceasedAt }) {
    const patient = await loadVisible(access, id);
    const required = transitionPermission(patient.status, status);
    if (!required) {
      throw conflict(`A ${patient.status} patient cannot become ${status}`, {
        details: [
          {
            path: 'status',
            message:
              patient.status === status
                ? `Already ${status}`
                : patient.status === 'merged'
                  ? 'Merged records are permanent; they cannot change status'
                  : 'This status change is not allowed',
            code: 'invalid_transition',
          },
        ],
      });
    }
    await assertCan(access, patient, required, {
      whole: required === 'patient.archive',
      reason: 'status_change_not_permitted',
    });
    const elevated = required === 'patient.archive';
    if (elevated && !(reason && reason.trim().length >= 5)) {
      throw validationError([
        invalid('reason', 'A reason is required (5+ characters)', 'required'),
      ]);
    }
    if (status === 'deceased') {
      const d = deceasedAt ? toUtcDate(deceasedAt) : null;
      if (!d || d > new Date())
        throw validationError([
          invalid('deceasedAt', 'Enter a valid date of death (not in the future)', 'required'),
        ]);
      if (patient.dateOfBirth && d < patient.dateOfBirth)
        throw validationError([
          invalid('deceasedAt', 'Date of death cannot precede the date of birth'),
        ]);
      patient.deceasedAt = d;
    } else if (patient.status === 'deceased') {
      patient.deceasedAt = undefined;
    }
    const from = patient.status;
    patient.status = status;
    patient.statusChangedAt = new Date();
    patient.statusChangedBy = access.userId;
    patient.statusReason = reason?.trim();
    if (status === 'archived') {
      patient.archivedAt = new Date();
      patient.archivedBy = access.userId;
      patient.archiveReason = reason.trim();
    } else if (from === 'archived') {
      patient.archivedAt = undefined;
      patient.archivedBy = undefined;
      patient.archiveReason = undefined;
    }
    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    await patient.save();
    await auditPatient(AUDIT_EVENTS.PATIENT_STATUS_CHANGED, patient, {
      metadata: { from, to: status },
      reason,
    });
    if (status === 'archived')
      await auditPatient(AUDIT_EVENTS.PATIENT_ARCHIVED, patient, { metadata: { from }, reason });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.status_changed',
      summary: `Status changed: ${from} → ${status}`,
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
    });
    return toPatientDto(patient, { facilityNames: await facilityNames([patient]) });
  }

  // ------------------------------------------------------------------ contacts

  async function listContacts(access, id) {
    const patient = await loadVisible(access, id);
    return patient.contacts.map(contactDto);
  }

  async function addContact(access, id, body) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const prepared = prepareContacts([body], access, patient.organizationId);
    if (prepared.problems.length)
      throw validationError(
        prepared.problems.map((p) => ({ ...p, path: p.path.replace(/^contacts\.0\./, '') })),
      );
    await validateRelatedPatient(
      access,
      patient.organizationId,
      body.relatedPatientId,
      patient._id,
      'relatedPatientId',
    );
    if (patient.contacts.length >= 12)
      throw conflict('A patient can have at most 12 contacts', {
        details: [{ path: 'contacts', message: 'Limit reached', code: 'limit' }],
      });
    patient.contacts.push({
      ...prepared.value[0],
      priority: body.priority ?? patient.contacts.length + 1,
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    await patient.save();
    const contact = patient.contacts.at(-1);
    await auditPatient(AUDIT_EVENTS.PATIENT_CONTACT_CREATED, patient, {
      metadata: {
        contactId: String(contact._id),
        kind: contact.kind,
        relationship: contact.relationship,
      },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.contact_added',
      summary: `${contact.kind === 'emergency' ? 'Emergency contact' : contact.kind === 'guardian' ? 'Guardian' : 'Attendant'} added`,
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
      ref: { type: 'Contact', id: String(contact._id) },
    });
    return contactDto(contact);
  }

  async function updateContact(access, id, contactId, patch) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const contact = patient.contacts.id(contactId);
    if (!contact) throw notFound('Contact not found');
    const changed = [];
    const problems = [];
    for (const k of ['name', 'relationship', 'priority', 'status', 'isLegalGuardian']) {
      if (patch[k] !== undefined && String(contact[k]) !== String(patch[k])) {
        contact[k] = k === 'name' ? squish(patch[k]) : patch[k];
        changed.push(k);
      }
    }
    for (const k of ['phone', 'alternatePhone']) {
      if (patch[k] === undefined) continue;
      if (patch[k] === null || patch[k] === '') {
        if (k === 'phone')
          problems.push(invalid('phone', 'A contact needs a phone number', 'required'));
        else if (contact.alternatePhone) {
          contact.alternatePhone = undefined;
          changed.push(k);
        }
      } else {
        const n = normalizePhone(patch[k]);
        if (!n) problems.push(invalid(k, 'Enter a valid phone number'));
        else if (contact[k] !== n.normalized) {
          contact[k] = n.normalized;
          changed.push(k);
        }
      }
    }
    if (patch.address !== undefined) {
      contact.address = patch.address ?? undefined;
      changed.push('address');
    }
    if (patch.relatedPatientId !== undefined) {
      await validateRelatedPatient(
        access,
        patient.organizationId,
        patch.relatedPatientId,
        patient._id,
        'relatedPatientId',
      );
      contact.relatedPatientId = patch.relatedPatientId ?? undefined;
      changed.push('relatedPatientId');
    }
    if (problems.length) throw validationError(problems);
    assertReachable(patient.contact, patient.contacts);
    if (!changed.length) return contactDto(contact);
    contact.updatedBy = access.userId;
    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    await patient.save();
    await auditPatient(AUDIT_EVENTS.PATIENT_CONTACT_UPDATED, patient, {
      metadata: { contactId: String(contact._id), fields: changed.sort() },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.contact_updated',
      summary: changed.includes('status')
        ? `Contact ${contact.status === 'active' ? 'reactivated' : 'deactivated'}`
        : 'Contact updated',
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
      ref: { type: 'Contact', id: String(contact._id) },
    });
    return contactDto(contact);
  }

  // ------------------------------------------------------------------ identifiers

  async function addIdentifier(access, id, body) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const cfg = await orgConfig(patient.organizationId);
    const prepared = prepareIdentifiers([body], cfg);
    if (prepared.problems.length)
      throw validationError(
        prepared.problems.map((p) => ({ ...p, path: p.path.replace(/^identifiers\.0\./, '') })),
      );
    const [identifier] = prepared.value;
    if (patient.identifiers.filter((i) => i.status === 'active').length >= 10)
      throw conflict('A patient can hold at most 10 active identifiers', {
        details: [{ path: 'identifiers', message: 'Limit reached', code: 'limit' }],
      });
    if (patient.identifiers.some((i) => i.status === 'active' && i.key === identifier.key))
      throw conflict('This patient already has that identifier', {
        details: [{ path: 'value', message: 'Already recorded', code: 'duplicate' }],
      });
    const taken = await identifierConflicts(patient.organizationId, [identifier], {
      excludeId: patient._id,
    });
    if (taken.length)
      throw conflict('This identifier is already registered to another patient', {
        details: [
          {
            path: 'value',
            message: 'Already registered to another patient',
            code: 'identifier_in_use',
          },
        ],
      });
    const { key: _k, uniqueKey: _u, ...fields } = identifier;
    patient.identifiers.push({ ...fields, addedBy: access.userId });
    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    try {
      await patient.save();
    } catch (err) {
      if (err?.code === 11000)
        throw conflict('This identifier is already registered to another patient', {
          details: [
            {
              path: 'value',
              message: 'Already registered to another patient',
              code: 'identifier_in_use',
            },
          ],
        });
      throw err;
    }
    await auditPatient(AUDIT_EVENTS.PATIENT_UPDATED, patient, {
      metadata: {
        fields: ['identifiers'],
        action: 'identifier_added',
        identifierType: identifier.type,
      },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.identifier_added',
      summary: `Identifier added (${identifier.type})`,
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
    });
    return toPatientDto(patient, { facilityNames: await facilityNames([patient]) }).identifiers;
  }

  async function deactivateIdentifier(access, id, identifierId) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const identifier = patient.identifiers.id(identifierId);
    if (!identifier) throw notFound('Identifier not found');
    if (identifier.status === 'inactive')
      throw conflict('Already inactive', {
        details: [{ path: 'status', message: 'Already inactive', code: 'no_change' }],
      });
    identifier.status = 'inactive';
    identifier.deactivatedAt = new Date();
    identifier.deactivatedBy = access.userId;
    patient.updatedBy = access.userId;
    await patient.save();
    await auditPatient(AUDIT_EVENTS.PATIENT_UPDATED, patient, {
      metadata: {
        fields: ['identifiers'],
        action: 'identifier_deactivated',
        identifierType: identifier.type,
      },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.identifier_deactivated',
      summary: `Identifier deactivated (${identifier.type})`,
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
    });
    return toPatientDto(patient, { facilityNames: await facilityNames([patient]) }).identifiers;
  }

  // ------------------------------------------------------------------ medical profile and insurance

  async function getMedical(access, id) {
    const patient = await loadVisible(access, id);
    return medicalDto(patient.medical);
  }

  async function setMedical(access, id, body) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const changed = [];
    for (const k of ['allergies', 'alerts', 'conditions', 'emergencyNotes']) {
      if (body[k] !== undefined) {
        patient.set(`medical.${k}`, body[k] ?? (k === 'emergencyNotes' ? undefined : []));
        changed.push(k);
      }
    }
    patient.set('medical.updatedAt', new Date());
    patient.set('medical.updatedBy', access.userId);
    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    await patient.save();
    await auditPatient(AUDIT_EVENTS.PATIENT_UPDATED, patient, {
      metadata: { fields: changed.map((c) => `medical.${c}`) },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.medical_profile_updated',
      summary: 'Medical information updated',
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
    });
    return medicalDto(patient.medical);
  }

  async function setInsurance(access, id, list) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    patient.insurance = list.map((i) => ({ ...i }));
    patient.updatedBy = access.userId;
    patient.lastActivityAt = new Date();
    await patient.save();
    await auditPatient(AUDIT_EVENTS.PATIENT_UPDATED, patient, {
      metadata: { fields: ['insurance'], count: list.length },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.insurance_updated',
      summary: 'Insurance references updated',
      facilityId: facilityOf(patient),
      actorUserId: access.userId,
    });
    return toPatientDto(patient).insurance;
  }

  // ------------------------------------------------------------------ facility associations

  /**
   * Associate a patient with a facility (and department). Called by the endpoint below and — in later phases —
   * by the modules that bring a patient to a facility (appointments, admissions). It adds access paths; it never
   * removes any, and it validates the facility/department against the patient's own organization.
   */
  async function associate(patient, { facilityId, departmentId }, { actorUserId, session } = {}) {
    const facility = await Facility.findOne(
      { _id: facilityId, organizationId: patient.organizationId, deletedAt: null },
      { name: 1, status: 1 },
    ).lean();
    if (!facility || facility.status !== 'active')
      throw validationError([
        invalid('facilityId', 'Unknown or inactive facility in this organization'),
      ]);
    if (departmentId) {
      const d = await Department.findOne(
        { _id: departmentId, facilityId, organizationId: patient.organizationId, deletedAt: null },
        { status: 1 },
      ).lean();
      if (!d || d.status !== 'active')
        throw validationError([
          invalid('departmentId', 'Unknown or inactive department in this facility'),
        ]);
    }
    const exists = patient.associations.some(
      (a) =>
        String(a.facilityId) === String(facilityId) &&
        String(a.departmentId ?? '') === String(departmentId ?? ''),
    );
    if (exists) return { added: false, facility };
    patient.associations.push({
      facilityId,
      ...(departmentId ? { departmentId } : {}),
      by: actorUserId,
    });
    await patient.save({ session });
    return { added: true, facility };
  }

  async function associateFacility(access, id, body) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    const element = {
      organizationId: patient.organizationId,
      facilityId: body.facilityId,
      ...(body.departmentId ? { departmentId: body.departmentId } : {}),
    };
    // The caller may only extend the patient to places they themselves hold patient.update for.
    if (!access.can('patient.update', element))
      await guards.deny('patient.update', element, {
        reason: 'association_outside_scope',
        patientId: String(patient._id),
      });
    const { added, facility } = await associate(patient, body, { actorUserId: access.userId });
    if (!added)
      throw conflict('The patient is already associated with this facility', {
        details: [{ path: 'facilityId', message: 'Already associated', code: 'duplicate' }],
      });
    patient.lastActivityAt = new Date();
    await patient.save();
    await auditPatient(AUDIT_EVENTS.PATIENT_FACILITY_ASSOCIATED, patient, {
      metadata: {
        facilityId: String(body.facilityId),
        departmentId: body.departmentId ? String(body.departmentId) : undefined,
      },
    });
    await timeline.record({
      organizationId: patient.organizationId,
      patientId: patient._id,
      type: 'patient.facility_associated',
      summary: `Associated with ${facility.name}`,
      facilityId: body.facilityId,
      actorUserId: access.userId,
    });
    return toPatientDto(patient, { facilityNames: await facilityNames([patient]) }).associations;
  }

  // ------------------------------------------------------------------ portal (patient login)

  async function linkPortalAccount(access, id, { email }) {
    const patient = await loadForWrite(access, id, 'patient.update');
    assertEditable(patient);
    if (patient.userId)
      throw conflict('This patient already has a login', {
        details: [{ path: 'patient', message: 'Already linked', code: 'already_linked' }],
      });
    if (patient.status === 'deceased')
      throw conflict('A deceased patient cannot be given a login', {
        details: [{ path: 'status', message: 'Patient is deceased', code: 'not_editable' }],
      });
    // Creating a login is a user-administration act: it needs user.create for the whole organization.
    if (!access.can('user.create', { organizationId: patient.organizationId }))
      await guards.deny(
        'user.create',
        { organizationId: patient.organizationId },
        { reason: 'portal_link_requires_user_admin', patientId: String(patient._id) },
      );
    const loginEmail = normalizeEmail(email ?? patient.contact?.email);
    if (!loginEmail)
      throw validationError([invalid('email', 'A login e-mail address is required', 'required')]);
    const result = await db.withTransaction(async (session) => {
      const created = await users.createPatientAccount(access, {
        patient,
        email: loginEmail,
        session,
      });
      patient.userId = created.user.id;
      patient.updatedBy = access.userId;
      await patient.save({ session });
      await auditPatient(
        AUDIT_EVENTS.PATIENT_PORTAL_LINKED,
        patient,
        { metadata: { userId: String(created.user.id) }, session },
        { strict: true },
      );
      await timeline.record(
        {
          organizationId: patient.organizationId,
          patientId: patient._id,
          type: 'patient.portal_linked',
          summary: 'Patient account created',
          facilityId: facilityOf(patient),
          actorUserId: access.userId,
        },
        { session },
      );
      return created;
    });
    return {
      userId: String(result.user.id),
      email: loginEmail,
      temporaryPassword: result.temporaryPassword,
    };
  }

  /** Internal: record patient-visible activity from other modules / services. */
  async function touch(patientId, { session } = {}) {
    await Patient.updateOne(
      { _id: patientId },
      { $set: { lastActivityAt: new Date() } },
      { session },
    );
  }

  return {
    // reading & scope helpers (shared with documents, merge, self-service)
    load,
    loadVisible,
    loadForWrite,
    assertVisible,
    assertCan,
    assertEditable,
    visibilityFilter,
    elementsOf,
    facilityOf,
    facilityNames,
    auditPatient,
    orgConfig,
    formOptions,
    // use cases
    duplicateCheck,
    findDuplicates,
    register,
    list,
    get,
    update,
    changeStatus,
    listContacts,
    addContact,
    updateContact,
    addIdentifier,
    deactivateIdentifier,
    getMedical,
    setMedical,
    setInsurance,
    associate,
    associateFacility,
    linkPortalAccount,
    touch,
  };
}
