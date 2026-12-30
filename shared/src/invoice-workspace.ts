import { z } from 'zod';
import { commercialRights as grants } from './permission-catalogue.js';
import { salesWarehouse } from './sales-review.js';
import {
  privateReference,
  simulationAccess,
  simulationRevision,
  simulationResponse,
} from './invoice-simulation.js';
import { documentWarning, mockState, trialNumber, trialOutcome } from './invoice-document.js';
import { customerSummary } from './customers.js';
import { orderDocument } from './sales-orders.js';

export const workspaceAccess = [
  ...simulationAccess,
  grants.simulationReview,
  grants.finalReview,
  grants.document,
  grants.reconciliation,
] as const;
export const workspaceCopy = [
  grants.export,
  grants.documentExport,
  grants.reconciliationExport,
] as const;
export const taskLabels = {
  outstanding: 'Outstanding',
  pending: 'Pending review',
  expiring: 'Expiring soon',
  expired: 'Expired',
  partial: 'Partly allocated',
  unmatched: 'Unmatched acknowledgement',
  discrepancy: 'Financial discrepancy',
  blocked: 'Blocked',
  matched: 'Local match',
  recovery: 'Fictional issue follow-up',
  issued: 'Accepted simulations',
  closed: 'Withdrawn or rejected',
} as const;
const flag = z.enum(Object.keys(taskLabels) as (keyof typeof taskLabels)[]);
const proof = z.string().regex(/^[a-f0-9]{64}$/);
const search = z
  .string()
  .trim()
  .max(120)
  .regex(/^[^\p{Cc}\p{Cf}]*$/u);
const count = z.number().int().nonnegative();
export function directoryQuery<T extends string>(task: z.ZodType<T>) {
  return z
    .strictObject({
      customer: search.default(''),
      warehouseId: salesWarehouse.shape.id.optional(),
      reference: search.default(''),
      task: task.optional(),
      page: count.min(1).max(100).default(1),
      limit: count.min(1).max(20).default(8),
      format: z.enum(['screen', 'excel']).default('screen'),
      snapshot: proof.optional(),
    })
    .refine(
      (q) =>
        (q.page === 1 || !!q.snapshot) && (q.format === 'screen' || (q.page === 1 && !!q.snapshot)),
    );
}
export const workspaceQuery = directoryQuery(flag);
export type WorkspaceQuery = z.infer<typeof workspaceQuery>;
const money = simulationRevision.shape.totals;
const status = simulationResponse.shape.data.shape;
export const workspaceRow = z.strictObject({
  reference: privateReference,
  revision: count.min(1),
  at: z.iso.datetime(),
  order: orderDocument.shape.number,
  warehouse: z.string(),
  customer: customerSummary.pick({ customerNo: true, name: true }),
  status: simulationRevision.shape.status,
  approval: status.approval,
  expiresAt: z.iso.datetime().nullable(),
  preparation: z.enum(['Current', 'Expired', 'Invalidated']).nullable(),
  document: z
    .string()
    .regex(/^MOCK-DOC-\d{8}$/)
    .nullable(),
  acknowledgement: mockState.nullable(),
  invoice: z
    .strictObject({ number: trialNumber, state: trialOutcome, returnReview: z.boolean() })
    .optional(),
  flags: z.array(flag),
  next: z.string(),
  warnings: z.array(z.string()),
  original: money,
  portion: money,
  remaining: money,
  unclaimed: money,
  deliveryCount: count,
  handoverCount: count,
  expectedTax: count.nullable(),
  groupedTax: count.nullable(),
});
export type WorkspaceRow = z.infer<typeof workspaceRow>;
export const workspaceResult = z.strictObject({
  warning: z.literal(documentWarning),
  checkedAt: z.iso.datetime(),
  snapshot: proof,
  canExport: z.boolean(),
  sites: z.array(salesWarehouse),
  page: count.min(1),
  limit: count.min(1),
  format: z.enum(['screen', 'excel']),
  total: count,
  summary: z.strictObject({
    outstanding: count,
    pending: count,
    blocked: count,
    unmatched: count,
    activeGrossCents: count,
  }),
  data: z.array(workspaceRow),
});
export type WorkspaceResult = z.infer<typeof workspaceResult>;
