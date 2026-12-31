import type { ClientSession, mongo } from 'mongoose';
import {
  checkedCents,
  cumulativeCents,
  postedDelivery,
  returnCosts,
  returnRecord,
  type CustomerReturn,
  type ReturnHistory,
} from '@ims/shared';
import { digest } from '../customers/directory.js';
import { AuditLog } from '../audit/model.js';
import { Item } from '../inventory/items/model.js';
import { StockCount } from '../inventory/count-model.js';
import {
  CostLayer,
  PostingRequest,
  SerialNumber,
  StockMovement,
} from '../inventory/engine/models.js';
import { reconcileBalancesInSession, type Restoration } from '../inventory/engine/service.js';
import { ensure } from './delivery-plan.js';
import {
  corrections,
  kind,
  remainingFor,
  type Witness,
  type Correction,
} from './correction-store.js';
import { restorationLedger } from './restoration.js';
import { SaleQuantity as Q } from './warehouses.js';
import type { Posted } from './issue-store.js';
import type { StoredOrder } from './order-store.js';

export const conflict = 'Return evidence has changed. Reload and reconcile the original delivery.';
export const returnsKind = 'customer-return';
export type Handover = {
  _id: string;
  kind: 'customer-handover';
  deliveryId: string;
  sequence: number;
  proof: string;
  reference: string;
  at: string;
};
export const handovers = (db: mongo.Db) => db.collection<Handover>('sales_review_events');
export const handoverProof = (order: StoredOrder, row: Posted, prior: Correction[]) =>
  digest([order, row, prior, remainingFor(row.note, prior)]);
export type ReturnEvent = {
  _id: string;
  kind: typeof returnsKind;
  deliveryId: string;
  sequence: number;
  fingerprint: string;
  writer: Witness;
  record: CustomerReturn;
  prior: string;
  allocations: ReturnType<typeof trace>[];
  seal: string;
};
export const eventsFor = (db: mongo.Db) => db.collection<ReturnEvent>('sales_review_events');
export const terminal = (r: CustomerReturn) => r.status === 'Posted' || r.status === 'Rejected';
const trace = (p: Restoration) => ({
  issue: p.original.movementNo,
  source: String(p.original.layersConsumed![p.slice]!.layerId),
  slice: p.slice,
  cents: p.cents,
  quantity: p.quantity,
  serials: p.serials,
});
const same = (a: unknown, b: unknown) => digest(a) === digest(b);
const qty = (v: { toString(): string }) => new Q(v.toString());
type Group = ReturnHistory['remaining'][number];
type Slot = { part: Restoration; used: InstanceType<typeof Q>; left: InstanceType<typeof Q> };

// Rows remain stable across partial claims. Batches are never pooled, and every
// serial has its own row tied to its original position in the issue.
export async function returnLedger(
  db: mongo.Db,
  s: ClientSession,
  order: StoredOrder,
  row: Posted,
  now: Date,
) {
  const note = postedDelivery.parse(row.note),
    deliveryId = row._id;
  const evidence = await handovers(db)
    .find({ kind: 'customer-handover', deliveryId }, { session: s })
    .toArray();
  const events = await eventsFor(db)
    .find({ kind: returnsKind, deliveryId }, { session: s })
    .sort({ sequence: 1 })
    .toArray();
  // A truncated tail would otherwise make received stock claimable again.
  const trail = await AuditLog.find({
    entityType: 'customer_return',
    'after.delivery': note.number,
    action: { $nin: ['customer_return.costs', 'customer_return.print', 'customer_return.excel'] },
  })
    .session(s)
    .lean();
  ensure(
    trail.length === events.length &&
      events.every((e) =>
        trail.some(
          (a) =>
            a.entityId === e._id &&
            a.after?.reference === e.record.reference &&
            a.after.revision === e.record.revision &&
            a.action === 'customer_return.' + e.record.status.toLowerCase() &&
            String(a.actorId) === e.writer.actor,
        ),
      ),
    conflict,
  );
  const prior = await corrections(db)
    .find({ kind, deliveryId }, { session: s })
    .sort({ sequence: 1 })
    .toArray();
  const proof = handoverProof(order, row, prior);
  const handover = evidence[0];
  const { issued, used } = await restorationLedger(row, prior, s);
  const customer = order.document.customer;
  ensure(
    order._id === note.content.id &&
      order.number === note.content.number &&
      order.document.id === order._id &&
      customer.customerNo === note.content.customer.customerNo &&
      customer.name === note.content.customer.name &&
      note.content.lines.length === order.review.draft.lines.length,
    conflict,
  );
  if (handover) {
    ensure(
      evidence.length === 1 &&
        handover.proof === proof &&
        Date.parse(handover.at) >= Date.parse(note.postedAt) &&
        Date.parse(handover.at) <= +now &&
        prior.every((e) => e.sequence < handover.sequence && e.record.at <= handover.at) &&
        !['Pending', 'Approved'].includes(prior.at(-1)?.record.status ?? ''),
      conflict,
    );
  } else ensure(!events.length, conflict);
  const groups: Group[] = [],
    buckets: Slot[][] = [];
  const material: unknown[] = [proof, handover, issued];
  const tracked = new Map<string, (typeof issued)[number]>();
  for (const m of issued) {
    const line = Number(m.sourceDoc.lineId),
      l = note.content.lines[line - 1],
      draft = order.review.draft.lines[line - 1];
    const item = await Item.findById(m.itemId)
      .select('isActive baseUnit trackSerial trackBatch')
      .session(s)
      .lean();
    ensure(
      l &&
        l.line === line &&
        draft &&
        draft.itemId === String(m.itemId) &&
        draft.sku === l.sku &&
        draft.unit === l.unit &&
        draft.factor === l.factor &&
        draft.baseUnit === l.baseUnit &&
        new Q(l.planned).times(l.factor).eq(l.plannedBase) &&
        qty(m.quantity).eq(l.plannedBase) &&
        item?.isActive &&
        item.baseUnit === l.baseUnit &&
        item.trackBatch === l.trackBatch &&
        item.trackSerial === l.trackSerial &&
        !(item.trackBatch && item.trackSerial) &&
        same(m.serialNumbers, l.serials) &&
        m.layersConsumed?.length,
      conflict,
    );
    material.push(item);
    const origins = await CostLayer.find({
      _id: { $in: m.layersConsumed.map((x) => x.layerId) },
      itemId: m.itemId,
      locationId: m.locationId,
    })
      .session(s)
      .lean();
    const batches: typeof l.batches = [];
    let offset = 0;
    for (const [index, slice] of m.layersConsumed.entries()) {
      const origin = origins.find((o) => o._id.equals(slice.layerId)),
        total = qty(slice.quantity),
        previous = used(m, index);
      ensure(
        origin &&
          origin.unitCost === slice.unitCost &&
          origin.batch === slice.batch &&
          total.gt(0) &&
          Boolean(slice.batch) === l.trackBatch &&
          (!l.trackSerial || total.isInteger()),
        conflict,
      );
      material.push([
        origin._id,
        origin.receivedAt,
        origin.valuation,
        origin.batch,
        origin.unitCost,
      ]);
      if (slice.batch) {
        const last = batches.at(-1);
        if (last?.batch === slice.batch) last.quantity = total.plus(last.quantity).toFixed();
        else batches.push({ batch: slice.batch, quantity: total.toFixed() });
      }
      const free = total.minus(previous.qty);
      ensure(free.gte(0), conflict);
      const slot: Slot = {
        part: {
          original: m,
          slice: index,
          extended: origin.valuation === 'extended',
          receivedAt: origin.receivedAt,
          serials: [],
          quantity: '0',
          cents: 0,
        },
        used: previous.qty,
        left: free,
      };
      function add(serial: string | null, count: InstanceType<typeof Q>) {
        const batch = slice.batch ?? null;
        let group = groups.find((g) => g.line === line && g.batch === batch && g.serial === serial);
        if (!group) {
          group = {
            row: groups.length + 1,
            line,
            batch,
            serial,
            sku: l!.sku,
            name: l!.name,
            unit: l!.unit,
            baseUnit: l!.baseUnit,
            factor: l!.factor,
            available: '0',
          };
          groups.push(group);
          buckets.push([]);
        }
        group.available = count.plus(group.available).toFixed();
        buckets[group.row - 1]!.push(slot);
      }
      if (l.trackSerial) {
        ensure(free.isInteger() && total.lte(l.serials.length), conflict);
        for (const serial of l.serials.slice(offset, offset + free.toNumber())) {
          ensure(!tracked.has(serial), conflict);
          tracked.set(serial, m);
          add(serial, new Q(1));
        }
        offset += total.toNumber();
      } else if (free.gt(0)) add(null, free);
    }
    ensure(offset === l.serials.length && same(batches, l.batches), conflict);
  }
  // Replay terminal claims in posting order. Held units use up entitlement
  // but have no stock movement, monetary allocation or inventory valuation.
  function allocate(r: CustomerReturn) {
    const parts: Restoration[] = [];
    let last = 0;
    for (const x of r.lines) {
      const g = groups[x.row - 1];
      ensure(
        g &&
          x.row > last &&
          Object.entries(g).every(([k, v]) => x[k as keyof Group] === v) &&
          new Q(x.requested).lte(g.available),
        conflict,
      );
      last = x.row;
      const received = new Q(x.received ?? '0');
      const restore = new Q(r.status === 'Rejected' ? '0' : (x.condition?.restock ?? '0'));
      ensure(received.lte(x.requested) && restore.lte(received), conflict);
      g.available = new Q(g.available).minus(received).toFixed();
      for (const [n, count] of [restore, received.minus(restore)].entries()) {
        let need = count;
        for (const slot of buckets[x.row - 1]!) {
          if (need.isZero()) break;
          const take = Q.min(need, slot.left);
          if (take.isZero()) continue;
          const { part, used: before } = slot,
            slice = part.original.layersConsumed![part.slice]!;
          slot.left = slot.left.minus(take);
          slot.used = before.plus(take);
          need = need.minus(take);
          if (n === 0) {
            const value = (q: InstanceType<typeof Q>) =>
              cumulativeCents(slice.totalCost, qty(slice.quantity).toFixed(), q.toFixed());
            parts.push({
              ...part,
              serials: g.serial ? [g.serial] : [],
              quantity: take.toFixed(),
              cents: value(slot.used) - value(before),
            });
          }
        }
        ensure(need.isZero(), conflict);
      }
    }
    return parts;
  }
  const reports = new Map<string, ReturnType<typeof returnCosts.parse>>();
  let chain = digest(material);
  let last: CustomerReturn | undefined;
  for (const { seal, ...event } of events) {
    const r = returnRecord.parse(event.record);
    ensure(
      event.prior === chain &&
        seal === digest(event) &&
        event.sequence > handover!.sequence &&
        r.number === note.number &&
        r.version === note.version &&
        (last && !terminal(last)
          ? last.reference === r.reference && last.revision + 1 === r.revision
          : r.revision === 1),
      conflict,
    );
    chain = seal;
    last = r;
    if (!terminal(r)) continue;
    const parts = allocate(r);
    ensure(
      same(parts.map(trace), event.allocations) && parts.length === r.movements.length,
      conflict,
    );
    if (!parts.length) continue;
    const moves = await StockMovement.find({
      'sourceDoc.type': 'CUSTOMER_RETURN',
      'sourceDoc.id': event._id,
    })
      .session(s)
      .lean();
    const layers = await CostLayer.find({
      'sourceDoc.type': 'CUSTOMER_RETURN',
      'sourceDoc.id': event._id,
    })
      .session(s)
      .lean();
    const request = await PostingRequest.findById('rt:' + event._id + ':post')
      .session(s)
      .lean();
    ensure(
      moves.length === parts.length &&
        layers.length === parts.length &&
        request?.movementIds.length === parts.length,
      conflict,
    );
    const slices = parts.map((p, i) => {
      const move = moves.find((m) => m._id.equals(request.movementIds[i])),
        ref = r.movements[i]!;
      const layer = layers.find((l) => l._id.equals(move?.layerCreated)),
        source = p.original.layersConsumed![p.slice]!;
      ensure(
        move &&
          layer &&
          move.movementNo === ref.reference &&
          ref.quantity === p.quantity &&
          ref.line === Number(p.original.sourceDoc.lineId) &&
          move.sourceDoc.lineId === String(ref.line) &&
          move.movementType === 'SALE_RETURN' &&
          move.direction === 'IN' &&
          !move.reversalOf &&
          move.itemId.equals(p.original.itemId) &&
          move.sourceDoc.number === r.reference &&
          move.locationId.equals(r.destination.id) &&
          move.totalCost === p.cents &&
          qty(move.quantity).eq(p.quantity) &&
          move.batch === source.batch &&
          same(move.serialNumbers, p.serials) &&
          layer.createdFromLayerId?.equals(source.layerId) &&
          layer.locationId.equals(move.locationId) &&
          layer.itemId.equals(move.itemId) &&
          layer.unitCost === source.unitCost &&
          layer.batch === source.batch &&
          layer.sourceDoc.number === r.reference &&
          layer.originalValue === p.cents &&
          qty(layer.originalQty).eq(p.quantity) &&
          +layer.receivedAt === +move.postedAt,
        conflict,
      );
      for (const serial of p.serials) tracked.delete(serial);
      return {
        original: p.original.movementNo,
        reference: move.movementNo,
        quantity: p.quantity,
        restoredCents: p.cents,
      };
    });
    const { result } = await reconcileBalancesInSession(s, {
      locationId: r.destination.id,
      itemId: { $in: parts.map((p) => String(p.original.itemId)) },
    });
    ensure(!result.differences.length, conflict);
    reports.set(
      r.reference,
      returnCosts.parse({
        data: {
          reference: r.reference,
          reconciled: true,
          restoredCents: checkedCents(slices.reduce((a, b) => a + BigInt(b.restoredCents), 0n)),
          slices,
        },
      }),
    );
  }
  if (tracked.size) {
    const serials = await SerialNumber.find({ serialNo: { $in: [...tracked.keys()] } })
      .session(s)
      .lean();
    ensure(
      serials.length === tracked.size &&
        serials.every((v) => {
          const m = tracked.get(v.serialNo);
          return (
            m &&
            v.status === 'ISSUED' &&
            v.lastMovementId.equals(m._id) &&
            v.itemId.equals(m.itemId) &&
            v.locationId.equals(m.locationId)
          );
        }),
      conflict,
    );
  }
  async function posting(r: CustomerReturn) {
    const parts = allocate(r);
    if (parts.length)
      ensure(
        !(await StockCount.exists({
          locationId: r.destination.id,
          itemId: { $in: parts.map((p) => p.original.itemId) },
          activeKey: { $exists: true },
        }).session(s)),
        'Finish the active stock count before restocking.',
      );
    return { parts, allocations: parts.map(trace) };
  }
  return {
    chain,
    events,
    groups,
    reports,
    posting,
    handover: handover ? { reference: handover.reference, at: handover.at } : null,
  };
}
