import { positiveUnitQuantitySchema } from './master-data.js';
import { exceedsStockPrecision } from './unit-review.js';

type Preview =
  | { ok: true; quantity: string }
  | { ok: false; reason: 'amount' | 'factor' | 'precision' | 'serial' };

// Each input is bounded to 80 decimal characters. Multiply the digits as integers,
// then put the decimal point back. Neither operand passes through a JS number.
function decimalParts(text: string) {
  const [whole, fraction = ''] = text.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}

/** Arithmetic only. This does not decide whether a business may split a pack. */
export function previewConversion(amount: string, factor: string, trackSerial: boolean): Preview {
  const packs = positiveUnitQuantitySchema.safeParse(amount);
  if (!packs.success) return { ok: false, reason: 'amount' };
  const units = positiveUnitQuantitySchema.safeParse(factor);
  if (!units.success) return { ok: false, reason: 'factor' };
  if (exceedsStockPrecision(packs.data) || exceedsStockPrecision(units.data))
    return { ok: false, reason: 'precision' };

  const a = decimalParts(packs.data);
  const b = decimalParts(units.data);
  const scale = a.scale + b.scale;
  const digits = (a.digits * b.digits).toString().padStart(scale + 1, '0');
  const point = digits.length - scale;
  const fraction = digits.slice(point).replace(/0+$/, '');
  const quantity = digits.slice(0, point) + (fraction ? '.' + fraction : '');
  if (exceedsStockPrecision(quantity)) return { ok: false, reason: 'precision' };
  if (trackSerial && (fraction || BigInt(quantity) > BigInt(Number.MAX_SAFE_INTEGER)))
    return { ok: false, reason: 'serial' };
  return { ok: true, quantity };
}
