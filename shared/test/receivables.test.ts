import { expect, it } from 'vitest';
import {
  receiptPlan,
  ageInDays,
  totalCents,
  settlementCommand,
  grossCollections,
} from '../src/receivables.js';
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
it('separates gross collections by method without counting approvals, allocations or reversals as new tender', () => {
  const payment = (n: number, method: string, amountCents: number) => ({
    number: 'SIM-RC-' + String(n).padStart(8, '0'),
    action: 'post' as const,
    plan: receiptPlan.parse({
      ...plan,
      method,
      amountCents,
      splits: [],
      reference: 'PAY-' + n,
      evidence: 'VOUCHER-' + n,
    }),
  });
  const cash = payment(1, 'Cash', 125);
  expect(
    grossCollections([
      { ...cash, action: 'approve', number: null },
      cash,
      payment(2, 'M-Pesa', 75),
      payment(3, 'Bank', 100),
      {
        action: 'post',
        number: null,
        plan: { kind: 'allocate', source: cash.number, splits: [line] },
      },
      {
        action: 'post',
        number: null,
        plan: { kind: 'allocate', source: 'SIM-CN-00000001', splits: [line] },
      },
      {
        action: 'post',
        number: null,
        plan: { kind: 'reverse', source: cash.number, reason: 'Correction' },
      },
    ]),
  ).toEqual({
    count: 3,
    cents: 300,
    methods: [
      { method: 'Cash', count: 1, cents: 125 },
      { method: 'M-Pesa', count: 1, cents: 75 },
      { method: 'Bank', count: 1, cents: 100 },
    ],
  });
  expect(() => grossCollections([cash, cash])).toThrow();
  expect(() => grossCollections([{ ...cash, number: null }])).toThrow();
  expect(() => grossCollections([{ ...cash, action: 'prepare' }])).toThrow();
  expect(() => grossCollections([cash, payment(4, 'Bank', Number.MAX_SAFE_INTEGER)])).toThrow();
});
