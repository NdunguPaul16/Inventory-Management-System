import { expect, it } from 'vitest';
import {
  billingAccess,
  billingCopy,
  billingQuery,
  permissionSchema,
  simulationShares,
  simulationTotal,
} from '../src/index.js';

it('billing filters cannot supply scope, figures or a page or workbook without a snapshot', () => {
  expect(billingQuery.parse({ task: 'partial', customer: '  Example ' })).toMatchObject({
    customer: 'Example',
    page: 1,
    format: 'screen',
  });
  for (const invalid of [
    { customerIds: [] },
    { orderId: '1' },
    { grossCents: 90 },
    { page: 2 },
    { format: 'excel' },
    { task: 'issued' },
    { limit: 100 },
    { warehouseId: '*' },
  ])
    expect(billingQuery.safeParse(invalid).success).toBe(false);
  expect(billingQuery.parse({ page: 2, snapshot: 'a'.repeat(64) }).page).toBe(2);
  for (const grant of [...billingAccess, ...billingCopy])
    expect(permissionSchema.parse(grant)).not.toContain('*');
  expect(billingAccess).toContain('sales.orders.billing.read');
  expect(billingCopy).toContain('sales.orders.billing.export');
  expect(billingCopy.some((g) => (billingAccess as readonly string[]).includes(g))).toBe(false);
});
it('billing keeps a repeat line independent, with exact prior cents, whole packs and handover limits', () => {
  const terms = { quantity: '3', baseQuantity: '6', unit: 'BOX', baseUnit: 'PCS', factor: '2' };
  const total = { netCents: 300, taxCents: 48, grossCents: 348 };
  const first = simulationShares(terms, total, false, '4', '2', '0');
  const second = simulationShares(terms, total, false, '2', '0', '0');
  expect(first.available).toMatchObject({ quantity: '1', base: '2', grossCents: 116 });
  expect(first.remaining.base).toBe('4');
  expect(simulationTotal([first.available, second.available]).grossCents).toBe(232);
  expect(() => simulationShares(terms, total, false, '4', '2', '3')).toThrow();
  expect(() => simulationShares(terms, total, false, '4', '2', '1')).toThrow();
});
