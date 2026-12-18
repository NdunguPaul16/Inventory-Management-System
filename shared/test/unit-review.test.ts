import { describe, expect, it } from 'vitest';
import { reviewUnits, summarizeUnits } from '../src/index.js';

describe('historical unit review', () => {
  const item = {
    sku: 'SAMPLE',
    baseUnit: 'PC',
    isActive: true,
    trackSerial: true,
    unitConversions: [
      { unit: ' 1 bundle ', baseQuantity: '10.00' },
      { unit: 'BUNDLE', baseQuantity: '0.5' },
      { unit: ' bundle ', baseQuantity: '0' },
      { unit: 'pc', baseQuantity: '1' },
      { unit: 'PCS', baseQuantity: '8' },
      { unit: '20.5KG', baseQuantity: '1'.repeat(35) },
      { unit: 'CASE-2', baseQuantity: '1.0000' },
    ],
  };
  it('preserves raw text, separates suggested overlaps and flags both duplicates', () => {
    const prior = structuredClone(item);
    const rows = reviewUnits(item);
    expect(item).toEqual(prior);
    expect(rows[0]).toMatchObject({ original: 'PC', suggestion: 'PCS', warnings: ['alias'] });
    expect(rows[1]).toMatchObject({
      original: ' 1 bundle ',
      factor: '10.00',
      suggestion: 'BUNDLE',
      warnings: ['prefix', 'overlap'],
    });
    expect(rows[2]?.warnings).toEqual(['serial', 'duplicate', 'overlap']);
    expect(rows[3]?.warnings).toEqual(['format', 'factor', 'duplicate', 'overlap']);
    expect(rows[4]?.warnings).toContain('collision');
    expect(rows[5]?.warnings).toEqual(['overlap']);
    expect(rows[6]).toMatchObject({ suggestion: 'KG', warnings: ['prefix', 'precision'] });
    expect(rows[7]?.warnings).toEqual([]);
  });
  it('counts distinct stored codes across items without folding guesses into them', () => {
    const summary = summarizeUnits([
      item,
      { ...item, sku: 'SECOND', baseUnit: 'PCS', unitConversions: [] },
    ]);
    expect(summary).toMatchObject({
      reviewed: 2,
      flagged: 1,
      conversions: 7,
      issues: { prefix: 2, duplicate: 2, collision: 1 },
    });
    expect(summary.codes).toEqual(['1 BUNDLE', '20.5KG', 'BUNDLE', 'CASE-2', 'PC', 'PCS']);
    expect(summarizeUnits([])).toEqual({
      reviewed: 0,
      flagged: 0,
      conversions: 0,
      codes: [],
      issues: {},
    });
  });
  it('treats nonstandard codes and quantities as data without guessing a factor', () => {
    const rows = reviewUnits({
      ...item,
      baseUnit: '0.5 L',
      unitConversions: [{ unit: '??', baseQuantity: '3e2' }],
    });
    expect(rows[0]?.suggestion).toBe('L');
    expect(rows[1]).toMatchObject({ suggestion: null, warnings: ['code', 'factor'] });
  });
});
