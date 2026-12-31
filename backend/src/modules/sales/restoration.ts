import {
  cumulativeCents,
  plannedBase,
  postedDelivery,
  correctionPreview,
  correctionCosts,
  checkedCents,
  type CorrectionInput,
  type CorrectionRecord,
} from '@ims/shared';
import type { ClientSession } from 'mongoose';
import { digest } from '../customers/directory.js';
import { Item } from '../inventory/items/model.js';
import { StockCount } from '../inventory/count-model.js';
import {
  StockBalance,
  StockMovement,
  SerialNumber,
  CostLayer,
  type StockMovementDoc,
} from '../inventory/engine/models.js';
import type { Restoration } from '../inventory/engine/service.js';
import type { ReviewContext } from './review-access.js';
import { issueTable, type Posted } from './issue-store.js';
import { financialEvidence } from './issues.js';
import { SaleQuantity as Q } from './warehouses.js';
import { ensure } from './delivery-plan.js';
import { inconsistent, remainingFor, type Correction } from './correction-store.js';
import type { StoredOrder } from './order-store.js';

const blocked =
  'Later activity, a count or reserved stock prevents this correction. Ask a supervisor to reconcile.';
const tracking =
  'Tracking evidence has changed. Verify batches and serials at the original warehouse.';
const equal = (a: unknown, b: unknown) => digest(a) === digest(b);
const lineNumber = (m: StockMovementDoc) => Number(m.sourceDoc.lineId);
const amount = (v: { toString(): string }) => new Q(v.toString());

// Check the physical compensations independently of the request history.
// A missing link cannot silently make the original units available again.
export async function restorationLedger(row: Posted, events: Correction[], s: ClientSession) {
  const original = await financialEvidence(row, s);
  const issued = await StockMovement.find({
    'sourceDoc.type': 'SALES_DELIVERY',
    'sourceDoc.id': row._id,
    locationId: row.warehouseId,
  })
    .sort({ 'sourceDoc.lineId': 1 })
    .session(s)
    .lean();
  ensure(issued.length === row.note.movements.length, inconsistent);
  const returns = await StockMovement.find({
    locationId: row.warehouseId,
    reversalOf: { $in: issued.map((m) => m._id) },
  })
    .session(s)
    .lean();
  const posted = events.filter((e) => e.record.status === 'Posted');
  const layers = await CostLayer.find({
    locationId: row.warehouseId,
    _id: { $in: returns.flatMap((m) => (m.layerCreated ? [m.layerCreated] : [])) },
  })
    .session(s)
    .lean();
  const consumed = new Map<string, { qty: InstanceType<typeof Q>; value: number }>();
  const key = (m: StockMovementDoc, i: number) => m.movementNo + '/' + i;
  const seen = new Set<string>();
  const ages = await CostLayer.find({
    locationId: row.warehouseId,
    _id: { $in: layers.flatMap((l) => (l.createdFromLayerId ? [l.createdFromLayerId] : [])) },
  })
    .select('receivedAt valuation')
    .session(s)
    .lean();
  let net = BigInt(original.data.actualCents);
  const reports = new Map<string, ReturnType<typeof correctionCosts.parse>>();
  for (const event of posted) {
    const { record, allocations } = event;
    ensure(
      record.movements.length === allocations.length &&
        record.number === row.note.number &&
        record.version === row.note.version,
      inconsistent,
    );
    const slices = record.movements.map(({ reference, line, quantity }, i) => {
      const entry = allocations[i]!;
      const out = issued.find((m) => lineNumber(m) === line);
      const source = out?.layersConsumed?.[entry.slice];
      const m = returns.find((v) => v.movementNo === reference);
      const layer = layers.find((l) => l._id.equals(m?.layerCreated));
      const origin = ages.find((l) => l._id.equals(source?.layerId));
      ensure(
        out &&
          source &&
          m &&
          layer &&
          origin &&
          origin.receivedAt.getTime() === layer.receivedAt.getTime() &&
          layer.valuation === origin.valuation &&
          layer.unitCost === source.unitCost &&
          layer.sourceDoc.id === event._id &&
          layer.sourceDoc.number === record.reference &&
          !seen.has(reference) &&
          entry.line === line &&
          entry.source === String(source.layerId) &&
          m.reversalOf?.equals(out._id) &&
          m.direction === 'IN' &&
          m.movementType === 'SALE_REVERSAL' &&
          m.sourceDoc.type === 'DELIVERY_REVERSAL' &&
          m.sourceDoc.number === record.reference &&
          m.sourceDoc.id === event._id &&
          lineNumber(m) === line &&
          m.locationId.equals(out.locationId) &&
          m.itemId.equals(out.itemId) &&
          m.batch === source.batch &&
          layer.createdFromLayerId?.equals(source.layerId) &&
          layer.itemId.equals(m.itemId) &&
          layer.locationId.equals(m.locationId) &&
          layer.originalValue === entry.cents &&
          amount(layer.originalQty).eq(quantity) &&
          layer.batch === source.batch &&
          amount(m.quantity).eq(quantity) &&
          m.totalCost === entry.cents,
        inconsistent,
      );
      seen.add(reference);
      const k = key(out, entry.slice),
        prior = consumed.get(k) ?? { qty: new Q(0), value: 0 };
      const qty = prior.qty.plus(quantity),
        value = prior.value + entry.cents;
      ensure(
        qty.lte(amount(source.quantity)) &&
          value ===
            cumulativeCents(source.totalCost, amount(source.quantity).toFixed(), qty.toFixed()),
        inconsistent,
      );
      consumed.set(k, { qty, value });
      net -= BigInt(entry.cents);
      return { original: out.movementNo, reference, quantity, restoredCents: entry.cents };
    });
    for (const line of record.lines) {
      const linked = record.movements.filter((m) => m.line === line.line);
      const serials = linked.flatMap(
        (l) => returns.find((m) => m.movementNo === l.reference)!.serialNumbers,
      );
      ensure(
        equal(serials, line.serials) &&
          linked.reduce((n, m) => n.plus(m.quantity), new Q(0)).eq(line.restore) &&
          new Q(line.quantity).times(line.factor).eq(line.restore),
        inconsistent,
      );
    }
    ensure(net >= 0n, inconsistent);
    reports.set(
      record.reference,
      correctionCosts.parse({
        data: {
          reference: record.reference,
          reconciled: true,
          originalCents: original.data.actualCents,
          netCents: checkedCents(net),
          restoredCents: checkedCents(slices.reduce((n, p) => n + BigInt(p.restoredCents), 0n)),
          slices,
        },
      }),
    );
  }
  ensure(seen.size === returns.length, inconsistent);
  return {
    issued,
    reports,
    used: (m: StockMovementDoc, i: number) =>
      consumed.get(key(m, i)) ?? { qty: new Q(0), value: 0 },
    returns,
  };
}

export async function planRestoration(
  ctx: ReviewContext,
  s: ClientSession,
  order: StoredOrder,
  row: Posted,
  events: Correction[],
  input: CorrectionInput,
) {
  const note = postedDelivery.parse(row.note),
    { warehouseId, orderId } = row;
  ensure(
    ctx.trial.clearForCorrection?.(orderId, row._id) === true &&
      !(await ctx.trial.db
        .collection('sales_review_events')
        .findOne(
          { deliveryId: row._id, kind: { $in: ['customer-handover', 'customer-return'] } },
          { session: s, projection: { _id: 1 } },
        )),
    'Dispatch or financial clearance is missing. Customer returns need a separate process.',
  );
  ensure(
    !(await issueTable(ctx.trial.db).findOne(
      { orderId, 'note.version': { $gt: note.version } },
      { session: s, projection: { _id: 1 } },
    )),
    'A later delivery exists. Review the order with a supervisor.',
  );
  const { issued, returns, used } = await restorationLedger(row, events, s);
  const remaining = remainingFor(note, events);
  const lines: CorrectionRecord['lines'] = [],
    parts: Restoration[] = [];
  const evidence: unknown[] = [];
  ensure(
    input.lines.length === note.content.lines.length,
    'Include all original lines, using zero to skip a line.',
  );
  for (const [i, l] of note.content.lines.entries()) {
    const choice = input.lines[i]!,
      left = remaining[i]!,
      source = order.review.draft.lines[i]!;
    const base = plannedBase(choice.quantity, l);
    ensure(
      choice.line === l.line && l.line === i + 1 && base !== null,
      'Check line order and use the original selling units. Packs and serials must be whole.',
    );
    if (base === '0') continue;
    const need = new Q(base);
    ensure(need.lte(left.base), 'Quantity exceeds the remaining issue on line ' + l.line + '.');
    const m = issued.find((m) => lineNumber(m) === l.line);
    ensure(
      m?.layersConsumed?.length &&
        m.locationId.toString() === warehouseId &&
        String(m.itemId) === source.itemId &&
        source.sku === l.sku &&
        source.unit === l.unit &&
        source.baseUnit === l.baseUnit &&
        source.factor === l.factor &&
        source.trackSerial === l.trackSerial &&
        source.trackBatch === l.trackBatch &&
        !(l.trackSerial && l.trackBatch) &&
        plannedBase(l.planned, l) === l.plannedBase &&
        amount(m.quantity).eq(l.plannedBase) &&
        equal(m.serialNumbers, l.serials),
      inconsistent,
    );
    const scope = { itemId: m.itemId, locationId: m.locationId };
    const item = await Item.findById(m.itemId)
      .select('baseUnit trackSerial trackBatch isActive')
      .session(s)
      .lean();
    ensure(
      item?.isActive &&
        item.baseUnit === l.baseUnit &&
        item.trackSerial === l.trackSerial &&
        item.trackBatch === l.trackBatch,
      tracking,
    );
    const balance = await StockBalance.findOne(scope).session(s).lean();
    ensure(
      balance &&
        amount(balance.reserved).isZero() &&
        !(await StockCount.exists({
          ...scope,
          $or: [
            { activeKey: { $exists: true } },
            { frozenAt: { $gte: m.postedAt } },
            { postedAt: { $gte: m.postedAt } },
          ],
        }).session(s)),
      blocked,
    );
    ensure(
      !(await StockMovement.exists({
        ...scope,
        postedAt: { $gte: m.postedAt },
        _id: { $nin: [...issued, ...returns].map((x) => x._id) },
      }).session(s)),
      blocked,
    );
    const origins = await CostLayer.find({
      ...scope,
      _id: { $in: m.layersConsumed.map((v) => v.layerId) },
    })
      .sort({ _id: 1 })
      .session(s)
      .lean();
    ensure(origins.length === m.layersConsumed.length, inconsistent);
    evidence.push([m, item, balance, origins]);
    const originalBatches: typeof l.batches = [];
    for (const slice of m.layersConsumed) {
      if (!l.trackBatch) {
        ensure(!slice.batch, tracking);
        continue;
      }
      ensure(slice.batch && slice.batch.trim(), tracking);
      const last = originalBatches.at(-1);
      if (last?.batch === slice.batch)
        last.quantity = new Q(last.quantity).plus(amount(slice.quantity)).toFixed();
      else originalBatches.push({ batch: slice.batch, quantity: amount(slice.quantity).toFixed() });
    }
    ensure(equal(originalBatches, l.batches), tracking);
    const batches: typeof l.batches = [],
      serials: string[] = [];
    let outstanding = need,
      end = amount(m.quantity),
      unrestored = new Q(0);
    // Walk the recorded consumption backwards. Compute a cumulative integer target
    // before subtracting previously restored cents, including the final residual.
    for (let j = m.layersConsumed.length - 1; j >= 0; j--) {
      const slice = m.layersConsumed[j]!,
        total = amount(slice.quantity),
        prior = used(m, j);
      const origin = origins.find((o) => o._id.equals(slice.layerId));
      ensure(
        origin &&
          origin.batch === slice.batch &&
          origin.unitCost === slice.unitCost &&
          !origin.costHistory.some((h) => h.at >= m.postedAt) &&
          total.gt(0) &&
          (!l.trackSerial || total.isInteger()),
        tracking,
      );
      const free = total.minus(prior.qty);
      unrestored = unrestored.plus(free);
      const take = Q.min(free, outstanding);
      if (take.gt(0)) {
        const cents =
          cumulativeCents(slice.totalCost, total.toFixed(), prior.qty.plus(take).toFixed()) -
          prior.value;
        const stop = end.minus(prior.qty);
        const pieces = l.trackSerial
          ? l.serials.slice(stop.minus(take).toNumber(), stop.toNumber())
          : [];
        ensure(!l.trackSerial || take.eq(pieces.length), tracking);
        serials.push(...pieces);
        if (slice.batch) batches.push({ batch: slice.batch, quantity: take.toFixed() });
        parts.push({
          original: m,
          slice: j,
          quantity: take.toFixed(),
          cents,
          serials: pieces,
          receivedAt: origin.receivedAt,
          extended: origin.valuation === 'extended',
        });
        outstanding = outstanding.minus(take);
      }
      end = end.minus(total);
    }
    ensure(end.isZero() && outstanding.isZero() && unrestored.eq(left.base), inconsistent);
    if (l.trackSerial) {
      ensure(
        amount(m.quantity).eq(l.serials.length) &&
          new Set(l.serials).size === l.serials.length &&
          amount(balance.onHand).eq(
            await SerialNumber.countDocuments({ ...scope, status: 'IN_STOCK' }).session(s),
          ) &&
          (await SerialNumber.countDocuments({
            ...scope,
            status: 'ISSUED',
            lastMovementId: m._id,
            serialNo: { $in: serials },
          }).session(s)) === serials.length,
        tracking,
      );
    } else ensure(!l.serials.length, tracking);
    lines.push({
      line: l.line,
      original: m.movementNo,
      sku: l.sku,
      name: l.name,
      unit: l.unit,
      baseUnit: l.baseUnit,
      factor: l.factor,
      issued: l.planned,
      before: left.base,
      quantity: choice.quantity,
      restore: base,
      left: new Q(left.base).minus(base).toFixed(),
      serials,
      batches,
    });
  }
  ensure(parts.length, 'Enter a positive quantity on at least one line.');
  const data = { ...input, order: note.content.number, warehouse: note.content.warehouse, lines };
  const binding = digest([
    order,
    row,
    remaining,
    data,
    evidence,
    parts.map((p) => [p.slice, p.quantity, p.cents]),
  ]);
  return { preview: correctionPreview.parse({ data, binding }), parts };
}
