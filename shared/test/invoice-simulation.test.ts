import { it, expect } from 'vitest';
import type { SaleTax } from '../src/sale-tax.js';
import {
  addSimulationQuantity,
  simulationCommand,
  simulationGroups,
  simulationShares,
  simulationTotal,
} from '../src/invoice-simulation.js';
const pcs = { quantity: '1', baseQuantity: '1', factor: '1', unit: 'PCS', baseUnit: 'PCS' };
const terms = { netCents: 101, taxCents: 16, grossCents: 117 };
it('keeps exempt and zero-rated separate and reconciles independent line rounding within a rate', () => {
  const standard = { classification: 'standard', rateBps: 1600 } as const;
  const tiny = { netCents: 3, taxCents: 0, grossCents: 3 };
  const assessment: SaleTax = {
    currency: 'KES',
    pricing: 'exclusive',
    version: 1,
    day: '2026-12-20',
    rounding: 'line-half-up',
    netCents: 12,
    taxCents: 0,
    grossCents: 12,
    lines: [
      { ...tiny, treatment: standard },
      { ...tiny, treatment: standard },
      { ...tiny, treatment: { classification: 'zero-rated', rateBps: 0 } },
      { ...tiny, treatment: { classification: 'exempt', rateBps: null } },
    ],
  };
  const parts = [tiny, tiny, tiny, tiny];
  expect(
    simulationGroups(assessment, parts).map((g) => [
      g.treatment.classification,
      g.grossCents,
      g.taxCents,
    ]),
  ).toEqual([
    ['standard', 6, 0],
    ['zero-rated', 3, 0],
    ['exempt', 3, 0],
  ]);
  expect(() =>
    simulationGroups(assessment, [...parts.slice(1), { ...tiny, taxCents: 1, grossCents: 4 }]),
  ).toThrow();
});
it('allocates net and tax cumulatively across uneven fractions and reconciles the final cent', () => {
  let prior = '0';
  const rows = ['0.33', '0.33', '0.34'].map((q) => {
    const row = simulationShares(pcs, terms, false, '1', prior, q);
    prior = addSimulationQuantity(prior, q);
    return row.draft;
  });
  expect(rows.map((r) => [r.netCents, r.taxCents, r.grossCents])).toEqual([
    [33, 5, 38],
    [34, 6, 40],
    [34, 5, 39],
  ]);
  expect(simulationTotal(rows)).toEqual(terms);
});
it('limits eligibility to handed-over packs and distinguishes all remaining amounts from available amounts', () => {
  const terms = { netCents: 300, taxCents: 48, grossCents: 348 };
  const box = { ...pcs, quantity: '3', baseQuantity: '30', factor: '10', unit: 'BOX' };
  const part = simulationShares(box, terms, false, '20', '10', '10');
  expect(part.available).toMatchObject({ quantity: '1', base: '10', netCents: 100 });
  expect(part.remaining.grossCents).toBe(116);
  expect(part.eligibleAfter.grossCents).toBe(0);
  for (const value of ['0.5', '11', '20', '-1', '1e1', '1.00000000000000000000000000000000001'])
    expect(() => simulationShares(box, terms, false, '20', '10', value)).toThrow();
});
it('preserves half-cent ties, safe integer limits and serialized units', () => {
  const big = {
    netCents: Number.MAX_SAFE_INTEGER,
    taxCents: 0,
    grossCents: Number.MAX_SAFE_INTEGER,
  };
  expect(simulationShares(pcs, big, false, '1', '0', '0.5').draft.grossCents).toBe(
    4503599627370496,
  );
  expect(simulationShares(pcs, big, false, '1', '0.5', '0.5').draft.grossCents).toBe(
    4503599627370495,
  );
  expect(() => simulationShares(pcs, terms, true, '1', '0', '0.5')).toThrow();
  expect(() => simulationShares(pcs, terms, false, '1', '0.8', '0.21')).toThrow();
  expect(() =>
    simulationShares(pcs, { ...terms, grossCents: 118 }, false, '1', '0', '1'),
  ).toThrow();
  expect(() => simulationTotal([big, terms])).toThrow();
});
it('rejects authority, amount, tax, issue number and supply injection and empty allocations', () => {
  const request = {
    action: 'create',
    requestId: 'acba1234-0202-4242-8123-abcdef123456',
    binding: 'e'.repeat(64),
    quantities: ['1'],
  };
  expect(simulationCommand.safeParse(request).success).toBe(true);
  for (const extra of [
    { role: 'reviewer' },
    { netCents: 1 },
    { rateBps: 0 },
    { number: '1' },
    { handedOver: '1' },
    { quantities: ['0.00'] },
    { action: 'issue' },
  ])
    expect(simulationCommand.safeParse({ ...request, ...extra }).success).toBe(false);
});
