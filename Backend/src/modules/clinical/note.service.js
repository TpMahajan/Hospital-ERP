import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { inList } from '../../core/db/query.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { ClinicalNote } from './clinical.models.js';

/**
 * Clinical notes (ADR-0028). A note is a DRAFT (its author may edit it, revision-checked) until it is FINALIZED; a final note
 * is signed and read-only. The only way to change a final note is an AMENDMENT: it needs a reason, and the text it replaced
 * is kept in the note's amendment trail — nothing is ever silently overwritten. Drafts are visible only to their author.
 * Addendum notes are the one kind that may be written after a visit is completed.
 */
export function createNoteService({ audit, guards, ctx, providers, timeline }) {
  const dto = (n, names) => ({
    id: String(n._id),
    encounterId: String(n.encounterId),
    type: n.type,
    title: n.title ?? null,
    content: n.content,
    status: n.status,
    revision: n.revision,
    author: names?.get(String(n.authorId)) ?? { id: String(n.authorId) },
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    finalizedAt: n.finalizedAt ?? null,
    amendments: (n.amendments ?? []).map((a) => ({
      at: a.at,
      by: names?.get(String(a.by)) ?? { id: String(a.by) },
      reason: a.reason,
      previousContent: a.previousContent,
    })),
  });

  const auditNote = (event, n, extra) =>
    audit.record({
      event,
      organizationId: n.organizationId,
      facilityId: n.facilityId,
      target: { type: 'ClinicalNote', id: n._id },
      reason: extra?.reason,
      // never the note text
      metadata: { encounterId: String(n.encounterId), type: n.type, ...extra?.metadata },
    });

  const finalizedTimeline = (e, access) =>
    timeline.record({
      organizationId: e.organizationId,
      patientId: e.patientId,
      facilityId: e.facilityId,
      actorUserId: access.userId,
      type: 'clinical_note.added',
      summary: 'Clinical note added',
      ref: { type: 'encounter', id: String(e._id) },
    });

  async function create(access, encounterId, body) {
    const addendum = body.type === 'addendum';
    const e = await ctx.open(access, encounterId, {
      read: 'clinical.read',
      write: 'clinical.write',
      author: true,
      allow: addendum ? ['in_consultation', 'completed'] : ['in_consultation'],
    });
    const doc = new ClinicalNote({
      ...ctx.scopeOf(e),
      authorId: access.userId,
      type: body.type,
      title: body.title,
      content: body.content,
      status: body.finalize || addendum ? 'final' : 'draft',
      finalizedAt: body.finalize || addendum ? new Date() : undefined,
    });
    await doc.save();
    await auditNote(AUDIT_EVENTS.CLINICAL_NOTE_CREATED, doc, { metadata: { status: doc.status } });
    if (doc.status === 'final') {
      await auditNote(AUDIT_EVENTS.CLINICAL_NOTE_FINALIZED, doc);
      await finalizedTimeline(e, access);
    }
    return dto(doc, await providers.names([access.userId]));
  }

  async function list(access, encounterId) {
    const e = await ctx.open(access, encounterId, { read: 'clinical.read' });
    const items = await ClinicalNote.find({
      encounterId: e._id,
      $or: [{ status: 'final' }, { authorId: access.userId }],
    })
      .sort({ createdAt: -1, _id: 1 })
      .limit(100)
      .lean();
    const names = await providers.names(
      items.flatMap((n) => [n.authorId, ...(n.amendments ?? []).map((a) => a.by)]),
    );
    return { items: items.map((n) => dto(n, names)) };
  }

  async function load(access, id) {
    const n = await ClinicalNote.findOne({ _id: id });
    if (!n || !access.can('clinical.read', ctx.targetOf(n))) throw notFound('Note not found');
    if (n.status === 'draft' && String(n.authorId) !== String(access.userId))
      throw notFound('Note not found');
    if (!access.can('clinical.write', ctx.targetOf(n)))
      await guards.deny('clinical.write', ctx.targetOf(n));
    if (String(n.authorId) !== String(access.userId))
      await guards.deny('clinical.write', ctx.targetOf(n), { reason: 'not_author' });
    return n;
  }

  const staleOrFinal = (n) =>
    conflict(
      n?.status === 'final'
        ? 'This note is final — amend it instead'
        : 'This note was changed elsewhere — reload to see the latest version',
      {
        details: [
          {
            path: 'revision',
            message: 'Stale',
            code: n?.status === 'final' ? 'note_final' : 'stale_revision',
          },
        ],
      },
    );

  /** Edit a DRAFT. */
  async function update(access, id, body) {
    const n = await load(access, id);
    await ctx.open(access, n.encounterId, {
      read: 'clinical.read',
      allow: ['in_consultation', 'completed'],
    });
    const set = {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.content !== undefined ? { content: body.content } : {}),
    };
    const res = await ClinicalNote.findOneAndUpdate(
      { _id: n._id, status: 'draft', revision: body.revision },
      { $set: set, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    );
    if (!res) throw staleOrFinal(await ClinicalNote.findOne({ _id: n._id }, { status: 1 }).lean());
    return dto(res, await providers.names([res.authorId]));
  }

  async function finalize(access, id, { revision }) {
    const n = await load(access, id);
    const res = await ClinicalNote.findOneAndUpdate(
      { _id: n._id, status: 'draft', revision },
      { $set: { status: 'final', finalizedAt: new Date() }, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    );
    if (!res) throw staleOrFinal(await ClinicalNote.findOne({ _id: n._id }, { status: 1 }).lean());
    const e = await ctx.open(access, n.encounterId, { read: 'clinical.read' });
    await auditNote(AUDIT_EVENTS.CLINICAL_NOTE_FINALIZED, res);
    await finalizedTimeline(e, access);
    return dto(res, await providers.names([res.authorId]));
  }

  /** Amend a FINAL note: reason required, the replaced text is kept in the trail. */
  async function amend(access, id, { content, reason, revision }) {
    const n = await load(access, id);
    if (n.status !== 'final')
      throw conflict('Only a final note is amended — edit the draft instead', {
        details: [{ path: 'status', message: 'Not final', code: 'not_final' }],
      });
    if ((n.amendments?.length ?? 0) >= 25)
      throw conflict('This note has reached the amendment limit — add an addendum note instead', {
        details: [{ path: 'amendments', message: 'Limit reached', code: 'amendment_limit' }],
      });
    const res = await ClinicalNote.findOneAndUpdate(
      { _id: n._id, status: 'final', revision },
      {
        $set: { content },
        $inc: { revision: 1 },
        $push: {
          amendments: { at: new Date(), by: access.userId, reason, previousContent: n.content },
        },
      },
      { returnDocument: 'after' },
    );
    if (!res) throw staleOrFinal({ status: 'draft' });
    await auditNote(AUDIT_EVENTS.CLINICAL_NOTE_AMENDED, res, {
      reason,
      metadata: { amendmentCount: res.amendments.length },
    });
    return dto(res, await providers.names([res.authorId, access.userId]));
  }

  async function repoint(session, fromId, toId) {
    const res = await ClinicalNote.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { clinicalNotes: res.modifiedCount };
  }

  return { create, list, update, finalize, amend, repoint, inList };
}
