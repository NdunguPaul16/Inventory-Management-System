import { expect, it } from 'vitest';
import { assessSaleTax, type SaleTaxPolicy } from '../src/sale-tax.js';

const at = new Date('2026-12-31T21:00:00Z');
const rule = {
  itemId: 'a',
  basis: 'Fictional schedule',
  start: '2027-01-01',
  end: '2027-01-01',
  treatment: { classification: 'standard', rateBps: 1600 },
} as const;
const config: SaleTaxPolicy = {
  version: 1,
  currency: 'KES',
  domestic: true,
  pricing: 'exclusive',
  sellerVatVerified: true,
  buyerId: 'buyer',
  buyerEvidence: 'verified',
  rules: [rule],
};
const line = {
  itemId: 'a',
  sku: 'A',
  name: 'Unit',
  itemUpdatedAt: at.toISOString(),
  unit: 'PCS',
  factor: '1',
  baseUnit: 'PCS',
  baseQuantity: '1',
  trackSerial: false,
  trackBatch: false,
  quantity: '1',
  unitCents: 3,
  totalCents: 3,
};
const sale = {
  customer: { id: 'buyer', name: 'Shop', type: 'business', customerNo: 'C', version: 1 },
  currency: 'KES',
  lines: [line, line],
  totalCents: 6,
} as const;
const evaluate = (policy: unknown = config, when = at, lines = [line, line]) =>
  assessSaleTax(
    { ...sale, lines, totalCents: lines.reduce((t, l) => t + l.totalCents, 0) },
    policy,
    when,
  ).totals;
it('sums rounded line cents, not rounded document tax, at the Nairobi date boundary', () => {
  expect(evaluate()).toMatchObject({ day: '2027-01-01', netCents: 6, taxCents: 0, grossCents: 6 });
  for (const ms of [-1, 86400000]) expect(() => evaluate(config, new Date(+at + ms))).toThrow();
});
it('rounds exact half cents up and reconciles fractional quantity extensions across classes', () => {
  const lines = [
    { ...line, unitCents: 8, quantity: '0.125', totalCents: 1 },
    { ...line, itemId: 'b' },
    { ...line, itemId: 'c' },
  ];
  const totals = evaluate(
    {
      ...config,
      rules: [
        { ...rule, treatment: { classification: 'standard', rateBps: 5000 } },
        { ...rule, itemId: 'b', treatment: { classification: 'zero-rated', rateBps: 0 } },
        { ...rule, itemId: 'c', treatment: { classification: 'exempt', rateBps: null } },
      ],
    },
    at,
    lines,
  );
  expect(totals).toMatchObject({ netCents: 7, taxCents: 1, grossCents: 8 });
  expect(totals.lines.map((l) => l.treatment.classification)).toEqual([
    'standard',
    'zero-rated',
    'exempt',
  ]);
});
it.each([
  { buyerId: 'other' },
  { buyerEvidence: 'not-required' },
  { sellerVatVerified: false },
  { pricing: 'inclusive' },
  { currency: 'USD' },
  { discount: 1 },
  { rules: [] },
  { rules: [rule, rule] },
  { rules: [{ ...rule, treatment: { classification: 'unassessed', rateBps: null } }] },
  { rules: [{ ...rule, treatment: { classification: 'exempt', rateBps: 0 } }] },
])('rejects unsupported or unverified evidence %j', (change) => {
  expect(() => evaluate({ ...config, ...change })).toThrow();
});
it('rejects fractional cents, mismatched lines and unsafe gross totals', () => {
  for (const change of [
    { quantity: '0.1' },
    { totalCents: 1 },
    { unitCents: Number.MAX_SAFE_INTEGER, totalCents: Number.MAX_SAFE_INTEGER },
  ])
    expect(() => evaluate(config, at, [{ ...line, ...change }])).toThrow();
});
