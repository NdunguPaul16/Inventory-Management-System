import { z } from 'zod';
import { salesWarehouse } from './sales-review.js';
import { nonnegativeQuantity } from './unit-values.js';

export const reportKinds = z.enum([
  'stock',
  'low',
  'catalogue',
  'movements',
  'purchases',
  'receipts',
  'sales',
  'orders',
  'deliveries',
  'corrections',
  'returns',
  'custody',
  'valuation',
  'costs',
  'margin',
]);
export type ReportKind = z.infer<typeof reportKinds>;
export const reportPageSize = 20;
export const reportExportLimit = 500;
export const currentReports: ReportKind[] = ['stock', 'low', 'catalogue', 'valuation', 'custody'];
export const reportTitles: Record<ReportKind, string> = {
  stock: 'Stock availability',
  low: 'Low stock',
  catalogue: 'Items without a site balance',
  movements: 'Stock movements',
  purchases: 'Approved purchase orders',
  receipts: 'Goods received',
  sales: 'Sales fulfillment',
  orders: 'My confirmed order amounts',
  deliveries: 'Posted deliveries',
  corrections: 'Posted delivery corrections',
  returns: 'Customer returns',
  custody: 'Goods on hold',
  valuation: 'Current FIFO valuation',
  costs: 'Issued and restored FIFO costs',
  margin: 'My provisional gross margins',
};
export const reportLabels = {
  onHand: 'On hand',
  reserved: 'Reserved',
  available: 'Available',
  incoming: 'In',
  outgoing: 'Out',
  ordered: 'Ordered',
  completed: 'Completed',
  outstanding: 'Outstanding',
  requested: 'Requested',
  received: 'Received',
  restocked: 'Restocked',
  quarantine: 'Quarantined',
  damaged: 'Damaged',
  held: 'Held',
  remaining: 'Remaining',
  issued: 'Issued',
  corrected: 'Corrected',
  reversed: 'Reversed',
};
export const moneyLabels = {
  purchase: 'Approved incl. tax',
  receipt: 'Posted receipt',
  reversal: 'Receipt reversed',
  net: 'Order excl. tax',
  tax: 'Order tax',
  gross: 'Order incl. tax',
  value: 'Remaining FIFO value',
  issuedCost: 'Issued FIFO cost',
  restoredCost: 'Restored FIFO cost',
  cost: 'Net issued cost',
  profit: 'Provisional gross profit',
};
const columns = <T extends Record<string, string>, V extends z.ZodType>(titles: T, value: V) =>
  z.partialRecord(
    z.enum(Object.keys(titles) as [keyof T & string, ...(keyof T & string)[]]),
    value,
  );
const amounts = columns(reportLabels, nonnegativeQuantity);
const money = columns(moneyLabels, z.number().int().safe());
const text = z.string().trim().max(80).default('');
export const reportQuery = z
  .strictObject({
    kind: reportKinds,
    site: salesWarehouse.shape.id,
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    search: text,
    item: text,
    party: text,
    status: text,
    outstanding: z.boolean().default(false),
    page: z.number().int().min(1).max(1000).default(1),
    format: z.enum(['screen', 'print', 'excel']).default('screen'),
    scope: z.enum(['page', 'filtered']).default('page'),
    snapshot: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .refine(
    (x) =>
      (!x.from || !x.to || x.from <= x.to) &&
      (!currentReports.includes(x.kind) || (!x.from && !x.to)) &&
      (!x.outstanding || ['purchases', 'sales', 'orders'].includes(x.kind)) &&
      (x.format !== 'screen' || x.scope === 'page') &&
      (x.snapshot !== undefined || (x.page === 1 && x.format === 'screen')),
    'Check the report dates, scope and page.',
  );
export type ReportQuery = z.infer<typeof reportQuery>;
export function reportRange(from?: string, to?: string) {
  const midnight = (day: string) => new Date(day + 'T00:00:00+03:00');
  return {
    ...(from && { $gte: midnight(from) }),
    ...(to && { $lt: new Date(+midnight(to) + 86400000) }),
  };
}
export const reportOption = z.strictObject({
  kind: reportKinds,
  sites: z.array(salesWarehouse),
  print: z.boolean(),
  excel: z.boolean(),
});
export const reportOptions = z.strictObject({ data: z.array(reportOption) });
const row = z.strictObject({
  ref: z.string(),
  at: z.iso.datetime().optional(),
  status: z.string(),
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  party: z.string().optional(),
  detail: z.string().optional(),
  tracking: z.string().optional(),
  margin: z.string().optional(),
  amounts,
  money: money.optional(),
});
export type ReportRow = z.infer<typeof row>;
export const reportTotals = z.strictObject({
  count: z.number().int().nonnegative(),
  units: z.array(z.strictObject({ unit: z.string(), amounts })),
  money: money.optional(),
});
export type ReportTotals = z.infer<typeof reportTotals>;
export const tradingReport = z.strictObject({
  kind: reportKinds,
  warehouse: salesWarehouse,
  generatedAt: z.iso.datetime(),
  snapshot: z.string(),
  page: z.number().int().positive(),
  scope: z.enum(['page', 'filtered']),
  total: reportTotals,
  shown: reportTotals,
  data: z.array(row).max(reportExportLimit),
});
export type TradingReport = z.infer<typeof tradingReport>;
