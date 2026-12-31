import { it, expect } from 'vitest';
import {
  combineQuantity,
  summarizeDelivery,
  receiptOrderQuery,
  receiptQuery,
  cumulativeCents,
  receiveLine,
  receiptCommand,
  type POLine,
} from '../src/index.js';
const line: POLine = {
  itemId: '1'.repeat(24),
  sku: 'CLIP',
  name: 'Clips',
  unit: 'BOX',
  quantity: '1',
  factor: '3',
  baseUnit: 'PCS',
  baseQuantity: '3',
  allowFractionalPacks: true,
  trackSerial: false,
  trackBatch: false,
  unitPrice: '100',
  discount: '0',
  tax: '0',
  grossCents: 10000,
  discountCents: 0,
  taxCents: 0,
  totalCents: 10000,
  itemUpdatedAt: '2026-01-01T00:00:00.000Z',
};
const prior = { quantity: '0', cents: 0 };
it('uses exact outstanding base quantities by line, including fractional and zero positions', () => {
  const lines = [line, { baseUnit: 'KG', baseQuantity: '0.300000000000000001' }];
  const progress = (...amounts: string[]) =>
    summarizeDelivery(
      lines,
      amounts.map((quantity) => ({ quantity })),
    );
  expect(progress('0.0', '0').status).toBe('Awaiting delivery');
  expect(progress('3', '0.3')).toEqual({
    status: 'Part received',
    lines: [
      { lineIndex: 0, baseUnit: 'PCS', outstanding: '0' },
      { lineIndex: 1, baseUnit: 'KG', outstanding: '0.000000000000000001' },
    ],
  });
  expect(progress('3.00', lines[1]!.baseQuantity).status).toBe('Fully received');
  expect(progress('0', lines[1]!.baseQuantity).status).toBe('Part received');
});
it('rejects incomplete or impossible progress and limits the filter to order selection', () => {
  expect(() => summarizeDelivery([], [])).toThrow();
  expect(() => summarizeDelivery([line], [])).toThrow();
  for (const quantity of ['4', '-1', '1e2', '0.' + '7'.repeat(35)]) {
    expect(() => summarizeDelivery([line], [{ quantity }])).toThrow();
  }
  expect(receiptOrderQuery.parse({ outstanding: 'true' })).toEqual({ q: '', outstanding: 'true' });
  expect(receiptOrderQuery.safeParse({ outstanding: 'false' }).success).toBe(false);
  expect(receiptQuery.safeParse({ outstanding: 'true' }).success).toBe(false);
});
const small = { lineIndex: 0, quantity: '1', inBase: true, batch: null, serials: [] };
it('allocates exact integer targets at ties, tiny scales and the safe integer limit', () => {
  expect(cumulativeCents(1, '2', '1')).toBe(1);
  expect(cumulativeCents(10000, '0.003', '0.002')).toBe(6667);
  expect(cumulativeCents(Number.MAX_SAFE_INTEGER, '3', '2')).toBe(6004799503160661);
  expect(() => cumulativeCents(1, '0', '0')).toThrow();
  expect(() => cumulativeCents(1, '3', '4')).toThrow();
  expect(() => combineQuantity('1234567890123456789012345678901234', '0.1')).toThrow();
  expect(combineQuantity('0.1', '0.2')).toBe('0.3');
});
it('conserves cents for repeated partial deliveries with no forced lot split', () => {
  for (let q = 1; q <= 60; q++) {
    let allocated = 0;
    for (let n = 1; n <= q; n++) {
      const next = cumulativeCents(1234, String(q), String(n));
      expect(next).toBeGreaterThanOrEqual(allocated);
      allocated = next;
    }
    expect(allocated).toBe(1234);
  }
  expect(receiveLine(line, prior, { ...small, inBase: false })).toMatchObject({
    allocatedCents: 10000,
    outstanding: '0',
  });
  expect(receiveLine(line, { quantity: '1', cents: 3333 }, small)).toMatchObject({
    allocatedCents: 3334,
    outstanding: '1',
  });
  expect(() => receiveLine(line, { quantity: '1', cents: 3334 }, small)).toThrow();
});
it('blocks ambiguous counts, excess precision, estimated tax and combined tracking', () => {
  for (const quantity of ['0', '-1', '4', '1e2', '1.' + '8'.repeat(34)])
    expect(() => receiveLine(line, prior, { ...small, quantity })).toThrow();
  expect(() => receiveLine({ ...line, allowFractionalPacks: false }, prior, small)).toThrow(
    /whole packs/,
  );
  expect(() => receiveLine({ ...line, trackBatch: true, trackSerial: true }, prior, small)).toThrow(
    /Combined/,
  );
  expect(() => receiveLine({ ...line, taxCents: 1 }, prior, small)).toThrow(/Tax/);
  expect(() =>
    receiveLine({ ...line, trackSerial: true }, prior, {
      ...small,
      quantity: '2',
      serials: ['a', 'A'],
    }),
  ).toThrow(/unique/);
  expect(() =>
    receiveLine({ ...line, trackSerial: true }, prior, { ...small, quantity: '0.5' }),
  ).toThrow(/serial/);
});
it('requires explicit eligibility and reasons with no client financial overrides', () => {
  const header = { version: 1, requestId: '30000000-0000-4000-8000-000000000000' };
  expect(receiptCommand.safeParse({ ...header, action: 'post' }).success).toBe(false);
  expect(
    receiptCommand.safeParse({
      ...header,
      action: 'post',
      confirmEligibleNet: true,
      totalCents: 10,
    }).success,
  ).toBe(false);
  for (const action of ['return', 'reverse'])
    expect(receiptCommand.safeParse({ ...header, action, reason: ' ' }).success).toBe(false);
});
