import { it, expect } from 'vitest';
import {
  pricingDay,
  pricingDefinition,
  priceReview,
  overlap,
  type PriceDefinition,
} from '../src/pricing.js';
const price: PriceDefinition = {
  kind: 'price',
  scope: 'default',
  targetId: null,
  itemId: 'a'.repeat(24),
  unit: 'BOX',
  currency: 'KES',
  amount: '42.13',
  start: '2026-12-22',
  end: '2026-12-23',
  active: true,
};
it('changes price day at Nairobi midnight and includes both endpoints', () => {
  expect(pricingDay(new Date('2026-12-22T20:59:59Z'))).toBe('2026-12-22');
  expect(pricingDay(new Date('2026-12-22T21:00:00Z'))).toBe('2026-12-23');
  expect(overlap(price, { ...price, start: '2026-12-23', end: null })).toBe(true);
  for (const next of [{ active: false }, { unit: 'PCS' }, { start: '2026-12-24', end: null }])
    expect(overlap(price, { ...price, ...next })).toBe(false);
});
it('rejects unsupported discounts, currencies, invalid scope, dates and fractions of a cent', () => {
  expect(pricingDefinition.parse(price)).toEqual(price);
  for (const extra of [
    { currency: 'USD' },
    { scope: 'customer' },
    { targetId: price.itemId },
    { amount: '0' },
    { amount: '0.009' },
    { amount: '1e4' },
    { amount: '99999999999999.99' },
    { start: '2026-02-29' },
    { start: '2026-12-24' },
    { discount: '0.01' },
    { percentage: 3 },
    { margin: 1 },
  ])
    expect(pricingDefinition.safeParse({ ...price, ...extra }).success).toBe(false);
  for (const extra of [
    { discount: '0.1' },
    { approval: true },
    { overrideReason: '   ' },
    { overrideReason: '\u0000test' },
  ])
    expect(priceReview.safeParse({ token: 'd'.repeat(64), ...extra }).success).toBe(false);
});
