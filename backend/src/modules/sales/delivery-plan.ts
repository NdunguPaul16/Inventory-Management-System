import type { ClientSession } from 'mongoose';
import { deliveryContent, plannedBase, type DeliveryPlan, type DeliveryContent } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { CostLayer, SerialNumber } from '../inventory/engine/models.js';
import { reconcileBalancesInSession } from '../inventory/engine/service.js';
import { digest } from '../customers/directory.js';
import { SaleQuantity } from './warehouses.js';
import { pickingSnapshot } from './picking.js';
import type { ReviewContext } from './review-access.js';
import type { requireOrders } from './order-store.js';

export class DeliveryConflict extends AppError {
  constructor(message: string) {
    super(409, 'CONFLICT', message);
  }
}
export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new DeliveryConflict(message);
}

// Check only the proposed quantities. An omitted earlier line must not steal coverage
// from a later request for the same product. No valuation fields enter the response.
export async function prepareDelivery(
  ctx: ReviewContext,
  session: ClientSession,
  orders: Awaited<ReturnType<typeof requireOrders>>,
  id: string,
  plan: DeliveryPlan,
) {
  const {
    preview: { data: order },
    warehouseId,
    itemIds,
  } = await pickingSnapshot(ctx, id, session, orders);
  ensure(plan.lines.length === order.lines.length, 'Review all order lines.');
  const selected = plan.lines.filter((l) => /[1-9]/.test(l.quantity));
  ensure(
    plan.lines.every((l, i) => l.line === i + 1),
    'Review the sequence of the order lines.',
  );
  ensure(selected.length, 'Enter a delivery quantity on at least one line.');
  const ids = [
    ...new Set(selected.map((l) => itemIds[l.line - 1]).filter((v): v is string => !!v)),
  ];
  const filter = { locationId: warehouseId, itemId: { $in: ids } };
  const { result } = await reconcileBalancesInSession(session, filter);
  ensure(!result.differences.length, 'Stock needs reconciliation before preparation.');
  const layers = await CostLayer.find(filter)
    .select('itemId batch remainingQty receivedAt')
    .sort({ receivedAt: 1, _id: 1 })
    .session(session)
    .lean();
  const available = layers.map((l) => ({
    itemId: String(l.itemId),
    batch: l.batch,
    qty: new SaleQuantity(l.remainingQty.toString()),
  }));
  const used = new Set<string>();
  const lines: DeliveryContent['lines'] = [];
  for (const [i, source] of order.lines.entries()) {
    const input = plan.lines[i]!,
      itemId = itemIds[i]!,
      ref = 'Line ' + (i + 1);
    const {
      sku,
      name,
      quantity,
      unit,
      baseUnit,
      baseQuantity,
      factor,
      trackSerial,
      trackBatch,
      delivered,
      outstanding,
    } = source;
    const base = plannedBase(input.quantity, source);
    ensure(
      input.line === i + 1 && base !== null,
      ref + ' needs a valid quantity in the original selling unit.',
    );
    const need = new SaleQuantity(base);
    ensure(need.lte(outstanding), ref + ' exceeds the outstanding quantity.');
    ensure(!(trackBatch && trackSerial), ref + ' needs a tracking review.');
    ensure(
      trackSerial ? need.eq(input.serials.length) : !input.serials.length,
      ref + ' needs one serial per tracked piece only.',
    );
    if (!need.isZero()) {
      ensure(
        new SaleQuantity(source.reserved).isZero(),
        ref + ' has reserved stock. Review the warehouse balance first.',
      );
      ensure(need.lte(source.available), ref + ' exceeds available stock.');
    }
    for (const serial of input.serials) {
      ensure(!used.has(serial), ref + ' repeats a serial number.');
      used.add(serial);
    }
    if (input.serials.length) {
      const found = await SerialNumber.countDocuments({
        itemId,
        locationId: warehouseId,
        status: 'IN_STOCK',
        serialNo: { $in: input.serials },
      }).session(session);
      ensure(
        found === input.serials.length,
        ref + ' has unavailable serials. Check the item and warehouse.',
      );
    }
    const batches: DeliveryContent['lines'][number]['batches'] = [];
    let left = need;
    for (const layer of available) {
      if (left.isZero()) break;
      if (layer.itemId !== itemId || layer.qty.isZero()) continue;
      ensure(layer.qty.isFinite() && layer.qty.gt(0), ref + ' has inconsistent stock.');
      const take = SaleQuantity.min(layer.qty, left);
      if (trackBatch) {
        ensure(
          layer.batch?.trim() && layer.batch.trim() === layer.batch,
          ref + ' needs a verified batch reference.',
        );
        const prior = batches.at(-1);
        if (prior?.batch === layer.batch)
          prior.quantity = new SaleQuantity(prior.quantity).plus(take).toFixed();
        else batches.push({ batch: layer.batch, quantity: take.toFixed() });
      }
      layer.qty = layer.qty.minus(take);
      left = left.minus(take);
    }
    ensure(left.isZero(), ref + ' has insufficient stock across the proposed lines.');
    lines.push({
      sku,
      name,
      quantity,
      unit,
      baseUnit,
      baseQuantity,
      factor,
      trackSerial,
      trackBatch,
      delivered,
      outstanding,
      line: i + 1,
      planned: input.quantity,
      plannedBase: base,
      remaining: new SaleQuantity(outstanding).minus(need).toFixed(),
      serials: input.serials,
      batches,
    });
  }
  const data = deliveryContent.parse({ ...order, lines });
  return {
    data,
    itemIds,
    proof: digest([data, itemIds, warehouseId, order.lines.map((l) => [l.onHand, l.reserved])]),
  };
}
