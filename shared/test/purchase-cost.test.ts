import { describe, expect, it } from 'vitest';
import { exceedsStockPrecision, positiveUnitQuantitySchema } from '../src/index.js';

// Financial proposal only. These helpers cannot be imported by the application build.
const limit = BigInt(Number.MAX_SAFE_INTEGER);
function checked(value: bigint) {
  if (value < 0n || value > limit) throw new RangeError('Unsupported cents');
  return value;
}

function price(text: string, currency = 'KES') {
  if (currency !== 'KES' || !/^\d{1,14}(?:\.\d{1,2})?$/.test(text))
    throw new RangeError('Check quote');
  const [major, minor = ''] = text.split('.');
  return checked(BigInt(major!) * 100n + BigInt(minor.padEnd(2, '0')));
}

function decimal(text: string) {
  const clean = positiveUnitQuantitySchema.parse(text);
  if (exceedsStockPrecision(clean)) throw new RangeError('Precision');
  const [whole, part = ''] = clean.split('.');
  return { digits: BigInt(whole + part), scale: 10n ** BigInt(part.length) };
}

// Half up for non-negative integer ratios. Credit the recorded slice for a reversal.
function target(n: bigint, d: bigint) {
  if (n < 0n || d <= 0n) throw new RangeError('Invalid allocation');
  return checked((2n * n + d) / (2n * d));
}

function extended(packPrice: string, packs: string) {
  const { digits, scale } = decimal(packs);
  return target(price(packPrice) * digits, scale);
}

function portions(total: bigint, base: string, receipts: string[]) {
  checked(total);
  const line = decimal(base);
  const parts = receipts.map(decimal);
  const scale = parts.reduce((acc, p) => (p.scale > acc ? p.scale : acc), line.scale);
  const expected = line.digits * (scale / line.scale);
  let accepted = 0n;
  let assigned = 0n;
  const amounts = parts.map((p) => {
    accepted += p.digits * (scale / p.scale);
    if (accepted > expected) throw new RangeError('Over receipt');
    const next = target(total * accepted, expected);
    const delta = next - assigned;
    assigned = next;
    return delta;
  });
  return { amounts, outstanding: total - assigned };
}

describe('proposed KES cumulative allocation in cents', () => {
  it('allocates exactly KSh 100 over three pieces', () => {
    const total = extended('100.00', '1');
    expect(total).toBe(10000n);
    const result = portions(total, '3', ['1', '1', '1']);
    expect(result).toEqual({ amounts: [3333n, 3334n, 3333n], outstanding: 0n });
    expect(result.amounts.reduce((a, b) => a + b, 0n)).toBe(total);
  });
  it('gives identical totals at the same acceptance boundary across different batches', () => {
    expect(portions(10000n, '3', ['2'])).toEqual({ amounts: [6667n], outstanding: 3333n });
    expect(portions(10000n, '3', ['1', '1']).outstanding).toBe(3333n);
    expect(portions(10000n, '3', ['0.125', '1.875', '1']).amounts).toEqual([417n, 6250n, 3333n]);
    expect(portions(10000n, '3', ['3']).amounts).toEqual([10000n]);
  });
  it('rounds a positive tie only on the extended price, preserving fractional quantities', () => {
    expect(extended('1.01', '0.5')).toBe(51n);
    expect(extended('1.01', '1.5')).toBe(152n);
    expect(portions(51n, '0.50', ['0.10', '0.2', '0.20']).amounts).toEqual([10n, 21n, 20n]);
    expect(portions(1n, '2', ['1', '1']).amounts).toEqual([1n, 0n]);
  });
  it('keeps explicit fictional landed components and credits the original slice', () => {
    const merchandise = extended('25', '4');
    const discount = price('2'),
      freight = price('5'),
      nonrecoverable = price('1');
    const exact = merchandise - discount + freight + nonrecoverable;
    const { amounts } = portions(exact, '3', ['1', '1', '1']);
    expect(amounts).toEqual([3467n, 3466n, 3467n]);
    const credit = -amounts[1]!;
    expect(exact + credit).toBe(6934n);
    expect(exact + credit - amounts[0]! - amounts[2]!).toBe(0n);
  });
  it('rejects over-receipt, bad scale, unsupported currency, invalid and unsafe inputs', () => {
    expect(() => portions(100n, '0.3', ['0.1', '0.2001'])).toThrow();
    expect(() => portions(100n, '1', ['0'])).toThrow();
    expect(() => portions(-1n, '1', [])).toThrow();
    expect(() => portions(1n, '9'.repeat(35), [])).toThrow();
    expect(() => price('10', 'USD')).toThrow();
    for (const value of ['1.001', '-1', '1e2', '90071992547409.92'])
      expect(() => price(value)).toThrow();
    expect(() => extended('90071992547409.91', '2')).toThrow();
    expect(portions(limit, '2', ['1', '1']).amounts).toEqual([
      4503599627370496n,
      4503599627370495n,
    ]);
  });
  it('conserves every cent for zero, small and indivisible line totals and varying package sizes', () => {
    for (let count = 1; count <= 30; count++) {
      for (let money = 0n; money <= 105n; money++) {
        const result = portions(money, String(count), Array<string>(count).fill('1'));
        expect(result.amounts.every((v) => v >= 0n)).toBe(true);
        expect(result.amounts.reduce((a, b) => a + b, 0n)).toBe(money);
        expect(result.outstanding).toBe(0n);
      }
    }
  });
});
