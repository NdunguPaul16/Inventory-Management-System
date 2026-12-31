import { describe, it, expect } from 'vitest';
import { resolvePurchaseUnit } from '../src/index.js';

const pack = { unit: 'BOX', baseQuantity: '24.00' };
const item = { baseUnit: 'PCS', isActive: true, trackSerial: false, unitConversions: [pack] };

describe('preferred purchase unit design', () => {
  it('defaults only an absent preference and preserves the original conversion text', () => {
    for (const value of [null, undefined, 'pcs'])
      expect(resolvePurchaseUnit(item, value)).toEqual({
        ok: true,
        unit: 'PCS',
        baseUnit: 'PCS',
        factor: '1',
      });
    expect(resolvePurchaseUnit(item, ' box ')).toEqual({
      ok: true,
      unit: 'BOX',
      baseUnit: 'PCS',
      factor: '24.00',
    });
    expect(resolvePurchaseUnit(item, '')).toMatchObject({ reason: 'invalid-unit' });
    expect(resolvePurchaseUnit(item, 'PC')).toMatchObject({ reason: 'missing' });
  });
  it('uses only the current item, including valid custom units', () => {
    const other = { ...item, unitConversions: [{ unit: 'PALLET-2', baseQuantity: '6' }] };
    expect(resolvePurchaseUnit(other, 'BOX')).toMatchObject({ reason: 'missing' });
    expect(resolvePurchaseUnit(other, 'pallet-2')).toMatchObject({ ok: true, factor: '6' });
    expect(
      resolvePurchaseUnit({ ...item, unitConversions: [{ ...pack, baseQuantity: '7' }] }, 'BOX'),
    ).toMatchObject({ factor: '7' });
  });
  it('prevents inactive selections, invalid bases and ambiguous legacy matches', () => {
    expect(resolvePurchaseUnit({ ...item, isActive: false })).toMatchObject({
      reason: 'inactive-item',
    });
    expect(resolvePurchaseUnit({ ...item, baseUnit: '2 PCS' })).toMatchObject({
      reason: 'invalid-base',
    });
    expect(
      resolvePurchaseUnit({ ...item, unitConversions: [{ ...pack, isActive: false }] }, 'BOX'),
    ).toMatchObject({ reason: 'inactive-unit' });
    const legacy = { ...item, unitConversions: [{ ...pack, unit: '1 BOX' }] };
    expect(resolvePurchaseUnit(legacy, '1 BOX')).toMatchObject({ reason: 'invalid-unit' });
    expect(resolvePurchaseUnit(legacy, 'BOX')).toMatchObject({ reason: 'missing' });
    expect(resolvePurchaseUnit(legacy)).toMatchObject({ ok: true, unit: 'PCS' });
  });
  it('refuses normalized duplicates and a collision with the base', () => {
    expect(
      resolvePurchaseUnit({ ...item, unitConversions: [pack, { ...pack, unit: ' box ' }] }, 'BOX'),
    ).toMatchObject({ reason: 'duplicate' });
    expect(
      resolvePurchaseUnit({ ...item, unitConversions: [{ ...pack, unit: 'pcs' }] }, 'PCS'),
    ).toMatchObject({ reason: 'base-collision' });
  });
  it.each(['0', '-1', '1/2', '1e3', '1'.repeat(35)])(
    'blocks unusable factor %s',
    (baseQuantity) => {
      expect(
        resolvePurchaseUnit({ ...item, unitConversions: [{ ...pack, baseQuantity }] }, 'BOX').ok,
      ).toBe(false);
    },
  );
});
