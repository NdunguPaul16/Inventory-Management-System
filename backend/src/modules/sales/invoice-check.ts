import { isDeepStrictEqual as same } from 'node:util';
import type { ClientSession } from 'mongoose';
import {
  assessSaleTax,
  invoiceCheckAccess,
  invoiceCheckResponse,
  orderDocument,
  z,
  type InvoiceCheck,
  type CustomerReturn,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { AuditLog } from '../audit/model.js';
import { digest } from '../customers/directory.js';
import { corrections, kind, remainingFor } from './correction-store.js';
import { requireNotes } from './delivery-store.js';
import { readDraft } from './directory.js';
import { requireIssues } from './issue-store.js';
import { requireOrders, type StoredOrder } from './order-store.js';
import { deliveryState } from './picking.js';
import { eventsFor, returnsKind, returnLedger, type ReturnEvent } from './return-ledger.js';
import { allow, principal, invoiceAudience, type ReviewContext } from './review-access.js';
import { clock, decisionFor, period, stores, transaction } from './review-trial.js';
import { SaleQuantity as Q, warehouseOptions } from './warehouses.js';

type Reason = InvoiceCheck['reasons'][number];
function check(condition: unknown): asserts condition {
  if (!condition) throw AppError.conflict('Reconcile order evidence.');
}

// A test-only, order-scoped history snapshot. References never leave the service.
const history = z.strictObject({
  orderId: z.string(),
  customerId: z.string(),
  warehouseId: z.string(),
  firstPaymentAt: z.iso.datetime().nullable(),
  claims: z
    .array(
      z.strictObject({
        reference: z.string().trim().min(1).max(100),
        state: z.enum(['pending', 'issued', 'unknown']),
        at: z.iso.datetime(),
      }),
    )
    .max(100),
});
function priorEvidence(
  raw: unknown,
  row: StoredOrder,
  now: Date,
  reasons: Set<Reason>,
): InvoiceCheck['external'] {
  if (raw === undefined) {
    reasons.add('missing');
    return null;
  }
  const h = history.parse(raw);
  check(
    h.orderId === row._id &&
      h.customerId === row.document.customer.id &&
      h.warehouseId === row.document.warehouseId,
  );
  if (h.firstPaymentAt) {
    check(Date.parse(h.firstPaymentAt) <= +now);
    reasons.add('payment');
  }
  const seen = new Set<string>();
  let firstInvoiceAt: string | null = null;
  for (const c of h.claims) {
    check(Date.parse(c.at) <= +now);
    reasons.add('previous');
    const key = c.reference.toUpperCase();
    if (seen.has(key)) reasons.add('duplicate');
    seen.add(key);
    if (c.state === 'unknown') reasons.add('uncertain');
    if (c.state === 'issued' && (!firstInvoiceAt || Date.parse(c.at) < Date.parse(firstInvoiceAt)))
      firstInvoiceAt = c.at;
  }
  return { firstPaymentAt: h.firstPaymentAt, firstInvoiceAt, claims: h.claims.length };
}

async function verifyTerms(
  ctx: ReviewContext,
  row: StoredOrder,
  session: ClientSession,
  now: Date,
) {
  const doc = orderDocument.parse(row.document);
  const { review, decision } = row;
  const draft = await readDraft({ creator: row.creator }, row.draftId, doc.version, session);
  check(
    doc.id === row._id &&
      doc.number === row.number &&
      doc.draftId === row.draftId &&
      doc.draftNumber === draft.number &&
      doc.warehouseId === review.warehouseId &&
      doc.warehouse === review.basis.warehouse &&
      doc.reviewId === review._id &&
      same(doc.customer, draft.customer) &&
      same(draft, review.draft) &&
      review.creator === row.creator &&
      review.person === row.person &&
      same(
        review,
        await stores(ctx).requests.findOne({ _id: doc.reviewId, kind: 'request' }, { session }),
      ) &&
      same(decision, await decisionFor(ctx, review, session)) &&
      decision.action === 'Approve' &&
      decision.reviewer !== row.creator &&
      decision.person !== row.person &&
      decision.binding === digest([review._id, review.basis.binding, decision.stamp]) &&
      doc.approvedAt === decision.decided.toISOString() &&
      Date.parse(doc.confirmedAt) >= +decision.decided &&
      Date.parse(doc.confirmedAt) <= +now &&
      Date.parse(doc.confirmedAt) < +decision.decided + period &&
      doc.lines.length === draft.lines.length &&
      draft.pricing?.length === draft.lines.length,
  );
  for (const [i, l] of doc.lines.entries()) {
    const d = draft.lines[i]!;
    check(
      Object.entries(l).every(([k, v]) => d[k as keyof typeof d] === v) &&
        new Q(l.quantity).times(l.factor).eq(l.baseQuantity),
    );
  }
  // Replay the approved schedule only. The stored evidence contains one rule per
  // line, so repeated items may repeat the very same rule.
  const tax = review.basis.tax;
  check(tax && same(tax.totals, doc.assessment));
  const rules = [...new Map(tax.evidence.rules.map((r) => [digest(r), r])).values()];
  check(same(tax, assessSaleTax(draft, { ...tax.evidence, rules }, new Date(doc.confirmedAt))));
  check(
    await AuditLog.exists({
      entityType: 'sale_order',
      entityId: row._id,
      action: 'sale_order.confirm',
      actorId: row.creator,
      'after.version': doc.version,
    }).session(session),
  );
  return doc;
}

// Both the read-only assessment and private drafts replay the same evidence in the caller's snapshot.
// The caller first enforces creator or exact private-reference access and explicit active sites.
export async function invoiceEvidence(
  ctx: ReviewContext,
  order: StoredOrder,
  sites: string[],
  session: ClientSession,
) {
  const db = ctx.trial.db,
    id = order._id;
  const issues = await requireIssues(db),
    notes = await requireNotes(db);
  allow(sites.includes(order.document.warehouseId));
  const now = clock(ctx);
  const reasons = new Set<Reason>(['timing']);
  try {
    const doc = await verifyTerms(ctx, order, session, now);
    const list = await issues
      .find({ orderId: id }, { session })
      .sort({ 'note.version': 1 })
      .limit(101)
      .toArray();
    check(list.length <= 100 && list.every((n) => n.warehouseId === doc.warehouseId));
    const ids = list.map((n) => n._id);
    // A missing issue must not silently appear to be an undelivered order.
    const revisions = await notes
      .find({ orderId: id }, { session, projection: { _id: 1 } })
      .toArray();
    const postings = await AuditLog.find({
      entityType: 'sales_delivery',
      action: 'sales_delivery.post',
      entityId: { $in: revisions.map((n) => n._id) },
    })
      .session(session)
      .select('entityId actorId after.version')
      .lean();
    check(postings.length === list.length);
    const destinations = await eventsFor(db)
      .find(
        { kind: returnsKind, deliveryId: { $in: ids } },
        { session, projection: { 'record.destination.id': 1 } },
      )
      .toArray();
    allow(destinations.every((e) => sites.includes(e.record.destination.id)));
    const changes = await corrections(db)
      .find({ kind, $or: [{ orderId: id }, { deliveryId: { $in: ids } }] }, { session })
      .sort({ sequence: 1 })
      .toArray();
    check(
      changes.every(
        (c) => c.orderId === id && ids.includes(c.deliveryId) && c.warehouseId === doc.warehouseId,
      ),
    );
    const lines = doc.lines.map(() => ({
      issued: new Q(0),
      corrected: new Q(0),
      handedOver: new Q(0),
      returned: new Q(0),
    }));
    const returnProofs: string[] = [];
    const returns: CustomerReturn[] = [];
    const returnEvents: ReturnEvent[] = [];
    const deliveries: InvoiceCheck['deliveries'] = [];
    for (const row of list) {
      const { note } = row;
      const revision = await notes.findOne(
        { _id: row._id, orderId: id, warehouseId: doc.warehouseId },
        { session },
      );
      check(
        revision &&
          revision.note.number === note.number &&
          revision.note.version === note.version &&
          same(revision.note.content, note.content) &&
          Date.parse(note.postedAt) >= Date.parse(doc.confirmedAt) &&
          Date.parse(note.postedAt) <= +now,
      );
      check(
        postings.some(
          (a) =>
            a.entityId === row._id &&
            String(a.actorId) === row.actor &&
            a.after?.version === note.version,
        ),
      );
      const ledger = await returnLedger(db, session, order, row, now);
      // Physical custody only. Count a claim's latest revision once, across batches
      // and serials. Never offset an order or infer settlement from a return.
      if (ledger.events.length) {
        returnProofs.push(ledger.chain);
        returnEvents.push(...ledger.events);
        const latest = new Map(ledger.events.map((e) => [e.record.reference, e.record]));
        returns.push(...latest.values());
        for (const r of latest.values())
          for (const part of r.lines) {
            const line = lines[part.line - 1];
            check(line && part.baseUnit === doc.lines[part.line - 1]!.baseUnit);
            line.returned = line.returned.plus(part.received ?? '0');
          }
      }
      const prior = changes.filter((c) => c.deliveryId === row._id);
      if (['Pending', 'Approved'].includes(prior.at(-1)?.record.status ?? ''))
        reasons.add('correction');
      if (ledger.events.length) reasons.add('returns');
      deliveries.push({
        number: note.number,
        postedAt: note.postedAt,
        handedOverAt: ledger.handover?.at ?? null,
      });
      for (const [i, line] of remainingFor(note, prior).entries()) {
        const value = lines[i]!,
          original = note.content.lines[i]!;
        check(line.line === i + 1 && original.baseUnit === doc.lines[i]!.baseUnit);
        value.issued = value.issued.plus(line.base);
        value.corrected = value.corrected.plus(original.plannedBase).minus(line.base);
        if (ledger.handover) value.handedOver = value.handedOver.plus(line.base);
        else if (new Q(line.base).gt(0)) reasons.add('custody');
      }
    }
    const state = deliveryState(
      doc.lines.map((l) => l.baseQuantity),
      lines.map((l) => l.issued.toFixed()),
    );
    if (state.progress === 'Awaiting delivery') reasons.add('unissued');
    if (state.progress === 'Partially delivered') reasons.add('partial');
    const prior = ctx.trial.invoiceHistory?.(id);
    const external = priorEvidence(prior, order, now, reasons);
    const result = invoiceCheckResponse.parse({
      data: {
        order: doc.number,
        canIssue: false,
        checkedAt: now.toISOString(),
        progress: state.progress,
        reasons: [...reasons],
        external,
        deliveries,
        lines: lines.map((l, i) => ({
          issued: l.issued.toFixed(),
          corrected: l.corrected.toFixed(),
          handedOver: l.handedOver.toFixed(),
          outstanding: state.lines[i]!.outstanding,
        })),
      },
    });

    return {
      result,
      destinations,
      claims: prior === undefined ? [] : history.parse(prior).claims,
      list,
      changes,
      returnEvents,
      returned: lines.map((l) => l.returned.toFixed()),
      returnProofs,
      returns,
      proof: digest([
        order.document,
        order.review.basis.binding,
        prior,
        list.map((n) => [n._id, n.note]),
        changes.map((c) => c.record),
        deliveries,
      ]),
    };
  } catch (error) {
    if (error instanceof AppError && error.status === 403) throw error;
    throw AppError.conflict('Reconcile order evidence.');
  }
}

export async function assessInvoice(ctx: ReviewContext, id: string) {
  const db = ctx.trial.db;
  const orders = await requireOrders(db);
  return transaction(ctx, false, async (session) => {
    const actor = await principal(ctx, 'reader', session);
    allow(actor.sites !== 'all' && invoiceCheckAccess.every((g) => actor.permissions.includes(g)));
    const sites = (await warehouseOptions(actor.sites, session)).map((x) => x.id);
    const order = await orders.findOne(
      { _id: id, creator: actor.id, person: actor.person, 'document.warehouseId': { $in: sites } },
      { session },
    );
    if (!order) throw AppError.notFound();
    const assigned = () =>
      !ctx.trial.invoiceCustomers ||
      invoiceAudience(ctx, actor.id).includes(order.document.customer.id);
    if (!assigned()) throw AppError.notFound();

    const { result, destinations } = await invoiceEvidence(ctx, order, sites, session);
    const doc = order.document;
    // An intervening withdrawal must not release a stale result from this snapshot.
    await transaction(ctx, false, async (fresh) => {
      const current = await principal(ctx, 'reader', fresh);
      allow(current.stamp === actor.stamp && assigned());
      const active = (await warehouseOptions(current.sites, fresh)).map((x) => x.id);
      allow(
        active.includes(doc.warehouseId) &&
          destinations.every((e) => active.includes(e.record.destination.id)),
      );
    });
    return result;
  });
}
