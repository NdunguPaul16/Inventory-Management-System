import { describe, it, expect } from 'vitest';
import { previewConversion } from '../src/index.js';

describe('exact pack previews', () => {
  it.each([
    ['BUNDLE', '1', '10', '10'],
    ['BOX', '1', '24', '24'],
    ['KG', '1', '1000', '1000'],
    ['EIGHT', '0.125', '8', '1'],
    ['BOX', '0.5', '24', '12'],
    ['ROLL', '0.1', '0.2', '0.02'],
    ['CUSTOM', '0001.500', '0.1250', '0.1875'],
    ['SHEET', '9007199254740993', '2', '18014398509481986'],
    ['SMALL', '0.' + '0'.repeat(77) + '1', '0.1', '0.' + '0'.repeat(78) + '1'],
    ['LARGE', '9'.repeat(34), '10', '9'.repeat(34) + '0'],
  ])('keeps %s × %s exact', (_unit, amount, factor, quantity) => {
    expect(previewConversion(amount, factor, false)).toEqual({ ok: true, quantity });
  });
  it.each(['', '0', '0.000', '-2', '1.', '1e3', '1/2', '1,000', 'Infinity', '2'.repeat(81)])(
    'rejects invalid amount or factor %s',
    (bad) => {
      expect(previewConversion(bad, '1', false)).toEqual({ ok: false, reason: 'amount' });
      expect(previewConversion('1', bad, false)).toEqual({ ok: false, reason: 'factor' });
    },
  );
  it('refuses excess precision on either input or their product without rounding', () => {
    for (const [amount, factor] of [
      ['1'.repeat(35), '1'],
      ['1', '9'.repeat(35)],
      ['9'.repeat(34), '9'],
    ] as const)
      expect(previewConversion(amount, factor, false)).toEqual({ ok: false, reason: 'precision' });
  });
  it('checks the serial result in base units without authorizing fractional packs', () => {
    expect(previewConversion('0.125', '8', true)).toEqual({ ok: true, quantity: '1' });
    expect(previewConversion('1', '0.5', true)).toEqual({ ok: false, reason: 'serial' });
    expect(previewConversion('9007199254740992', '1', true)).toEqual({
      ok: false,
      reason: 'serial',
    });
  });
});
