import { it, expect } from 'vitest';
import { reportQuery, reportRange, tradingReport } from '../src/trading-reports.js';
const input = { kind: 'stock', site: 'a'.repeat(24) };
it('keeps Nairobi report days inclusive, with the next midnight excluded', () => {
  const range = reportRange('2026-12-31', '2026-12-31');
  expect(range.$gte?.toISOString()).toBe('2026-12-30T21:00:00.000Z');
  expect(range.$lt?.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  expect(
    reportQuery.safeParse({ ...input, kind: 'sales', from: '2026-12-31', to: '2026-12-30' })
      .success,
  ).toBe(false);
});
it('rejects client grants, current-balance date ranges and unbound copies or pages', () => {
  expect(reportQuery.parse(input).page).toBe(1);
  for (const extra of [
    { page: 2 },
    { permissions: ['*'] },
    { from: '2026-12-01' },
    { format: 'excel' },
    { scope: 'filtered' },
    { cost: true },
    { site: 'all' },
  ])
    expect(reportQuery.safeParse({ ...input, ...extra }).success).toBe(false);
  expect(
    tradingReport.shape.data.element.safeParse({
      ref: 'A',
      status: 'ok',
      sku: 'T',
      name: 'Trial',
      unit: 'PCS',
      amounts: { available: '1' },
      cost: 50,
    }).success,
  ).toBe(false);
});
