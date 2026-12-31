import { it, expect } from 'vitest';
import { balanceSchema, openingStockSchema, stockAmountSchema } from '../src/index.js';

it('keeps withholding, zero and invalid costs distinct on balance reads and opening inputs', () => {
  expect(balanceSchema.shape.value.parse(undefined)).toBeUndefined();
  expect(balanceSchema.shape.value.parse(0)).toBe(0);
  for (const invalid of [null, -1, 1.5, '0', Number.MAX_SAFE_INTEGER + 1]) {
    expect(stockAmountSchema.safeParse(invalid).success).toBe(false);
  }
  expect(openingStockSchema.shape.unitCost.safeParse(undefined).success).toBe(false);
  expect(openingStockSchema.shape.unitCost.parse(0)).toBe(0);
});
