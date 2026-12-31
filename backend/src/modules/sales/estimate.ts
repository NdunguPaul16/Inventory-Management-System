import type { ClientSession } from 'mongoose';
import { checkedCents, type SaleSnapshot } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import { StockBalance, SerialNumber, CostLayer } from '../inventory/engine/models.js';
import { fifoSlice, reconcileBalancesInSession } from '../inventory/engine/service.js';
import { stockDecimal128 } from '../inventory/quantity.js';
import type { StockSites } from '../inventory/visibility.js';
import { SaleQuantity, availableQuantity, demand, requireWarehouse } from './warehouses.js';
import { revalidateDraft } from './service.js';

function check(ok: unknown): asserts ok {
  if (!ok) throw AppError.conflict('Stock evidence is incomplete. Request a fresh check.');
}
const money = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

// One transaction snapshot. Only local copies advance between lines. The post service
// will determine actual cost at fulfillment, independently of this estimate.
export async function estimate(
  draft: SaleSnapshot,
  warehouseId: string,
  sites: StockSites,
  session: ClientSession,
) {
  await revalidateDraft(draft, session);
  return estimateStock(draft, warehouseId, sites, session);
}

// Confirmed orders have immutable unit and price snapshots. Reuse the same FIFO
// simulation for their outstanding demand without repricing or editing the draft.
export async function estimateStock(
  draft: SaleSnapshot,
  warehouseId: string,
  sites: StockSites,
  session: ClientSession,
) {
  const site = await requireWarehouse(sites, warehouseId, session);
  const required = demand(draft);
  const filter = { locationId: warehouseId, itemId: { $in: [...required.keys()] } };
  const { result } = await reconcileBalancesInSession(session, filter);
  check(!result.differences.length);
  const balances = await StockBalance.find(filter).sort({ itemId: 1 }).session(session).lean();
  const layers = await CostLayer.find(filter)
    .sort({ receivedAt: 1, _id: 1 })
    .session(session)
    .lean();
  const serials = await SerialNumber.find({ ...filter, status: 'IN_STOCK' })
    .select('_id itemId lastMovementId serialNo')
    .sort({ _id: 1 })
    .session(session)
    .lean();
  const evidence = digest([site, balances, layers, serials]);
  for (const [itemId, qty] of required) {
    const stock = balances.find((b) => String(b.itemId) === itemId);
    check(stock && availableQuantity(stock).gte(qty) && money(stock.value));
    // There is no authoritative reservation-to-layer mapping yet.
    check(new SaleQuantity(stock.reserved.toString()).isZero());
    const item = draft.lines.find((l) => l.itemId === itemId)!;
    const units = serials.filter((s) => String(s.itemId) === itemId);
    check(!item.trackSerial || !item.trackBatch);
    if (item.trackSerial)
      check(
        new SaleQuantity(stock.onHand.toString()).eq(units.length) &&
          units.every((u) => u.serialNo && u.lastMovementId),
      );
    else check(!units.length);
    for (const layer of layers.filter((l) => String(l.itemId) === itemId)) {
      const left = new SaleQuantity(layer.remainingQty.toString()),
        original = new SaleQuantity(layer.originalQty.toString());
      check(
        left.isFinite() &&
          left.gte(0) &&
          original.isFinite() &&
          original.gt(0) &&
          left.lte(original),
      );
      if (!left.isZero()) {
        check(
          money(layer.originalValue) &&
            money(layer.remainingValue) &&
            money(layer.unitCost) &&
            layer.receivedAt instanceof Date &&
            Number.isFinite(layer.receivedAt.getTime()),
        );
        check(layer.valuation === undefined || layer.valuation === 'extended');
        check(!item.trackBatch || layer.batch?.trim());
        check(!item.trackSerial || left.isInteger());
      } else check(layer.remainingValue === 0);
    }
  }
  const lines = draft.lines.map((line) => {
    let needed = new SaleQuantity(line.baseQuantity),
      cost = 0n;
    const slices: { layerId: string; quantity: string; costCents: number; receivedAt: string }[] =
      [];
    for (const layer of layers) {
      if (needed.isZero()) break;
      if (String(layer.itemId) !== line.itemId) continue;
      const take = SaleQuantity.min(needed, new SaleQuantity(layer.remainingQty.toString()));
      if (take.isZero()) continue;
      const { nextRemaining, nextValue, sliceCost } = fifoSlice(layer, take);
      check(money(sliceCost));
      cost += BigInt(sliceCost);
      slices.push({
        layerId: String(layer._id),
        quantity: take.toFixed(),
        costCents: sliceCost,
        receivedAt: layer.receivedAt.toISOString(),
      });
      layer.remainingQty = stockDecimal128(nextRemaining);
      layer.remainingValue = nextValue;
      needed = needed.minus(take);
    }
    check(needed.isZero());
    return { costCents: checkedCents(cost), slices };
  });
  return { evidence, warehouse: site.name, lines };
}
