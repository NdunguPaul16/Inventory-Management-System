import { describe, expect, it } from 'vitest';
import {
  exactRate,
  extended,
  freightShares,
  limit,
  portions,
  price,
  quotedLine,
} from './purchase-cost.fixture.js';

describe('12.4.6 fictional quote decisions only', () => {
  const charges = { freight: price('15'), includedTax: 0n, recoverableTax: price('120') };

  it('separates the supplier amount from stock across partial boxes', () => {
    const line = quotedLine('500', '3', { basisPoints: 500n }, charges);
    expect(line).toEqual({
      gross: 150000n,
      deduction: 7500n,
      net: 142500n,
      landed: 144000n,
      payable: 156000n,
    });
    expect(quotedLine('500', '3', { cents: price('75') }, charges)).toEqual(line);
    expect(portions(line.landed, '72', ['24'])).toEqual({ amounts: [48000n], outstanding: 96000n });
    const received = portions(line.landed, '72', ['24', '48']);
    expect(received).toEqual({ amounts: [48000n, 96000n], outstanding: 0n });
    expect(exactRate(received.amounts[0]!, '24')).toBe(2000);
    expect(exactRate(received.amounts[1]!, '48')).toBe(2000);
    expect(received.amounts[0]! + received.amounts[1]! + charges.recoverableTax).toBe(line.payable);
  });
  it('rounds the extended price then the discount at positive ties and includes only capitalized tax', () => {
    const one = quotedLine(
      '2.01',
      '0.5',
      { basisPoints: 5000n },
      {
        freight: 0n,
        includedTax: 10n,
        recoverableTax: 5n,
      },
    );
    expect(one).toEqual({ gross: 101n, deduction: 51n, net: 50n, landed: 60n, payable: 65n });
  });
  it('conserves shared freight on frozen line order even for small charges and zero-value lines', () => {
    expect(freightShares(100n, [1n, 0n, 1n, 1n])).toEqual([33n, 0n, 34n, 33n]);
    expect(freightShares(1n, [1n, 1n])).toEqual([1n, 0n]);
    for (let cents = 0n; cents <= 100n; cents++) {
      const shares = freightShares(cents, [250n, 1000n, 0n, 750n]);
      expect(shares[2]).toBe(0n);
      expect(shares.every((x) => x >= 0n)).toBe(true);
      expect(shares.reduce((sum, x) => sum + x, 0n)).toBe(cents);
    }
  });
  it('holds ambiguous discounts, invalid components, absent allocation basis and overflow for review', () => {
    const both = { cents: 1n, basisPoints: 100n };
    // @ts-expect-error Simulate ambiguous untyped input at the review boundary.
    expect(() => quotedLine('1', '1', both, charges)).toThrow('one discount');
    for (const basisPoints of [-1n, 10001n])
      expect(() => quotedLine('1', '1', { basisPoints }, charges)).toThrow();
    expect(() => quotedLine('1', '1', { cents: 101n }, charges)).toThrow();
    for (const key of Object.keys(charges))
      expect(() => quotedLine('1', '1', { cents: 0n }, { ...charges, [key]: -1n })).toThrow();
    expect(() =>
      quotedLine('1', '1', { cents: 0n }, { ...charges, recoverableTax: limit }),
    ).toThrow();
    expect(() => freightShares(1n, [])).toThrow();
    expect(() => freightShares(1n, [0n, 0n])).toThrow();
    expect(() => freightShares(1n, [2n, -1n])).toThrow();
    expect(() => freightShares(1n, [limit, 1n])).toThrow();
  });
});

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
