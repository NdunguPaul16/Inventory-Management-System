import { describe, expect, it } from 'vitest';
import {
  previewPurchaseQuantity,
  previewPurchaseEvidence,
  requiresConversionRevision,
} from '../src/index.js';

function sample() {
  return {
    id: 'a'.repeat(24),
    sku: 'DEMO',
    updatedAt: '2026-01-01T01:00:00.000Z',
    baseUnit: 'PCS',
    trackSerial: false,
    isActive: true,
    unitConversions: [
      { unit: 'BOX', baseQuantity: '24.00' },
      { unit: 'PACK', baseQuantity: '8' },
    ],
  };
}
const quote = { unitPrice: '145.50', currency: 'KES' };
describe('exact purchase previews', () => {
  it.each([
    ['BOX', '2', '48', false],
    ['BOX', '1.000', '24', false],
    ['BOX', '0.5', '12', true],
    ['PACK', '0.125', '1', true],
    ['PCS', '0.125', '0.125', false],
    ['PCS', '9007199254740993', '9007199254740993', false],
  ] as const)(
    'previews %s quantity %s without deciding split policy',
    (unit, amount, expected, fractionalAlternate) => {
      expect(previewPurchaseQuantity(sample(), amount, unit)).toMatchObject({
        ok: true,
        unit,
        enteredQuantity: amount,
        baseQuantity: expected,
        fractionalAlternate,
      });
    },
  );
  it('handles fractional factors and rejects excessive precision in a product', () => {
    const item = sample();
    item.unitConversions[0]!.baseQuantity = '0.2';
    expect(previewPurchaseQuantity(item, '0.1', 'BOX')).toMatchObject({ baseQuantity: '0.02' });
    expect(previewPurchaseQuantity(item, '9'.repeat(34), 'PACK')).toMatchObject({
      reason: 'precision',
    });
    expect(previewPurchaseQuantity(item, '0', 'PACK')).toMatchObject({ reason: 'amount' });
  });
  it('checks serialized quantities in base units and keeps pack eligibility separate', () => {
    const serial = { ...sample(), trackSerial: true };
    expect(previewPurchaseQuantity(serial, '0.125', 'PACK')).toMatchObject({
      baseQuantity: '1',
      fractionalAlternate: true,
    });
    expect(previewPurchaseQuantity(serial, '0.1', 'PACK')).toMatchObject({ reason: 'serial' });
  });
});
describe('disposable conversion evidence', () => {
  it('preserves a quoted historical quantity after edits and requires a new draft decision', () => {
    const item = sample();
    const price = { ...quote };
    const result = previewPurchaseEvidence(item, '2.50', 'box', price);
    if (!result.ok) throw new Error('Expected an exact preview');
    const saved = result.evidence;
    expect(Object.isFrozen(saved)).toBe(true);
    expect(requiresConversionRevision(saved, item)).toBe(false);
    item.unitConversions[0]!.baseQuantity = '12';
    price.unitPrice = '300';
    expect(requiresConversionRevision(saved, item)).toBe(true);
    expect(saved).toEqual({
      itemId: item.id,
      sku: 'DEMO',
      unit: 'BOX',
      enteredQuantity: '2.50',
      factor: '24.00',
      baseUnit: 'PCS',
      baseQuantity: '60',
      unitPrice: '145.50',
      currency: 'KES',
      trackSerial: false,
      sourceVersion: '2026-01-01T01:00:00.000Z',
    });
    expect(previewPurchaseEvidence(item, '2.50', 'BOX', price)).toMatchObject({
      evidence: { baseQuantity: '30', unitPrice: '300' },
    });
  });
  it('flags replaced, stale, missing, retired, ambiguous or incompatible sources', () => {
    const item = sample();
    const result = previewPurchaseEvidence(item, '1', 'BOX', quote);
    if (!result.ok) throw new Error('Expected a sample');
    const row = item.unitConversions[0]!;
    for (const changes of [
      { id: 'b'.repeat(24) },
      { sku: 'UPDATED' },
      { updatedAt: '2026-01-01T01:00:01.000Z' },
      { isActive: false },
      { trackSerial: true },
      { baseUnit: 'SHEET' },
      { unitConversions: [] },
      { unitConversions: [row, row] },
      { unitConversions: [{ ...row, isActive: false }] },
      { unitConversions: [{ ...row, baseQuantity: '0' }] },
    ])
      expect(requiresConversionRevision(result.evidence, { ...item, ...changes })).toBe(true);
  });
  it('rejects missing metadata, unsupported text and attempts to inject factors through prices', () => {
    const item = sample();
    for (const changes of [{ updatedAt: '' }, { id: '' }, { sku: ' ' }])
      expect(previewPurchaseEvidence({ ...item, ...changes }, '1', null, quote)).toMatchObject({
        reason: 'source',
      });
    for (const changes of [
      { currency: 'invalid' },
      { unitPrice: '1e3' },
      { unitPrice: '-1' },
      { factor: '2' },
    ])
      expect(previewPurchaseEvidence(item, '1', null, { ...quote, ...changes })).toMatchObject({
        reason: 'quote',
      });
    expect(previewPurchaseEvidence(item, '2', null, quote)).toMatchObject({
      evidence: { unit: 'PCS', factor: '1', baseQuantity: '2' },
    });
  });
});
