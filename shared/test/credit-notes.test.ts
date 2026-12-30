import { expect, it } from 'vitest';
import { creditCommand, creditAllocation, type CommercialDocument } from '../src/index.js';
const doc = {
  lines: [
    {
      quantity: '3',
      unit: 'PCS',
      base: '3',
      baseUnit: 'PCS',
      factor: '1',
      netCents: 300,
      taxCents: 17,
      grossCents: 317,
    },
  ],
} as CommercialDocument;
it('credit share retains cumulative tax residuals at the original billed quantity', () => {
  expect(
    ['0', '1', '2'].map((q) => creditAllocation(doc, [false], [q], ['1']).totals.taxCents),
  ).toEqual([6, 5, 6]);
  expect(() => creditAllocation(doc, [false], ['2'], ['1.01'])).toThrow();
  expect(() => creditAllocation(doc, [true], ['0'], ['0.5'])).toThrow();
});
it('credit share respects exact original packs and closes only the billed portion', () => {
  const packs = {
    lines: [{ ...doc.lines[0]!, base: '30', unit: 'BOX', factor: '10' }],
  } as CommercialDocument;
  expect(creditAllocation(packs, [false], ['10'], ['20']).lines[0]).toMatchObject({
    quantity: '2',
    grossCents: 211,
  });
  expect(() => creditAllocation(packs, [false], ['0'], ['5'])).toThrow();
});
it('credit request excludes supplied financials, identity and outcomes', () => {
  const cmd = {
    action: 'create',
    binding: 'a'.repeat(64),
    requestId: 'c276b5b1-b591-4872-b878-5ea67a25ae22',
    reason: 'Fictional correction',
    quantities: ['1'],
    source: 'ERR-ABC001',
  };
  expect(creditCommand.parse(cmd)).toEqual(cmd);
  for (const extra of [
    { receipt: 'x' },
    { actor: 'x' },
    { grossCents: 12 },
    { quantities: ['0'] },
    { action: 'approve' },
  ])
    expect(creditCommand.safeParse({ ...cmd, ...extra }).success).toBe(false);
});
