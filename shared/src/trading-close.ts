import { z } from 'zod';
import { commercialRights as g } from './permission-catalogue.js';
import { workspaceAccess, workspaceCopy } from './invoice-workspace.js';
import { salesWarehouse } from './sales-review.js';
import { nonnegativeQuantity as qty } from './unit-values.js';

export const closeRead = [
  'reports.read',
  'reports.close.read',
  ...workspaceAccess,
  g.issueHistory,
  g.creditHistory,
] as const;
// Independently authorized warehouse-wide physical position, never customer-level costs.
export const closeStock = [
  'reports.close.stock',
  'inventory.movements.read',
  'inventory.valuation.read',
  'inventory.layers.read',
  'inventory.costs.read',
  'inventory.reconciliation.read',
] as const;
export const closeExcel = [
  'reports.close.export',
  ...workspaceCopy,
  g.trialExcel,
  g.creditExport,
] as const;
export const closePrint = [
  'reports.close.export',
  g.reconciliationExport,
  g.print,
  g.documentPrint,
  g.trialPrint,
  g.creditPrint,
] as const;
export const closeWarning =
  'Fictional review only. Provisional net invoiced excludes any determination of revenue, cash or receivables. No period is locked.';
export const closeLabels = {
  deliveries: 'Outstanding delivery',
  handover: 'Confirm handover',
  billing: 'Uninvoiced handover',
  approval: 'Invoice approval pending',
  issue: 'Invoice ready for review',
  lookup: 'Resolve invoice outcome',
  inspection: 'Return inspection or disposition',
  returns: 'Return awaiting credit',
  credit: 'Credit approval pending',
  release: 'Credit ready for review',
  recovery: 'Resolve credit outcome',
  difference: 'Reconcile evidence',
} as const;
const task = z.enum(Object.keys(closeLabels) as (keyof typeof closeLabels)[]);
export type CloseTask = keyof typeof closeLabels;
const count = z.number().int().nonnegative();
const cents = z.number().int();
const at = z.iso.datetime();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const closeQuery = z
  .strictObject({
    site: salesWarehouse.shape.id,
    day: z.iso.date(),
    task: task.optional(),
    page: z.number().int().positive().max(500).default(1),
    format: z.enum(['screen', 'print', 'excel']).default('screen'),
    cutoff: at.optional(),
    snapshot: hash.optional(),
  })
  .refine(
    (q) =>
      !!q.cutoff === !!q.snapshot &&
      (q.snapshot || (q.format === 'screen' && q.page === 1)) &&
      (q.format === 'screen' || q.page === 1),
  );
export type CloseQuery = z.infer<typeof closeQuery>;
const amounts = { invoiceCents: count, creditCents: count, netCents: cents };
const row = z.strictObject({
  order: z.string(),
  customer: z.string(),
  tasks: z.array(task),
  carried: z.array(task),
  warnings: z.array(z.string()),
  activity: z.boolean(),
  events: z.array(
    z.strictObject({
      at,
      ref: z.string(),
      action: z.string(),
      net: count.optional(),
      tax: count.optional(),
    }),
  ),
  lines: z.array(
    z.strictObject({
      sku: z.string(),
      unit: z.string(),
      selling: z.string(),
      factor: qty,
      unitCents: count,
      ordered: qty,
      issued: qty,
      handed: qty,
      outstanding: qty,
      billed: qty,
      unbilled: qty,
      restocked: qty,
      credited: qty,
      awaiting: qty,
    }),
  ),
  ...amounts,
});
export type CloseRow = z.infer<typeof row>;
const position = z.strictObject({
  sku: z.string(),
  unit: z.string(),
  opening: qty,
  incoming: qty,
  outgoing: qty,
  closing: qty,
  fifo: qty,
  openingCents: count,
  inCents: count,
  outCents: count,
  closingCents: count,
  fifoCents: count,
});
export const tradingClose = z.strictObject({
  day: z.iso.date(),
  cutoff: at,
  snapshot: hash,
  warehouse: salesWarehouse,
  page: count,
  total: count,
  print: z.boolean(),
  excel: z.boolean(),
  ...amounts,
  tasks: z.array(z.strictObject({ key: task, orders: count, carried: count })),
  activity: count,
  stock: z.array(position).nullable(),
  stockWarning: z.string().nullable(),
  rows: z.array(row),
});
export type TradingClose = z.infer<typeof tradingClose>;
export type ClosePosition = z.infer<typeof position>;
