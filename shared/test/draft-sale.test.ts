import { it, expect } from 'vitest';
import {
  type SaleItem,
  priceSaleLine,
  saleUnits,
  priceChanged,
  draftCreate,
} from '../src/sales.js';
const item: SaleItem = {
  id: 'a'.repeat(24),
  sku: 'FIC',
  name: 'Example',
  isActive: true,
  trackSerial: false,
  trackBatch: false,
  updatedAt: '2026-12-23T01:00:00.000Z',
  baseUnit: 'PCS',
  unitConversions: [{ unit: 'BOX', baseQuantity: '24' }],
};
const line = {
  itemId: item.id,
  itemUpdatedAt: item.updatedAt,
  unit: 'PCS',
  quantity: '0.125',
  unitPrice: '8.00',
};
it('prices in the selected unit and independently derives exact base quantity', () => {
  expect(priceSaleLine(item, line)).toMatchObject({
    baseQuantity: '0.125',
    unitCents: 800,
    totalCents: 100,
  });
  expect(priceSaleLine(item, { ...line, unit: 'BOX', quantity: '2' })).toMatchObject({
    baseQuantity: '48',
    unitCents: 800,
    totalCents: 1600,
  });
  expect(priceSaleLine(item, { ...line, quantity: '0.1', unitPrice: '0.30' }).totalCents).toBe(3);
});
it('rejects fractional cents, alternate pack fractions, serial fractions and invalid money', () => {
  expect(() => priceSaleLine(item, { ...line, unitPrice: '0.01' })).toThrow(/fraction of a cent/);
  expect(() => priceSaleLine(item, { ...line, unit: 'BOX' })).toThrow(/whole packs/);
  expect(() => priceSaleLine({ ...item, trackSerial: true }, line)).toThrow(/whole/);
  for (const unitPrice of ['0', '-1', '1.000', '1e3', '90071992547409.92'])
    expect(() => priceSaleLine(item, { ...line, unitPrice })).toThrow();
  expect(() =>
    priceSaleLine(item, { ...line, quantity: '12345678901234567890123456789012345' }),
  ).toThrow();
});
it('never silently repairs ambiguous catalogue conversions or prices inactive items', () => {
  expect(
    saleUnits({ ...item, unitConversions: [...item.unitConversions, ...item.unitConversions] }),
  ).toEqual(['PCS']);
  for (const baseQuantity of ['0', '-1', 'bad', '9'.repeat(35)])
    expect(saleUnits({ ...item, unitConversions: [{ unit: 'BOX', baseQuantity }] })).toEqual([
      'PCS',
    ]);
  expect(saleUnits({ ...item, unitConversions: [{ unit: '1 BOX', baseQuantity: '10' }] })).toEqual([
    'PCS',
  ]);
  expect(
    saleUnits({
      ...item,
      trackSerial: true,
      unitConversions: [{ unit: 'BOX', baseQuantity: '1.5' }],
    }),
  ).toEqual(['PCS']);
  expect(saleUnits({ ...item, isActive: false })).toEqual([]);
  expect(() => priceSaleLine({ ...item, updatedAt: '2026-12-22T00:00:00.000Z' }, line)).toThrow(
    /current/,
  );
});
it('flags changed selling prices without treating a quantity change as a price change', () => {
  const original = priceSaleLine(item, line);
  expect(priceChanged([original], [priceSaleLine(item, { ...line, quantity: '1' })])).toBe(false);
  expect(priceChanged([original], [priceSaleLine(item, { ...line, unitPrice: '16' })])).toBe(true);
});
it('refuses client financial totals, currency changes and invalid draft lines', () => {
  const good = {
    lines: [line],
    requestId: '12345678-1234-4123-9123-123456789abc',
    customerId: item.id,
    customerVersion: 1,
    currency: 'KES',
  };
  expect(draftCreate.safeParse(good).success).toBe(true);
  for (const change of [
    { lines: [] },
    { lines: Array(101).fill(line) },
    { tax: 1 },
    { discount: 1 },
    { currency: 'EUR' },
    { totalCents: 1 },
    { creator: item.id },
    { lines: [{ ...line, unitCents: 1 }] },
  ])
    expect(draftCreate.safeParse({ ...good, ...change }).success).toBe(false);
});
it('matches repeated item prices only once even after line reordering', () => {
  const a = priceSaleLine(item, line);
  const b = priceSaleLine(item, { ...line, unitPrice: '16' });
  expect(priceChanged([a, b], [b, a])).toBe(false);
  expect(priceChanged([a, b], [a, a])).toBe(true);
  expect(priceChanged([a, b], [a])).toBe(false);
});
