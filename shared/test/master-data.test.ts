import { describe, expect, it } from 'vitest';
import {
  COMMON_UNITS,
  categoryNameKey,
  createCategorySchema,
  updateCategorySchema,
  categoryQuerySchema,
  itemQuerySchema,
  createItemSchema,
  updateItemSchema,
  itemUnitsSchema,
  unitConversionSchema,
  storedUnitConversionSchema,
} from '../src/index.js';

describe('flat categories', () => {
  it('normalizes the display name, keeps case and derives one business key', () => {
    const { name } = createCategorySchema.parse({ name: '  Sheet\t  Goods  ' });
    expect(name).toBe('Sheet Goods');
    expect(categoryNameKey(name)).toBe(categoryNameKey(' sheet    GOODS '));
    expect(categoryNameKey('Te\u0301')).toBe(categoryNameKey('t\u00e9'));
  });
  it('rejects blank names, injected fields, invalid cursors and unversioned changes', () => {
    for (const name of [' ', '---', 'x'.repeat(101)])
      expect(createCategorySchema.safeParse({ name }).success).toBe(false);
    expect(createCategorySchema.safeParse({ name: 'Wood', nameKey: 'X' }).success).toBe(false);
    for (const input of [
      { version: 0 },
      { isActive: false },
      { version: -1, name: 'Wood' },
      { version: 1, name: 'Wood', parentId: null },
    ])
      expect(updateCategorySchema.safeParse(input).success).toBe(false);
    expect(categoryQuerySchema.safeParse({ before: 'x' }).success).toBe(false);
  });
  it('distinguishes omission, removal and filtering of unclassified items', () => {
    expect(updateItemSchema.parse({ name: 'Panel' })).not.toHaveProperty('categoryId');
    expect(updateItemSchema.parse({ categoryId: null })).toEqual({ categoryId: null });
    expect(itemQuerySchema.parse({ categoryId: 'uncategorized' }).categoryId).toBe('uncategorized');
    expect(updateItemSchema.safeParse({ categoryId: 'uncategorized' }).success).toBe(false);
  });
});

describe('catalogue units', () => {
  it('supports unique suggested codes and exact fractional custom factors', () => {
    expect(COMMON_UNITS.map(([code]) => code)).toEqual(
      expect.arrayContaining([
        'PCS',
        'SHEET',
        'KG',
        'G',
        'L',
        'ML',
        'M',
        'BOX',
        'CARTON',
        'BUNDLE',
        'ROLL',
        'BAG',
      ]),
    );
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
