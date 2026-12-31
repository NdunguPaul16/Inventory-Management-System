import { it, expect } from 'vitest';
import { deliveryPlan, plannedBase } from '../src/delivery.js';
const pack = { unit: 'BOX', baseUnit: 'PCS', factor: '10', trackSerial: false };
it('preserves whole selling packs, exact decimal base quantities and omitted lines', () => {
  expect(plannedBase('2', pack)).toBe('20');
  expect(plannedBase('0.5', pack)).toBeNull();
  expect(plannedBase('0', pack)).toBe('0');
  expect(plannedBase('0.125', { ...pack, unit: 'PCS', factor: '1' })).toBe('0.125');
  expect(plannedBase('0.125', { ...pack, unit: 'PCS', factor: '1', trackSerial: true })).toBeNull();
  expect(plannedBase('3', { ...pack, factor: '0.125' })).toBe('0.375');
  for (const value of ['', '-1', 'Infinity', '1e4', '1'.repeat(35)])
    expect(plannedBase(value, pack)).toBeNull();
});
it('normalizes serials and rejects injected site, batch, prices or status', () => {
  const line = { line: 1, quantity: '1', serials: [' ab-1 '] };
  const plan = { version: 0, lines: [line] };
  expect(deliveryPlan.parse(plan).lines[0]?.serials).toEqual(['AB-1']);
  for (const extra of [{ warehouseId: 'other' }, { status: 'Posted' }, { number: 'DN-1' }])
    expect(deliveryPlan.safeParse({ ...plan, ...extra }).success).toBe(false);
  for (const extra of [{ batch: 'B' }, { unitCents: 12 }, { factor: '5' }, { quantity: '-1' }])
    expect(deliveryPlan.safeParse({ ...plan, lines: [{ ...line, ...extra }] }).success).toBe(false);
});
