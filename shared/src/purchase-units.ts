import { positiveUnitQuantitySchema, unitCodeSchema } from './master-data.js';
import { exceedsStockPrecision, type UnitReviewItem } from './unit-review.js';

// Local input to a pure calculation. There is no persisted alternate status today.
export type PurchaseUnitSource = Pick<UnitReviewItem, 'baseUnit' | 'trackSerial' | 'isActive'> & {
  unitConversions: readonly { unit: string; baseQuantity: string; isActive?: boolean }[];
};

function code(text: string) {
  return unitCodeSchema.safeParse(text).data?.normalize('NFC');
}

/** Resolve the chosen code against this item only. Never guess by alias or by supplier. */
export function resolvePurchaseUnit(item: PurchaseUnitSource, preference?: string | null) {
  if (item.isActive !== true) return { ok: false, reason: 'inactive-item' } as const;
  const baseUnit = code(item.baseUnit);
  if (!baseUnit) return { ok: false, reason: 'invalid-base' } as const;
  const unit = preference == null ? baseUnit : code(preference);
  if (!unit) return { ok: false, reason: 'invalid-unit' } as const;
  const matches = item.unitConversions.filter((row) => code(row.unit) === unit);
  if (unit === baseUnit) {
    if (matches.length) return { ok: false, reason: 'base-collision' } as const;
    return { ok: true, unit, baseUnit, factor: '1' } as const;
  }
  if (matches.length > 1) return { ok: false, reason: 'duplicate' } as const;
  const row = matches[0];
  if (!row) return { ok: false, reason: 'missing' } as const;
  if (row.isActive !== undefined && row.isActive !== true)
    return { ok: false, reason: 'inactive-unit' } as const;
  const factor = positiveUnitQuantitySchema.safeParse(row.baseQuantity);
  if (!factor.success) return { ok: false, reason: 'factor' } as const;
  if (exceedsStockPrecision(factor.data)) return { ok: false, reason: 'precision' } as const;
  return { ok: true, unit, baseUnit, factor: factor.data } as const;
}
