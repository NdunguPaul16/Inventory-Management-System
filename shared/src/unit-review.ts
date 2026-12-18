import { z } from 'zod';
import { objectIdSchema } from './inventory.js';
import { COMMON_UNITS, positiveUnitQuantitySchema, unitCodeSchema } from './master-data.js';

export const unitReviewQuerySchema = z.strictObject({ before: objectIdSchema.optional() });
// The report must retain invalid historical strings verbatim. Never use this as a write schema.
export const unitReviewItemSchema = z.object({
  sku: z.string(),
  baseUnit: z.string(),
  trackSerial: z.boolean(),
  isActive: z.boolean(),
  unitConversions: z.array(z.object({ unit: z.string(), baseQuantity: z.string() })).default([]),
});
export const unitReviewPageSchema = z.strictObject({
  items: z.array(unitReviewItemSchema),
  next: objectIdSchema.nullable(),
});
export type UnitReviewItem = z.infer<typeof unitReviewItemSchema>;

const aliases = new Map<string, string>([
  ['PC', 'PCS'],
  ['PIECE', 'PCS'],
  ['KGS', 'KG'],
  ['KILOGRAM', 'KG'],
  ['GRAM', 'G'],
  ['LTR', 'L'],
  ['LITRE', 'L'],
  ['LITER', 'L'],
  ['MILLILITRE', 'ML'],
  ['METRE', 'M'],
  ['METER', 'M'],
  ['CTN', 'CARTON'],
]);
for (const [code, label] of COMMON_UNITS) aliases.set(label.toUpperCase(), code);

export const unitWarnings = {
  prefix: 'Quantity in the code. Confirm the pack size separately.',
  code: 'Check the spelling and use a code starting with a letter.',
  alias: 'Possible alternative spelling. Confirm the intended unit.',
  format: 'Check case or spacing.',
  duplicate: 'This item repeats a conversion code.',
  collision: 'The conversion matches the base unit.',
  overlap: 'The suggested codes would overlap. Check both units.',
  factor: 'Check the factor. Use a positive decimal up to 80 characters.',
  precision: 'Too many significant digits for stock. No rounding applied.',
  serial: 'One pack gives a fractional serial-tracked quantity. Verify the pack size.',
} as const;
type Warning = keyof typeof unitWarnings;

const key = (value: string) => value.trim().toUpperCase().normalize('NFC');

// Inputs here are bounded, positive decimal text. Their exponents are safely inside Decimal128.
export function exceedsStockPrecision(decimal: string) {
  return decimal.replace('.', '').replace(/^0+|0+$/g, '').length > 34;
}

function inspectCode(original: string, factor: string | null, serialized: boolean) {
  const normalized = key(original);
  const warnings: Warning[] = [];
  const prefix = /^[+-]?(?:\p{N}+(?:[.,/]\p{N}+)?|[.,]\p{N}+)\s*/u.exec(normalized);
  const code = prefix ? normalized.slice(prefix[0].length) : normalized;
  const valid = unitCodeSchema.safeParse(code).success;
  const alias = aliases.get(code);
  if (prefix) warnings.push('prefix');
  if (!valid) warnings.push('code');
  else if (alias && alias !== code) warnings.push('alias');
  else if (!prefix && original !== normalized) warnings.push('format');
  const candidate = valid ? (alias ?? code) : null;
  if (factor !== null) {
    const parsed = positiveUnitQuantitySchema.safeParse(factor);
    if (!parsed.success) warnings.push('factor');
    else {
      if (exceedsStockPrecision(parsed.data)) warnings.push('precision');
      if (serialized && /\.\d*[1-9]/.test(parsed.data)) warnings.push('serial');
    }
  }
  return {
    original,
    factor,
    normalized,
    suggestion: candidate === original ? null : candidate,
    warnings,
  };
}

export function reviewUnits(
  item: Pick<UnitReviewItem, 'baseUnit' | 'unitConversions' | 'trackSerial'>,
) {
  const base = inspectCode(item.baseUnit, null, item.trackSerial);
  const rows = item.unitConversions.map(({ unit, baseQuantity }) =>
    inspectCode(unit, baseQuantity, item.trackSerial),
  );
  const candidates = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const row of [base, ...rows]) {
    const next = row.suggestion ?? row.normalized;
    if (!candidates.has(next)) candidates.set(next, new Set());
    candidates.get(next)!.add(row.normalized);
    if (row !== base) counts.set(row.normalized, (counts.get(row.normalized) ?? 0) + 1);
  }
  for (const row of rows) {
    if (counts.get(row.normalized)! > 1) row.warnings.push('duplicate');
    if (row.normalized === base.normalized) row.warnings.push('collision');
    if (candidates.get(row.suggestion ?? row.normalized)!.size > 1) row.warnings.push('overlap');
  }
  return [base, ...rows];
}

export function summarizeUnits(items: Iterable<UnitReviewItem>) {
  const codes = new Set<string>();
  let reviewed = 0,
    flagged = 0,
    conversions = 0;
  const issues: Partial<Record<Warning, number>> = {};
  for (const item of items) {
    reviewed++;
    conversions += item.unitConversions.length;
    const rows = reviewUnits(item);
    if (rows.some((row) => row.warnings.length)) flagged++;
    for (const row of rows) {
      codes.add(row.normalized);
      for (const issue of row.warnings) issues[issue] = (issues[issue] ?? 0) + 1;
    }
  }
  return { reviewed, flagged, conversions, codes: [...codes].sort(), issues };
}
