import { saleTax } from './sale-tax.js';
import { z } from 'zod';
import { saleSnapshot } from './sales.js';
import { objectIdSchema } from './inventory.js';
import { salesAvailabilityInput, salesWarehouse } from './sales-review.js';

const id = objectIdSchema.transform((v) => v.toLowerCase());
const version = z.number().int().positive();
const date = z.iso.datetime();
const money = z.number().int().nonnegative();
export const commercialSubmission = salesAvailabilityInput.extend({ draftId: id });
export type CommercialSubmission = z.infer<typeof commercialSubmission>;
export const commercialAction = z.strictObject({
  action: z.enum(['Approve', 'Decline']),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
});
export type CommercialAction = z.infer<typeof commercialAction>;
const status = z.enum([
  'Pending',
  'Approved',
  'Declined',
  'Expired',
  'Invalidated',
  'Withdrawn',
  'Confirmed',
]);
const summary = z.strictObject({
  id,
  draftId: id,
  number: z.string(),
  version,
  warehouseId: id,
  warehouse: z.string(),
  submittedAt: date,
});
const outcome = summary.extend({
  status,
  decidedAt: date.nullable(),
  expiresAt: date.nullable(),
  assessment: saleTax.optional(),
  confirmation: z.literal('blocked'),
});
// Advisory only. No amount, authorization token or client-supplied tax assessment.
export const confirmationCheck = z.strictObject({
  data: commercialSubmission.extend({
    reviewId: id,
    status: status.exclude(['Confirmed', 'Withdrawn']),
    checkedAt: date,
    tax: z.literal('unassessed'),
    confirmation: z.literal('blocked'),
  }),
});
export const commercialResult = z.strictObject({ data: outcome });
export const commercialHistory = z.strictObject({ data: z.array(outcome) });
export const commercialFilter = z.strictObject({
  warehouseId: id.optional(),
  before: id.optional(),
});
export const commercialQueue = z.strictObject({
  data: z.array(summary.extend({ decided: z.boolean() })),
  sites: z.array(salesWarehouse),
  next: id.nullable(),
});
const figures = z.strictObject({
  netCents: money,
  costCents: money,
  profitCents: z.number().int(),
  margin: z.string(),
  markup: z.string().nullable(),
  belowFloor: z.boolean(),
  belowCost: z.boolean(),
});
const slice = z.strictObject({
  layerId: id,
  quantity: z.string(),
  costCents: money,
  receivedAt: date,
});
const terms = z.strictObject({
  floorBps: z.number().int().min(0).max(10000),
  lines: z.array(figures.extend({ slices: z.array(slice), priceReview: z.boolean() })),
  total: figures,
  priceReview: z.boolean(),
  marginReview: z.boolean(),
  belowCost: z.boolean(),
});
export const commercialEvidence = z.strictObject({
  data: outcome.extend({
    draft: saleSnapshot,
    terms,
    policyVersion: version,
    binding: z.string(),
    canApprove: z.boolean(),
    canWithdraw: z.boolean().optional(),
    withdrawal: z.strictObject({ reason: z.string(), at: date }).optional(),
    decision: z.enum(['Approve', 'Decline']).nullable(),
    reviewer: z.string().nullable(),
  }),
});
export type CommercialEvidence = z.infer<typeof commercialEvidence>['data'];
