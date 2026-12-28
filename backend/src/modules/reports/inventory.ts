import { Types, type ClientSession } from 'mongoose';
import { reportRange, type ReportQuery, type ReportRow } from '@ims/shared';
import { Item } from '../inventory/items/model.js';
import {
  StockMovement,
  StockBalance,
  SerialNumber,
  CostLayer,
} from '../inventory/engine/models.js';
import { remainingLayerValue, reconcileBalancesInSession } from '../inventory/engine/service.js';
import { availableQuantity } from '../sales/warehouses.js';
import { bounded, cap, check, decimal } from './common.js';
import type { Access } from './access.js';

export async function inventory(
  q: ReportQuery,
  actor: Access,
  s: ClientSession,
): Promise<ReportRow[]> {
  const search = q.item.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(search, 'i');
  const items = bounded(
    await Item.find({
      ...(search && { $or: [{ name: pattern }, { sku: pattern }] }),
      ...(['catalogue', 'low'].includes(q.kind) && { isActive: true }),
    })
      .select('name sku baseUnit reorderLevel reorderQty isActive')
      .limit(cap + 1)
      .session(s)
      .lean(),
  );
  const catalogue = new Map(items.map((i) => [String(i._id), i]));
  function describe(id: unknown) {
    const item = catalogue.get(String(id));
    check(item);
    return { sku: item.sku, name: item.name, unit: item.baseUnit };
  }
  const scope = { locationId: q.site, ...(search && { itemId: { $in: items.map((x) => x._id) } }) };
  if (q.kind === 'movements') {
    const postedAt = reportRange(q.from, q.to);
    const rows = bounded(
      await StockMovement.find({ ...scope, ...(Object.keys(postedAt).length && { postedAt }) })
        .select(
          'movementNo itemId postedAt direction quantity movementType sourceDoc.number batch layersConsumed.batch serialNumbers',
        )
        .limit(cap + 1)
        .session(s)
        .lean(),
    );
    return rows.map((m) => ({
      ...describe(m.itemId),
      ref: m.movementNo,
      at: m.postedAt.toISOString(),
      status: m.movementType,
      detail: m.sourceDoc.number,
      tracking: [m.batch, ...(m.layersConsumed ?? []).map((l) => l.batch), ...m.serialNumbers]
        .filter(Boolean)
        .join(' · '),
      amounts: { [m.direction === 'IN' ? 'incoming' : 'outgoing']: decimal(m.quantity).toFixed() },
    }));
  }
  if (q.kind === 'valuation') {
    const filter = { locationId: q.site, itemId: { $in: [...catalogue.keys()] } };
    const result = await reconcileBalancesInSession(s, filter);
    check(!result.result.differences.length);
    const layers = bounded(
      await CostLayer.find({ ...scope, remainingQty: { $gt: Types.Decimal128.fromString('0') } })
        .sort({ receivedAt: 1, _id: 1 })
        .limit(cap + 1)
        .session(s)
        .lean(),
    );
    return layers.map((l) => ({
      ...describe(l.itemId),
      ref: l.sourceDoc.number,
      status: 'Reconciled',
      at: l.receivedAt.toISOString(),
      tracking: l.batch ?? '',
      detail:
        'Layer ' +
        String(l._id) +
        (l.createdFromLayerId ? ' · From ' + String(l.createdFromLayerId) : ''),
      amounts: { remaining: decimal(l.remainingQty).toFixed() },
      money: { value: remainingLayerValue(l) },
    }));
  }
  const balances = bounded(
    await StockBalance.find({ ...scope, itemId: { $in: items.map((x) => x._id) } })
      .select('itemId onHand reserved')
      .limit(cap + 1)
      .session(s)
      .lean(),
  );
  const positions = new Map(balances.map((b) => [String(b.itemId), b]));
  const tracking = new Map<string, string[]>();
  if (actor.canTrack && q.kind !== 'catalogue') {
    const where = { locationId: q.site, itemId: { $in: balances.map((b) => b.itemId) } };
    for (const l of bounded(
      await CostLayer.find({
        ...where,
        remainingQty: { $gt: Types.Decimal128.fromString('0') },
        batch: { $exists: true },
      })
        .select('itemId batch remainingQty')
        .session(s)
        .limit(cap + 1)
        .lean(),
    )) {
      const key = String(l.itemId),
        rows = tracking.get(key) ?? [];
      rows.push('Batch ' + l.batch + ' × ' + decimal(l.remainingQty).toFixed());
      tracking.set(key, rows);
    }
    for (const serial of bounded(
      await SerialNumber.find({ ...where, status: 'IN_STOCK' })
        .select('itemId serialNo')
        .limit(cap + 1)
        .session(s)
        .lean(),
    )) {
      const key = String(serial.itemId),
        rows = tracking.get(key) ?? [];
      rows.push('Serial ' + serial.serialNo);
      tracking.set(key, rows);
    }
  }
  const rows: ReportRow[] = [];
  for (const [id, item] of catalogue) {
    const balance = positions.get(id),
      base = { ...describe(id), ref: item.sku };
    if (q.kind === 'catalogue') {
      if (!balance) rows.push({ ...base, status: 'No site balance', amounts: {} });
      continue;
    }
    if (!balance) continue;
    const available = availableQuantity(balance);
    const low = !!(item.isActive && item.reorderLevel && available.lte(item.reorderLevel));
    if (q.kind === 'low' && !low) continue;
    rows.push({
      ...base,
      status: !item.isActive
        ? 'Inactive'
        : low
          ? 'Low stock'
          : item.reorderLevel
            ? 'Above level'
            : 'Level unset',
      detail: [
        item.reorderLevel && 'Reorder level ' + item.reorderLevel + ' ' + item.baseUnit,
        item.reorderQty && 'Reorder quantity ' + item.reorderQty + ' ' + item.baseUnit,
      ]
        .filter(Boolean)
        .join(' · '),
      tracking: (tracking.get(id) ?? []).sort().join(' · '),
      amounts: {
        onHand: decimal(balance.onHand).toFixed(),
        reserved: decimal(balance.reserved).toFixed(),
        available: available.toFixed(),
      },
    });
  }
  return rows;
}
