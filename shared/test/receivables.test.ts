import { expect, it } from 'vitest';
import { receiptPlan, ageInDays, totalCents, settlementCommand } from '../src/receivables.js';
const line = { invoice: 'SIM-INV-00000001', cents: 29 };
const plan = {
  kind: 'receipt',
  method: 'Cash',
  amountCents: 58,
  paymentDay: '2026-12-30',
  reference: '  abc-1 ',
  evidence: 'voucher',
  splits: [line],
};
it('normalizes voucher references and rejects invalid or duplicate financial input', () => {
  expect(receiptPlan.parse(plan)).toMatchObject({ reference: 'ABC-1', evidence: 'VOUCHER' });
  for (const change of [
    { splits: [line, line] },
    { amountCents: 28 },
    { amountCents: 0 },
    { amountCents: 58.1 },
    { reference: '=1+1' },
    { paymentDay: '2026-02-29' },
    { currency: 'USD' },
    { amountCents: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(receiptPlan.safeParse({ ...plan, ...change }).success).toBe(false);
  expect(
    settlementCommand.safeParse({
      action: 'account',
      site: 'a'.repeat(24),
      customerId: 'b'.repeat(24),
      due: 0,
    }).success,
  ).toBe(false);
});
it('places day 90 in a single band and rejects future invoices', () => {
  const start = '2026-01-01';
  expect(
    [0, 30, 31, 60, 61, 90, 91].map(
      (n) =>
        ageInDays(start, new Date(Date.parse(start) + n * 86400000).toISOString().slice(0, 10))
          .band,
    ),
  ).toEqual(['0–30', '0–30', '31–60', '31–60', '61–90', '61–90', '91+']);
  expect(() => ageInDays('2026-01-02', start)).toThrow();
});
it('totals positive cents without rounding or losing a cent to overflow', () => {
  expect(totalCents([29, 29, 10])).toBe(68);
  expect(() => totalCents([Number.MAX_SAFE_INTEGER, 1])).toThrow();
});
