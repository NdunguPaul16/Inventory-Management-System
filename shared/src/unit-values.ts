import { z } from 'zod';

export const code = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .transform((value) => value.toUpperCase());
export const nonnegativeQuantity = z
  .string()
  .trim()
  .max(80)
  .regex(/^\d+(?:\.\d+)?$/, 'must be a nonnegative decimal quantity');
export const positiveUnitQuantitySchema = nonnegativeQuantity.refine(
  (value) => /[1-9]/.test(value),
  'must be greater than zero',
);

export const unitCodeSchema = code.pipe(
  z
    .string()
    .max(80)
    .regex(
      /^\p{L}[\p{L}\p{M}\p{N}_-]*$/u,
      'Enter a unit code such as BUNDLE without a quantity or spaces. Start with a letter.',
    ),
);

// Inputs here are bounded, positive decimal text. Their exponents are safely inside Decimal128.
export function exceedsStockPrecision(decimal: string) {
  return decimal.replace('.', '').replace(/^0+|0+$/g, '').length > 34;
}
