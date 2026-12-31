import {
  commercialRights as grant,
  deliveryNote,
  type DeliveryContent,
  type SaleSnapshot,
} from '@ims/shared';
import type { ClientSession } from 'mongoose';
import type { StoredOrder } from './order-store.js';
import type { Revision } from './delivery-store.js';
import type { Posted } from './issue-store.js';
import {
  authority,
  allow,
  currentPolicy,
  type ReviewContext,
  type Authority,
} from './review-access.js';
import { estimateStock } from './estimate.js';
import { digest } from '../customers/directory.js';
import { SaleQuantity } from './warehouses.js';
import { ensure, prepareDelivery } from './delivery-plan.js';
import { orderTable } from './order-store.js';
import { noteTable } from './delivery-store.js';
import { issueTable } from './issue-store.js';
import { postedCorrections, type Correction } from './correction-store.js';

const review =
  'Stop and request a new commercial review. The confirmed decision no longer covers this delivery.';
function projected(
  order: StoredOrder,
  data: DeliveryContent,
  prior: Posted[],
  restored: Correction[],
) {
  const { draft, basis } = order.review;
  const totals = new Map<string, bigint>();
  const add = (i: number, n: number, sign: bigint) => {
    const item = draft.lines[i]!.itemId;
    ensure(Number.isSafeInteger(n) && n >= 0, review);
    totals.set(item, (totals.get(item) ?? 0n) + sign * BigInt(n));
  };
  draft.lines.forEach((_, i) => add(i, basis.terms.lines[i]!.costCents, -1n));
  for (const row of prior) {
    ensure(row.costs.length === row.note.movements.length, review);
    row.note.movements.forEach((m, i) => add(m.line - 1, row.costs[i]!, 1n));
  }
  // Issue selected lines first. Simulate the rest of the commitment after this
  // shipment. Compare per item, so one item's cheaper layers cannot subsidize another.
  for (const correction of restored) {
    ensure(
      correction.allocations.length && prior.some((p) => p._id === correction.deliveryId),
      review,
    );
    for (const part of correction.allocations) add(part.line - 1, part.cents, -1n);
  }
  const demand: SaleSnapshot['lines'] = [];
  const indexes: number[] = [];
  for (const key of ['plannedBase', 'remaining'] as const) {
    data.lines.forEach((l, i) => {
      if (new SaleQuantity(l[key]).isZero()) return;
      demand.push({ ...draft.lines[i]!, baseQuantity: l[key] });
      indexes.push(i);
    });
  }
  return {
    draft: { ...draft, lines: demand },
    verify: (costs: number[]) => {
      costs.forEach((n, i) => add(indexes[i]!, n, 1n));
      ensure(
        [...totals.values()].every((total) => total === 0n),
        review,
      );
    },
  };
}

export async function verifyIssue(
  ctx: ReviewContext,
  session: ClientSession,
  order: StoredOrder,
  revision: Revision,
  actor: Authority,
) {
  const { orderId, warehouseId } = revision;
  const note = deliveryNote.parse(revision.note);
  const authors = await noteTable(ctx.trial.db)
    .find(
      { orderId, warehouseId },
      { session, projection: { actor: 1, person: 1, 'note.number': 1 } },
    )
    .sort({ 'note.version': 1 })
    .toArray();
  allow(authors.length && authors.every((a) => a.actor !== actor.id && a.person !== actor.person));
  const maker = await authority(ctx, revision.actor, 'picker', session);
  const first = authors.filter((a) => a.note.number === note.number).length === 1;
  allow(
    maker.person === revision.person &&
      maker.sites.includes(warehouseId) &&
      maker.permissions.includes(grant.deliveryRead) &&
      maker.permissions.includes(first ? grant.deliveryCreate : grant.deliveryEdit),
  );
  const policy = currentPolicy(ctx.trial);
  ensure(
    order.decision.action === 'Approve' &&
      order.review._id === order.document.reviewId &&
      digest(policy) === digest(order.review.basis.policy),
    review,
  );
  const lines = note.content.lines.map(({ line, planned, serials }) => ({
    line,
    quantity: planned,
    serials,
  }));
  const { data, proof, itemIds } = await prepareDelivery(
    ctx,
    session,
    orderTable(ctx.trial.db),
    orderId,
    { version: note.version, lines },
  );
  ensure(digest(data) === digest(note.content), 'Revise the draft and recheck the delivery.');
  const prior = await issueTable(ctx.trial.db)
    .find({ orderId, warehouseId }, { session })
    .sort({ 'note.version': 1 })
    .toArray();
  const restored = await postedCorrections(ctx.trial.db, session, orderId, warehouseId, true);
  const forecast = projected(order, data, prior, restored);
  const stock = await estimateStock(forecast.draft, warehouseId, actor.sites, session);
  forecast.verify(stock.lines.map((l) => l.costCents));
  const selection = data.lines.flatMap((l, i) =>
    new SaleQuantity(l.plannedBase).gt(0)
      ? [
          {
            line: l.line,
            quantity: l.plannedBase,
            serialNumbers: l.serials,
            itemId: itemIds[i]!,
          },
        ]
      : [],
  );
  return {
    selection,
    stock,
    proof: digest([
      proof,
      authors,
      maker.stamp,
      revision._id,
      order,
      policy,
      prior,
      restored,
      stock,
    ]),
  };
}
