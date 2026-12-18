import { describe, expect, it } from 'vitest';
import {
  previewConfiguredPurchase,
  resolvePurchaseUnit,
  purchaseSettingsSchema as settings,
  createItemSchema,
  updateItemSchema,
} from '../src/index.js';

const item = {
  baseUnit: 'PCS',
  isActive: true,
  trackSerial: false,
  unitConversions: [{ unit: 'PACK', baseQuantity: '8' }],
};

function sample(source: typeof item, input: unknown, amount: string, serials: string[] = []) {
  const parsed = settings.safeParse(input);
  if (!parsed.success) return 'invalid-settings';
  const result = previewConfiguredPurchase({ ...source, ...parsed.data }, amount);
  if (!result.ok) return result.reason;
  const ids = serials.map((s) => s.trim().toUpperCase());
  if (
    source.trackSerial
      ? String(ids.length) !== result.baseQuantity ||
        ids.includes('') ||
        new Set(ids).size !== ids.length
      : ids.length > 0
  )
    return 'serials';
  return result.baseQuantity;
}

describe('item purchasing settings, disposable examples', () => {
  const pack = { preferredPurchaseUnit: ' pack ' };
  const split = { ...pack, allowFractionalPacks: true };
  it('keeps a legacy item unchanged and clears a preference to base', () => {
    const previous = structuredClone(item);
    expect(sample(item, {}, '2')).toBe('2');
    expect(sample(item, { preferredPurchaseUnit: null }, '2')).toBe('2');
    expect(sample(item, pack, '2')).toBe('16');
    expect(item).toEqual(previous);
  });
  it('defaults to whole packs and requires an explicit boolean for this item', () => {
    expect(sample(item, pack, '0.125')).toBe('sealed');
    expect(sample(item, split, '0.125')).toBe('1');
    expect(sample(item, { ...pack, allowFractionalPacks: 'true' }, '0.125')).toBe(
      'invalid-settings',
    );
    expect(sample(item, { ...split, factor: '1' }, '1')).toBe('invalid-settings');
    expect(sample(item, { ...pack, allowFractionalPacks: false }, '1.0')).toBe('8');
  });
  it('rejects a removed pack and a quantity prefix instead of substituting a base', () => {
    expect(sample({ ...item, unitConversions: [] }, pack, '1')).toBe('preference');
    expect(sample(item, { preferredPurchaseUnit: '1 PACK' }, '1')).toBe('invalid-settings');
    expect(resolvePurchaseUnit(item, 'BOX').ok).toBe(false);
  });
  it('requires one distinct normalized serial per whole base unit at receipt', () => {
    const serial = { ...item, trackSerial: true };
    expect(sample(serial, split, '0.125', ['A'])).toBe('1');
    expect(sample(serial, split, '0.1', ['A'])).toBe('serial');
    expect(sample(serial, split, '0.25', ['A', ' a '])).toBe('serials');
    expect(sample(serial, split, '0.25', ['A', '  '])).toBe('serials');
    expect(sample(serial, split, '0.25', ['A'])).toBe('serials');
    expect(sample(serial, split, '0.25', ['A', 'B'])).toBe('2');
    expect(sample(item, split, '0.25', ['A', 'B'])).toBe('serials');
  });
  it('rejects unversioned settings writes and accepts an explicit version', () => {
    for (const field of [pack, { allowFractionalPacks: true }]) {
      expect(updateItemSchema.safeParse({ name: 'Sample', ...field }).success).toBe(false);
      expect(updateItemSchema.safeParse({ ...field, version: 0 }).success).toBe(true);
    }
    expect(updateItemSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateItemSchema.safeParse({ version: 1, allowFractionalPacks: 'false' }).success).toBe(
      false,
    );
  });
  it('requires a valid alternate on create and a whole pack for serialized stock', () => {
    const source = {
      name: 'Sample',
      sku: 'DEMO',
      type: 'COMPONENT',
      baseUnit: 'PCS',
      unitConversions: item.unitConversions,
      ...pack,
    };
    expect(createItemSchema.parse(source).preferredPurchaseUnit).toBe('PACK');
    for (const preferredPurchaseUnit of ['PCS', '1 PACK', 'CRATE', '']) {
      expect(createItemSchema.safeParse({ ...source, preferredPurchaseUnit }).success).toBe(false);
    }
    expect(
      createItemSchema.safeParse({
        ...source,
        trackSerial: true,
        unitConversions: [{ unit: 'PACK', baseQuantity: '1.5' }],
      }).success,
    ).toBe(false);
    expect(
      createItemSchema.safeParse({
        ...source,
        unitConversions: [{ unit: 'PACK', baseQuantity: '9'.repeat(35) }],
      }).success,
    ).toBe(false);
  });
});
