import { Types } from 'mongoose';
import { saleItem, saleUnits, type SaleQuery, type SaleItem } from '@ims/shared';
import { Item, type ItemDoc } from '../inventory/items/model.js';
// Never consult balances, layers, warehouses, acquisition prices or margins.
export const catalogFields =
  'sku name baseUnit unitConversions trackSerial trackBatch isActive updatedAt';
const stockTypes: ItemDoc['type'][] = [
  'RAW_MATERIAL',
  'COMPONENT',
  'FINISHED_GOOD',
  'TRADING_GOOD',
  'CONSUMABLE',
];
export const eligible = { isActive: true, type: { $in: stockTypes } };
export function option(row: ItemDoc & { _id: Types.ObjectId }): SaleItem {
  return saleItem.parse({
    id: String(row._id),
    sku: row.sku,
    name: row.name,
    baseUnit: row.baseUnit,
    trackSerial: row.trackSerial,
    trackBatch: row.trackBatch,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
    unitConversions: row.unitConversions.map(({ unit, baseQuantity }) => ({ unit, baseQuantity })),
  });
}
export async function findSaleItems({ q, cursor, limit }: SaleQuery) {
  const literal = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const rows = await Item.find({
    ...eligible,
    ...(cursor && { _id: { $lt: new Types.ObjectId(cursor) } }),
    ...(q && { $or: [{ name: literal }, { sku: literal }] }),
  })
    .select(catalogFields)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const page = rows.slice(0, limit);
  return {
    data: page.map(option).filter((row) => saleUnits(row).length > 0),
    meta: { next: rows.length > limit ? String(page.at(-1)!._id) : null },
  };
}
