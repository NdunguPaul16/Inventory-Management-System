import type { ClientSession } from 'mongoose';
import type { ClosePosition } from '@ims/shared';
import { StockMovement, CostLayer } from '../inventory/engine/models.js';
import { reconcileBalancesInSession } from '../inventory/engine/service.js';
import { siteFilter } from '../inventory/visibility.js';
import { Item } from '../inventory/items/model.js';
import { bounded, cap, decimal, check, group } from './common.js';
import { SaleQuantity as Q } from '../sales/warehouses.js';
import { cents } from './day-orders.js';

// A correction can restore the original layer date. Use the inbound posting time
// to establish when the restored value actually re-entered this warehouse.
export async function dayStock(s: ClientSession, site: string, start: number, end: number) {
  const moves = bounded(
    await StockMovement.find({ locationId: site, postedAt: { $lt: new Date(end) } })
      .sort({ postedAt: 1, _id: 1 })
      .limit(cap + 1)
      .session(s)
      .lean(),
  );
  const ids = moves.flatMap((m) => (m.layerCreated ? [m.layerCreated] : []));
  const layers = await CostLayer.find({ locationId: site, _id: { $in: ids } })
    .session(s)
    .lean();
  const byId = new Map(layers.map((l) => [String(l._id), l]));
  check(ids.length === layers.length);
  const items = group(moves, (m) => String(m.itemId));
  const catalogue = await Item.find({ _id: { $in: [...items.keys()] } })
    .select('sku baseUnit')
    .session(s)
    .lean();
  const rows: ClosePosition[] = [];
  for (const [id, entries] of items) {
    const item = catalogue.find((i) => String(i._id) === id);
    check(item);
    let opening = new Q(0),
      incoming = new Q(0),
      outgoing = new Q(0),
      fifo = new Q(0);
    let a = 0n,
      b = 0n,
      c = 0n,
      d = 0n;
    const pool = new Map<string, { qty: InstanceType<typeof Q>; value: bigint }>();
    for (const m of entries) {
      const q = decimal(m.quantity),
        v = BigInt(m.totalCost),
        plus = m.direction === 'IN';
      if (+m.postedAt < start) {
        opening = plus ? opening.plus(q) : opening.minus(q);
        a += plus ? v : -v;
      } else if (plus) {
        incoming = incoming.plus(q);
        b += v;
      } else {
        outgoing = outgoing.plus(q);
        c += v;
      }
      if (!plus) continue;
      const key = String(m.layerCreated),
        l = byId.get(key);
      check(
        l &&
          String(l.itemId) === id &&
          l.originalValue === m.totalCost &&
          decimal(l.originalQty).eq(q) &&
          l.sourceDoc.id === m.sourceDoc.id &&
          !pool.has(key),
      );
      pool.set(key, { qty: decimal(l.originalQty), value: BigInt(l.originalValue) });
    }
    for (const m of entries) {
      if (m.direction !== 'OUT') continue;
      let qty = new Q(0),
        cost = 0n;
      for (const part of m.layersConsumed ?? []) {
        const slot = pool.get(String(part.layerId));
        check(slot);
        const n = decimal(part.quantity),
          value = BigInt(part.totalCost);
        slot.qty = slot.qty.minus(n);
        slot.value -= value;
        check(slot.qty.gte(0) && slot.value >= 0n);
        qty = qty.plus(n);
        cost += value;
      }
      check(qty.eq(decimal(m.quantity)) && cost === BigInt(m.totalCost));
    }
    for (const slot of pool.values()) {
      fifo = fifo.plus(slot.qty);
      d += slot.value;
    }
    const closing = opening.plus(incoming).minus(outgoing);
    check(closing.eq(fifo) && a + b - c === d);
    rows.push({
      sku: item.sku,
      unit: item.baseUnit,
      opening: opening.toFixed(),
      incoming: incoming.toFixed(),
      outgoing: outgoing.toFixed(),
      closing: closing.toFixed(),
      fifo: fifo.toFixed(),
      openingCents: cents(a),
      inCents: cents(b),
      outCents: cents(c),
      closingCents: cents(a + b - c),
      fifoCents: cents(d),
    });
  }
  const live = await reconcileBalancesInSession(s, siteFilter([site]));
  check(!live.result.differences.length);
  return rows;
}
