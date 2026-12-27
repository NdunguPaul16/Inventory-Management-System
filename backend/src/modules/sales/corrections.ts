import { type ClientSession } from 'mongoose';
import {
  commercialRights as grant,
  correctionInput,
  correctionRecord,
  correctionHistory,
  correctionResponse,
  postedDelivery,
  type CorrectionAction,
  type CorrectionRecord,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { Session } from '../auth/model.js';
import { digest } from '../customers/directory.js';
import { nextDocumentNumber } from '../counters/service.js';
import { restoreDelivery } from '../inventory/engine/service.js';
import { ensure } from './delivery-plan.js';
import { requireIssues } from './issue-store.js';
import { requireOrders } from './order-store.js';
import { principal, authority, allow, type ReviewContext } from './review-access.js';
import { transaction, clock, period, stores } from './review-trial.js';
import { warehouseOptions } from './warehouses.js';
import {
  corrections,
  kind,
  remainingFor,
  inconsistent,
  type Correction,
  type Witness,
} from './correction-store.js';
import { planRestoration, restorationLedger } from './restoration.js';

const required = {
  history: grant.reversalRead,
  preview: grant.reversalRequest,
  request: grant.reversalRequest,
  review: grant.reversalReview,
  post: grant.reversalPost,
  print: grant.reversalPrint,
  excel: grant.reversalExport,
  costs: grant.issueCosts,
};
const stale =
  'Correction changed or approval expired. Reload the history and request independent review.';
const open = (r: CorrectionRecord) => r.status === 'Pending' || r.status === 'Approved';
const respond = (record: CorrectionRecord, status = 200) => ({
  status,
  body: correctionResponse.parse({ data: record }),
});

export async function correctDelivery(ctx: ReviewContext, id: string, command: CorrectionAction) {
  const db = ctx.trial.db,
    orders = await requireOrders(db),
    posted = await requireIssues(db),
    table = corrections(db);
  const read = ['history', 'preview'].includes(command.action);
  async function access(session: ClientSession) {
    const actor = await principal(ctx, 'picker', session);
    allow(
      [grant.issued, grant.reversalRead, required[command.action]].every((p) =>
        actor.permissions.includes(p),
      ),
    );
    if (command.action === 'costs') allow(actor.permissions.includes('inventory.costs.read'));
    const sites = await warehouseOptions(actor.sites, session);
    const order = await orders.findOne(
      {
        _id: id,
        'document.status': 'Confirmed',
        'document.warehouseId': { $in: sites.map((s) => s.id) },
      },
      { session },
    );
    if (!order) throw AppError.notFound();
    const scope = { orderId: id, warehouseId: order.document.warehouseId };
    const row = await posted.findOne(
      { ...scope, 'note.number': command.number, 'note.version': command.version },
      { session },
    );
    if (!row) throw AppError.notFound();
    const note = postedDelivery.parse(row.note);
    ensure(
      order.document.id === id &&
        note.content.id === id &&
        note.content.number === order.document.number &&
        note.content.lines.length === order.review.draft.lines.length,
      inconsistent,
    );
    const events = await table
      .find({ kind, ...scope, deliveryId: row._id }, { session })
      .sort({ sequence: 1 })
      .toArray();
    return { actor, order, row, scope, events };
  }
  return transaction(ctx, !read, async (session) => {
    const { actor, order, row, scope, events } = await access(session);
    const writer = {
      actor: actor.id,
      person: actor.person,
      stamp: actor.stamp,
      sessionId: ctx.auth.sessionId!,
    };
    const now = clock(ctx);
    const audit = (entityId: string, record: CorrectionRecord, action: string) =>
      writeAuditLog({
        actorId: actor.id,
        entityType: 'delivery_reversal',
        entityId,
        action: 'delivery_reversal.' + action,
        after: { reference: record.reference, revision: record.revision, status: record.status },
        session,
      });
    if (command.action === 'history')
      return {
        status: 200,
        body: correctionHistory.parse({
          data: events.map((e) => e.record),
          remaining: remainingFor(row.note, events),
        }),
      };
    if (command.action === 'print' || command.action === 'excel' || command.action === 'costs') {
      const event = events.find(
        (e) =>
          e.record.reference === command.reference &&
          e.record.revision === command.revision &&
          e.record.status === 'Posted',
      );
      if (!event) throw AppError.notFound();
      await audit(event._id, event.record, command.action);
      if (command.action === 'costs') {
        const report = (await restorationLedger(row, events, session)).reports.get(
          command.reference,
        );
        ensure(report, inconsistent);
        return { status: 200, body: report };
      }
      return respond(event.record);
    }
    const fingerprint = digest([id, command]);
    const eventId =
      'requestId' in command ? digest([kind, actor.id, command.requestId]).slice(0, 24) : '';
    if (eventId) {
      const replay = await table.findOne({ _id: eventId, kind }, { session });
      if (replay) {
        ensure(
          replay.fingerprint === fingerprint &&
            replay.deliveryId === row._id &&
            replay.writer.person === actor.person &&
            replay.writer.actor === actor.id,
          'Request already used. Review correction history.',
        );
        return respond(replay.record);
      }
    }
    const latest = events.at(-1);
    const creating = command.action === 'request' || command.action === 'preview';
    if (creating)
      ensure(!latest || !open(latest.record), 'A correction is already open for this delivery.');
    else {
      ensure(
        latest &&
          open(latest.record) &&
          'reference' in command &&
          command.reference === latest.record.reference &&
          command.revision === latest.record.revision,
        stale,
      );
      for (const author of [row, latest.requester])
        allow(author.actor !== actor.id && author.person !== actor.person);
    }
    const input = creating
      ? correctionInput.parse({
          number: command.number,
          version: command.version,
          lines: command.lines,
          reason: command.reason,
          beforeDispatch: command.beforeDispatch,
        })
      : latest!.input;
    const reject = command.action === 'review' && command.decision === 'Rejected';
    const validate = async (s: ClientSession, w: Witness, permission: string) => {
      const person = await authority(ctx, w.actor, 'picker', s);
      allow(
        person.stamp === w.stamp &&
          person.person === w.person &&
          person.sites.includes(scope.warehouseId) &&
          [grant.issued, grant.reversalRead, permission].every((p) =>
            person.permissions.includes(p),
          ) &&
          (await Session.exists({
            _id: w.sessionId,
            userId: w.actor,
            revokedAt: null,
            expiresAt: { $gt: new Date() },
          }).session(s)),
      );
    };
    const recheck = async (s: ClientSession) => {
      if (creating || reject) return;
      await validate(s, latest!.requester, grant.reversalRequest);
      if (command.action === 'post') {
        const { record, reviewer } = latest!;
        ensure(
          record.status === 'Approved' &&
            reviewer &&
            record.expiresAt &&
            +clock(ctx) >= Date.parse(record.at) &&
            +clock(ctx) < Date.parse(record.expiresAt),
          stale,
        );
        allow(reviewer.actor === actor.id && reviewer.person === actor.person);
        await validate(s, reviewer, grant.reversalReview);
      }
    };
    await recheck(session);
    // A rejection is safe even if stock or the original requester is no longer eligible.
    const plan = reject ? null : await planRestoration(ctx, session, order, row, events, input);
    const binding = plan?.preview.binding ?? latest!.binding;
    if (command.action === 'preview') return { status: 200, body: plan!.preview };
    if (plan && latest && !creating) {
      // The exact evidence displayed for review must match the rows we restore.
      const current = latest.record;
      ensure(
        digest(current.lines) === digest(plan.preview.data.lines) &&
          current.reason === input.reason &&
          current.beforeDispatch === true &&
          current.number === row.note.number &&
          current.version === row.note.version &&
          current.order === order.number &&
          current.warehouse === row.note.content.warehouse,
        inconsistent,
      );
    }
    ensure(
      eventId && binding === (command.action === 'request' ? command.binding : latest!.binding),
      stale,
    );
    let record: CorrectionRecord;
    let reviewer: Witness | null = null;
    let allocations: Correction['allocations'] = [];
    const at = now.toISOString();
    if (command.action === 'request') {
      record = correctionRecord.parse({
        ...plan!.preview.data,
        reference: await nextDocumentNumber('DR', { date: now, session }),
        revision: 1,
        status: 'Pending',
        at,
        decisionReason: null,
        expiresAt: null,
        movements: [],
      });
    } else if (command.action === 'review') {
      const prev = latest!.record;
      ensure(
        prev.status === 'Pending' ||
          reject ||
          (prev.expiresAt && +now >= Date.parse(prev.expiresAt)),
        stale,
      );
      reviewer = writer;
      record = correctionRecord.parse({
        ...prev,
        revision: prev.revision + 1,
        status: command.decision,
        at,
        decisionReason: command.reason,
        expiresAt: reject ? null : new Date(+now + period).toISOString(),
      });
    } else {
      ensure(command.action === 'post' && plan && latest, inconsistent);
      const prev = latest.record;
      reviewer = latest.reviewer;
      const moves = await restoreDelivery(
        { id: eventId, number: prev.reference, warehouseId: scope.warehouseId },
        plan.parts,
        actor.id,
        session,
      );
      allocations = plan.parts.map((p) => ({
        line: Number(p.original.sourceDoc.lineId),
        slice: p.slice,
        cents: p.cents,
        source: String(p.original.layersConsumed![p.slice]!.layerId),
      }));
      record = correctionRecord.parse({
        ...prev,
        revision: prev.revision + 1,
        status: 'Posted',
        at,
        movements: moves.map((m) => ({
          line: Number(m.sourceDoc.lineId),
          reference: m.movementNo,
          quantity: m.quantity.toString(),
        })),
      });
    }
    const fence = await stores(ctx).fence.findOne({ _id: 'trial' }, { session });
    allow(fence && Number.isSafeInteger(fence.sequence));
    const event: Correction = {
      _id: eventId,
      kind,
      ...scope,
      deliveryId: row._id,
      sequence: fence.sequence,
      fingerprint,
      binding,
      input,
      requester: creating ? writer : latest!.requester,
      reviewer,
      writer,
      record,
      allocations,
    };
    await table.insertOne(event, { session });
    if (record.status === 'Posted') {
      remainingFor(row.note, [...events, event]);
      await restorationLedger(row, [...events, event], session);
    }
    await audit(eventId, record, record.status.toLowerCase());
    // Inspect the last committed external state. The trial fence and balance writes
    // independently force conflicting writers to retry the entire transaction.
    await transaction(ctx, false, async (s) => {
      const fresh = await access(s);
      allow(fresh.actor.stamp === actor.stamp);
      ensure(fresh.events.at(-1)?._id === latest?._id, stale);
      if (!reject)
        ensure(
          (await planRestoration(ctx, s, fresh.order, fresh.row, fresh.events, input)).preview
            .binding === binding,
          stale,
        );
      await recheck(s);
    });
    return respond(record, 201);
  });
}
