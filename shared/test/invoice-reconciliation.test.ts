import { it, expect } from 'vitest';
import {
  checkPreparationTax,
  commercialRights,
  permissionSchema,
  trialInvoice,
  trialWarning,
  simulationCommand,
  simulationShares,
  simulationTotal,
  type OrderDocument,
} from '../src/index.js';
const line = {
  name: 'Example',
  sku: 'DEMO',
  quantity: '1',
  baseQuantity: '1',
  unit: 'PCS',
  baseUnit: 'PCS',
  factor: '1',
  totalCents: 100,
  unitCents: 100,
};
function doc(cents = 100, count = 1): Pick<OrderDocument, 'assessment' | 'lines'> {
  const tax = Number((BigInt(cents) * 16n + 50n) / 100n);
  return {
    lines: Array.from({ length: count }, () => ({ ...line, totalCents: cents, unitCents: cents })),
    assessment: {
      version: 1,
      currency: 'KES',
      pricing: 'exclusive',
      day: '2026-12-29',
      rounding: 'line-half-up',
      netCents: cents * count,
      taxCents: tax * count,
      grossCents: (cents + tax) * count,
      lines: Array.from({ length: count }, () => ({
        treatment: { classification: 'standard', rateBps: 1600 },
        netCents: cents,
        taxCents: tax,
        grossCents: cents + tax,
      })),
    },
  };
}
const part = (netCents: number, taxCents: number, quantity = '1') => ({
  netCents,
  taxCents,
  grossCents: netCents + taxCents,
  quantity,
  base: quantity,
});
it('uses a session-compatible exact final review grant', () => {
  expect(permissionSchema.parse(commercialRights.finalReview)).toBe(
    'sales.orders.simulations.finalReview',
  );
  expect(permissionSchema.safeParse('sales.orders.simulations.final-review').success).toBe(false);
});
it('reconciles full and partial private preparation without repricing', () => {
  for (const quantity of ['1', '0.25', '0.5']) {
    const draft = simulationShares(
      line,
      { netCents: 100, taxCents: 16, grossCents: 116 },
      false,
      '1',
      '0',
      quantity,
    ).draft;
    expect(
      checkPreparationTax(doc(), { lines: [draft], totals: simulationTotal([draft]) }).matches,
    ).toBe(true);
  }
});
it('holds a cumulative residual that differs from the line tax without replacing it', () => {
  const lines = [part(33, 6, '0.33')];
  const result = checkPreparationTax(doc(), { lines, totals: simulationTotal(lines) });
  expect(result).toEqual({
    matches: false,
    documentTax: 5,
    groupedTax: 5,
    lines: [{ expectedTax: 5, allocatedTax: 6, exactNet: true }],
  });
  expect(lines[0]!.taxCents).toBe(6);
});
it('detects a rate-group mismatch, fractional net and mismatched or incomplete totals', () => {
  const lines = [part(3, 0), part(3, 0)];
  expect(checkPreparationTax(doc(3, 2), { lines, totals: simulationTotal(lines) })).toMatchObject({
    matches: false,
    documentTax: 0,
    groupedTax: 1,
  });
  const fractional = [part(33, 5, '0.33')];
  expect(
    checkPreparationTax(doc(101), { lines: fractional, totals: simulationTotal(fractional) })
      .lines[0]!.exactNet,
  ).toBe(false);
  expect(() => checkPreparationTax(doc(), { lines, totals: simulationTotal(lines) })).toThrow();
  expect(() =>
    checkPreparationTax(doc(3, 2), { lines, totals: simulationTotal(fractional) }),
  ).toThrow();
});
it('requires explicit fictional submission and permits only an existing simulation number for lookup and copies', () => {
  const base = {
    binding: 'a'.repeat(64),
    requestId: '00000000-0000-4000-8000-000000000001',
    reference: 'SIM-' + 'A'.repeat(24),
    revision: 2,
    preparation: 'PREP-' + 'A'.repeat(24),
  };
  const number = 'SIM-INV-00000001';
  const start = { ...base, action: 'trialIssue', confirm: true };
  expect(simulationCommand.parse(start)).toEqual(start);
  for (const extra of [
    { number },
    { confirm: false },
    { receipt: 'SIM-ACK-A' },
    { tax: 1 },
    { actor: 'owner' },
    { result: 'accepted' },
  ])
    expect(simulationCommand.safeParse({ ...start, ...extra }).success).toBe(false);
  for (const action of ['trialLookup', 'trialPrint', 'trialExcel'] as const) {
    expect(permissionSchema.parse(commercialRights[action])).toBe(commercialRights[action]);
    expect(simulationCommand.parse({ ...base, action, number }).action).toBe(action);
    for (const n of [undefined, 'SIM-INV-00000000', 'INV-00000001'])
      expect(simulationCommand.safeParse({ ...base, action, number: n }).success).toBe(false);
  }
});
it('preserves one pending origin and one terminal outcome with a receipt only on acceptance', () => {
  const pending = { state: 'pending', at: '2026-12-30T07:00:00.000Z', receipt: null };
  const unknown = { ...pending, state: 'uncertain' };
  const accepted = { ...pending, state: 'accepted', receipt: 'SIM-ACK-01' };
  const valid = (...history: object[]) =>
    trialInvoice.safeParse({
      warning: trialWarning,
      number: 'SIM-INV-00000002',
      returnReview: false,
      history,
    }).success;
  expect(valid(pending, unknown, accepted)).toBe(true);
  for (const h of [
    [accepted],
    [pending, pending],
    [pending, accepted, unknown],
    [pending, { ...accepted, receipt: null }],
    [pending, { ...accepted, state: 'rejected' }],
  ])
    expect(valid(...h)).toBe(false);
});
it('forbids arbitrary invoice, policy, amount and authority fields on final review', () => {
  const value = {
    action: 'prepare',
    requestId: '00000000-0000-4000-8000-000000000001',
    binding: 'e'.repeat(64),
    reference: 'SIM-' + '1'.repeat(24),
    revision: 2,
    reason: 'Checked',
  };
  expect(simulationCommand.safeParse(value).success).toBe(true);
  for (const extra of [
    { reason: ' ' },
    { amount: 1 },
    { role: 'Admin' },
    { number: 'issued' },
    { fiscalId: 'any' },
    { policy: 1 },
    { action: 'issue' },
  ]) {
    expect(simulationCommand.safeParse({ ...value, ...extra }).success).toBe(false);
  }
});
