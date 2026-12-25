import mongoose, { type ClientSession } from 'mongoose';
import { Decimal } from 'decimal.js';
import type { SalesAvailabilityInput, SaleSnapshot } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { StockBalance } from '../inventory/engine/models.js';
import { Location } from '../inventory/locations/model.js';
import { checkSite, type StockSites } from '../inventory/visibility.js';
import { readDraft, type DraftScope } from './directory.js';

const active = { isActive: true, type: 'WAREHOUSE' } as const;
export const SaleQuantity = Decimal.clone({ precision: 180, rounding: Decimal.ROUND_HALF_UP });

export async function warehouseOptions(sites: StockSites, session?: ClientSession) {
  const allowed = sites === 'all' ? {} : { _id: { $in: [...sites] } };
  const rows = await Location.find({ ...active, ...allowed })
    .select('code name')
    .session(session ?? null)
    .sort({ code: 1, _id: 1 })
    .lean();
  return rows.map((row) => ({ id: String(row._id), code: row.code, name: row.name }));
}

export async function requireWarehouse(sites: StockSites, id: string, session: ClientSession) {
  checkSite(sites, id);
  const warehouse = await Location.findOne({ ...active, _id: id })
    .select('code name updatedAt')
    .session(session)
    .lean();
  if (!warehouse) throw AppError.forbidden('Stock location unavailable.');
  return warehouse;
}

export function demand(draft: SaleSnapshot) {
  const amounts = new Map<string, Decimal>();
  for (const line of draft.lines) {
    const next = (amounts.get(line.itemId) ?? new SaleQuantity(0)).plus(line.baseQuantity);
    if (!next.isFinite() || next.lte(0) || next.sd() > 34)
      throw AppError.conflict('Check draft quantities.');
    amounts.set(line.itemId, next);
  }
  return amounts;
}
export function availableQuantity(stock: {
  onHand: { toString(): string };
  reserved: { toString(): string };
}) {
  const onHand = new SaleQuantity(stock.onHand.toString()),
    reserved = new SaleQuantity(stock.reserved.toString());
  if (!onHand.isFinite() || !reserved.isFinite() || reserved.lt(0) || reserved.gt(onHand))
    throw AppError.conflict('Check stock records.');
  return onHand.minus(reserved);
}

export async function availability(
  scope: DraftScope,
  id: string,
  sites: StockSites,
  input: SalesAvailabilityInput,
) {
  return mongoose.connection.transaction(
    async (session) => {
      const { version, warehouseId } = input;
      const draft = await readDraft(scope, id, undefined, session);
      if (draft.version !== version) throw AppError.conflict('Reopen the current draft.');
      await requireWarehouse(sites, warehouseId, session);
      const required = demand(draft);
      const balances = await StockBalance.find({
        locationId: warehouseId,
        itemId: { $in: [...required.keys()] },
      })
        .select('itemId onHand reserved')
        .session(session)
        .lean();
      const available = new Map(balances.map((b) => [String(b.itemId), availableQuantity(b)]));
      const rows = Array.from(required, ([itemId, qty]) => {
        const { sku, baseUnit } = draft.lines.find((l) => l.itemId === itemId)!;
        const free = available.get(itemId) ?? new SaleQuantity(0);
        return {
          itemId,
          sku,
          baseUnit,
          required: qty.toFixed(),
          available: free.toFixed(),
          enough: free.gte(qty),
        };
      });
      return { warehouseId, version, rows };
    },
    { readConcern: { level: 'snapshot' } },
  );
}
