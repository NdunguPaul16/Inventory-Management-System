import { describe, expect, it } from 'vitest';
import {
  COMMON_UNITS,
  createItemSchema,
  updateItemSchema,
  itemUnitsSchema,
  unitConversionSchema,
  storedUnitConversionSchema,
} from '../src/index.js';

describe('catalogue units', () => {
  it('supports unique suggested codes and exact fractional custom factors', () => {
    expect(new Set(COMMON_UNITS.map(([code]) => code)).size).toBe(COMMON_UNITS.length);
    for (const [unit] of COMMON_UNITS)
      expect(unitConversionSchema.parse({ unit, baseQuantity: '10' }).unit).toBe(unit);
    expect(unitConversionSchema.parse({ unit: ' roll-2 ', baseQuantity: '0.1250' })).toEqual({
      unit: 'ROLL-2',
      baseQuantity: '0.1250',
    });
  });
  it.each(['1 BUNDLE', '1BUNDLE', '10.5 KG', 'BOX 12', '-2', 'A/B', '   '])(
    'rejects ambiguous unit %s on writes',
    (unit) => {
      const unitConversions = [{ unit, baseQuantity: '10' }];
      expect(
        createItemSchema.safeParse({
          sku: 'A',
          name: 'Board',
          type: 'RAW_MATERIAL',
          baseUnit: unit,
        }).success,
      ).toBe(false);
      expect(updateItemSchema.safeParse({ unitConversions }).success).toBe(false);
    },
  );
  it('identifies duplicate and base unit rows after normalization', () => {
    const result = itemUnitsSchema.safeParse({
      baseUnit: 'pcs',
      unitConversions: ['bundle', ' BUNDLE ', 'PCS'].map((unit) => ({ unit, baseQuantity: '2' })),
    });
    expect(result.error?.issues.map((i) => i.path)).toEqual([
      ['unitConversions', 1, 'unit'],
      ['unitConversions', 2, 'unit'],
    ]);
  });
  it('reads existing ambiguous codes unchanged and rejects nonpositive or malformed new factors', () => {
    const legacy = { unit: '1 BUNDLE', baseQuantity: '10' };
    expect(storedUnitConversionSchema.parse(legacy)).toEqual(legacy);
    for (const baseQuantity of ['0', '0.000', '-1', '2e3', '1/2', '3.4.5', ''])
      expect(unitConversionSchema.safeParse({ unit: 'BAG', baseQuantity }).success).toBe(false);
  });
});
