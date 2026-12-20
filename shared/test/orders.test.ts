import { describe, it, expect } from 'vitest';
import {
  poCommand,
  priceOrderLine,
  sumOrder,
  kesCents,
  kesText,
  permittedSteps,
} from '../src/orders.js';
const item = {
  id: '1'.repeat(24),
  name: 'Sample',
  sku: 'S',
  updatedAt: '2026-12-10T12:00:00.000Z',
  isActive: true,
  baseUnit: 'PCS',
  trackSerial: false,
  trackBatch: false,
  preferredPurchaseUnit: 'BOX',
  allowFractionalPacks: true,
  unitConversions: [{ unit: 'BOX', baseQuantity: '24' }],
};
const input = {
  itemId: item.id,
  itemUpdatedAt: item.updatedAt,
  unit: 'BOX',
  quantity: '0.5',
  unitPrice: '5.00',
  discount: '0.10',
  tax: '0.20',
};
describe('order terms', () => {
  it('converts and totals integer cents without float arithmetic', () => {
    const line = priceOrderLine(item, input);
    expect(line).toMatchObject({
      baseQuantity: '12',
      factor: '24',
      grossCents: 250,
      totalCents: 260,
    });
    expect(sumOrder([line, line])).toMatchObject({
      totalCents: 520,
      discountCents: 20,
      taxCents: 40,
    });
    expect(kesText(kesCents('90071992547409.91'))).toBe('90071992547409.91');
    expect(() => sumOrder([{ ...line, totalCents: Number.MAX_SAFE_INTEGER }, line])).toThrow();
  });
  it('rejects ambiguous or stale packs, serialized fractions and forbidden splits', () => {
    for (const update of [
      { allowFractionalPacks: false },
      { unitConversions: [] },
      { unitConversions: [...item.unitConversions, ...item.unitConversions] },
      { isActive: false },
      { updatedAt: '2026-12-11T00:00:00.000Z' },
    ])
      expect(() => priceOrderLine({ ...item, ...update }, input)).toThrow();
    expect(() =>
      priceOrderLine({ ...item, trackSerial: true }, { ...input, quantity: '0.1' }),
    ).toThrow(/Serialized/);
  });
  it('holds fractions of cents, invalid inputs and unsupported components', () => {
    for (const fields of [
      { quantity: '0' },
      { quantity: '-1' },
      { unitPrice: '1.001' },
      { unitPrice: '1.01' },
      { discount: '2.51' },
      { tax: '-1' },
      { freight: '20' },
      { taxRate: 2 },
    ])
      expect(() => priceOrderLine(item, { ...input, ...fields })).toThrow();
    expect(() => kesCents('90071992547409.92')).toThrow();
  });
  it('limits transitions and refuses injected decision fields', () => {
    expect(permittedSteps('Submitted', ['create', 'approve', 'reject', 'cancel'], true)).toEqual(
      [],
    );
    expect(permittedSteps('Approved', ['edit', 'cancel', 'submit'], false)).toEqual(['cancel']);
    expect(permittedSteps('Cancelled', ['approve', 'edit'], false)).toEqual([]);
    const approve = {
      action: 'approve',
      version: 1,
      requestId: '10000000-0000-4000-8000-000000000001',
    };
    expect(poCommand.parse(approve)).toEqual(approve);
    for (const extra of [
      { approvedBy: item.id },
      { action: 'reject', reason: '  ' },
      { version: 0 },
      { action: 'receive' },
    ])
      expect(poCommand.safeParse({ ...approve, ...extra }).success).toBe(false);
  });
});
