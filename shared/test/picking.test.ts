import { expect, it } from 'vitest';
import { pickingQuery, pickLine, pickingPreview } from '../src/picking.js';

it('defaults to outstanding orders and accepts only bounded picker filters', () => {
  expect(pickingQuery.parse({})).toEqual({
    customer: '',
    order: '',
    progress: 'Outstanding',
    limit: 12,
  });
  for (const bad of [
    { limit: 41 },
    { warehouseId: 'all' },
    { progress: 'Posted' },
    { delivered: '1' },
    { cursor: 'next' },
    { order: { $ne: '' } },
  ])
    expect(pickingQuery.safeParse(bad).success).toBe(false);
});
const line = {
  sku: 'A',
  name: 'Example',
  quantity: '1',
  unit: 'BAG',
  factor: '0.125',
  baseQuantity: '0.125',
  baseUnit: 'KG',
  trackBatch: true,
  trackSerial: false,
  delivered: null,
  outstanding: '0.125',
  onHand: '0.2',
  reserved: '0.1',
  available: '0.1',
  covered: '0.1',
  shortage: '0.025',
};
it('retains decimal strings and rejects price or ledger fields in picking replies', () => {
  expect(pickLine.parse(line)).toEqual(line);
  for (const extra of [{ unitCents: 100 }, { layers: [] }, { available: 0.1 }, { reserved: '-1' }])
    expect(pickLine.safeParse({ ...line, ...extra }).success).toBe(false);
  expect(pickingPreview.shape.data.keyof().options.sort()).toEqual([
    'confirmedAt',
    'customer',
    'draftNumber',
    'evidence',
    'id',
    'lines',
    'number',
    'progress',
    'version',
    'warehouse',
  ]);
});
