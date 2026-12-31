import { z } from 'zod';
import { commercialRights as grants } from './permission-catalogue.js';
import { directoryQuery, workspaceResult, workspaceRow } from './invoice-workspace.js';
import { simulationAccess, simulationResponse, simulationRevision } from './invoice-simulation.js';
import { invoiceCheckResponse } from './invoice-check.js';
import { orderDocument } from './sales-orders.js';
import { saleTax } from './sale-tax.js';
import { nonnegativeQuantity } from './unit-values.js';

export const billingAccess = [...simulationAccess, grants.billing] as const;
export const billingCopy = [grants.export, grants.documentExport, grants.billingExport] as const;
export const billingWarning =
  'Private simulation only. Fiscal timing and issuance require review. No revenue or receivable.';
export const billingTasks = {
  ready: 'Ready for a private draft',
  unallocated: 'Unallocated',
  partial: 'Partly allocated',
  full: 'Fully allocated handover',
  pending: 'Pending independent review',
  blocked: 'On hold',
  expired: 'Expired review',
  custody: 'Missing handover',
  correction: 'Delivery correction',
  returns: 'Customer return',
  released: 'Released draft',
} as const;
const task = z.enum(Object.keys(billingTasks) as (keyof typeof billingTasks)[]);
export const billingQuery = directoryQuery(task);
export type BillingQuery = z.infer<typeof billingQuery>;
const invoice = invoiceCheckResponse.shape.data.shape;
const draft = simulationResponse.shape.data.shape;
const line = orderDocument.shape.lines.element.extend({
  line: z.number().int().positive(),
  treatment: saleTax.shape.lines.element.shape.treatment,
  issued: nonnegativeQuantity,
  corrected: nonnegativeQuantity,
  handedOver: nonnegativeQuantity,
  returned: nonnegativeQuantity,
  allocated: nonnegativeQuantity,
  pending: nonnegativeQuantity,
  unclaimed: draft.lines.element.shape.unclaimed,
});
export const billingRow = z.strictObject({
  id: orderDocument.shape.id,
  order: workspaceRow.shape.order,
  customer: workspaceRow.shape.customer,
  warehouse: workspaceRow.shape.warehouse,
  confirmedAt: orderDocument.shape.confirmedAt,
  progress: invoice.progress,
  deliveries: invoice.deliveries,
  lines: z.array(line).min(1),
  approval: draft.approval,
  drafts: z.array(
    simulationRevision.pick({ reference: true, revision: true, status: true, expiresAt: true }),
  ),
  taxDay: saleTax.shape.day,
  taxVersion: saleTax.shape.version,
  flags: z.array(task),
  warnings: z.array(z.string()),
  next: z.string(),
  potential: simulationRevision.shape.totals,
  canIssue: z.literal(false),
});
export type BillingRow = z.infer<typeof billingRow>;
const count = z.number().int().nonnegative();
export const billingResult = workspaceResult.extend({
  warning: z.literal(billingWarning),
  data: z.array(billingRow),
  summary: z.strictObject({
    ready: count,
    pending: count,
    blocked: count,
    full: count,
    readyGrossCents: count,
  }),
});
export type BillingResult = z.infer<typeof billingResult>;
