import { expect, it } from 'vitest';
import { invoiceCheckResponse } from '../src/invoice-check.js';

it('accepts only a blocked assessment and an explicit safe projection', () => {
  const data = {
    canIssue: false,
    order: 'SO-2026-00001',
    checkedAt: '2026-12-01T00:00:00.000Z',
    reasons: ['timing'],
    progress: 'Partially delivered',
    lines: [{ issued: '0.125', handedOver: '0', corrected: '0', outstanding: '0.875' }],
    deliveries: [],
    external: null,
  };
  expect(invoiceCheckResponse.parse({ data })).toEqual({ data });
  for (const extra of [
    { canIssue: true },
    { reasons: [] },
    { reasons: ['clear'] },
    { fifoCents: 100 },
    { lines: [{ ...data.lines[0], issued: '-1' }] },
  ])
    expect(invoiceCheckResponse.safeParse({ data: { ...data, ...extra } }).success).toBe(false);
});
