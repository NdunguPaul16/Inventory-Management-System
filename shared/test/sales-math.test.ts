import { expect, it } from 'vitest';
import { extendPrice, sumLineCents } from '../src/sales-math.js';

it('keeps decimal line extensions exact, including fractional cents', () => {
  expect(extendPrice('0.125', 800)).toEqual({ whole: 100n, remainder: 0n, denominator: 1000n });
  expect(extendPrice('0.1', 3)).toEqual({ whole: 0n, remainder: 3n, denominator: 10n });
  expect(extendPrice('9007199254740993', 1).whole).toBe(9007199254740993n);
});
it('rejects invalid decimal and money inputs without a floating-point fallback', () => {
  for (const q of ['0', '-1', '1e4', '1.0.1', '2'.repeat(35)])
    expect(() => extendPrice(q, 1)).toThrow();
  for (const n of [-1, 0, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(() => extendPrice('1', n)).toThrow();
});
it('independently sums recorded cents within safe integer bounds', () => {
  expect(sumLineCents([{ totalCents: 10 }, { totalCents: 20 }])).toBe(30);
  for (const n of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER])
    expect(() => sumLineCents([{ totalCents: n }, { totalCents: 1 }])).toThrow();
});
